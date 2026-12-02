use super::*;

pub(super) const READ: &str = "admin_hermes_queue";
pub(super) const ACTION: &str = "admin_hermes_action";
pub(super) const WORKER: &str = "bot_hermes_queue";
const INVALID: &str = "ADMIN_HERMES_INVALID";
const BUSY: &str = "ADMIN_HERMES_BUSY";
const WORKER_CONFLICT: &str = "ADMIN_HERMES_WORKER_CONFLICT";
const HEARTBEAT_TTL: u64 = 20;
const ACTION_TTL: u64 = 300;

#[derive(Default)]
pub(super) struct HermesQueue {
    instance: String,
    heartbeat: u64,
    running: Option<u64>,
    operation: Option<Operation>,
}

struct Operation {
    id: String,
    action: &'static str,
    state: &'static str,
    issued_at: u64,
}

impl Operation {
    fn pending(&self, at: u64) -> bool {
        matches!(self.state, "pending" | "restarting")
            && at.saturating_sub(self.issued_at) <= ACTION_TTL
    }

    fn snapshot(&self, at: u64) -> Value {
        let state = if !self.pending(at) && matches!(self.state, "pending" | "restarting") {
            "failed"
        } else {
            self.state
        };
        json!({"id":self.id,"action":self.action,"status":state})
    }
}

pub(super) fn stop_command(message: &Value, username: &str) -> bool {
    if !attachments::message_attachments(message).is_empty() {
        return false;
    }
    let text = s(message, "text");
    let mut parts = text.trim().split_ascii_whitespace();
    let Some(head) = parts.next() else {
        return false;
    };
    let matches_handle = |target: &str| target.eq_ignore_ascii_case(username);
    let command = if let Some(target) = head.strip_prefix('@') {
        if !matches_handle(target) {
            return false;
        }
        let Some(command) = parts.next() else {
            return false;
        };
        command
    } else {
        head
    };
    if parts.next().is_some() {
        return false;
    }
    if let Some((name, target)) = command.split_once('@') {
        name.eq_ignore_ascii_case("/stop") && matches_handle(target)
    } else {
        command.eq_ignore_ascii_case("/stop")
    }
}

impl Backend {
    fn admin_hermes_bot(&self) -> Option<&Value> {
        let bot_id = self.admin_hermes_bot_id.as_deref()?;
        self.admin_hermes_link.as_ref()?;
        self.db["bots"]
            .as_array()?
            .iter()
            .find(|bot| bot["id"] == bot_id && bot["enabled"] != false && bot["legacy"] != true)
    }

    fn hermes_queue_snapshot(&self, at: u64) -> Value {
        let queue = &self.hermes_queue;
        let bot = self.admin_hermes_bot();
        let connected = queue.heartbeat != 0 && at.saturating_sub(queue.heartbeat) <= HEARTBEAT_TTL;
        let mut running = Vec::new();
        let mut waiting = Vec::new();
        if let Some(bot) = bot {
            for update in self.db["bot_updates"].as_array().into_iter().flatten() {
                if update["bot"] != bot["id"]
                    || update["done"] == true
                    || stop_command(&update["message"], s(bot, "username"))
                    || self.invocation_authority(bot, update).is_err()
                {
                    continue;
                }
                let task = json!({
                    "id":update["update_id"],
                    "sender":update["sender"]["name"],
                    "chat":update["chat"]["name"],
                    "createdAt":update["message"]["time"],
                });
                if connected && update["update_id"].as_u64() == queue.running {
                    running.push(task);
                } else {
                    waiting.push(task);
                }
            }
        }
        let status = match (bot.is_some(), connected) {
            (false, _) => "unconfigured",
            (true, false) => "offline",
            (true, true) => "online",
        };
        json!({
            "status":status,"running":running,"waiting":waiting,
            "operation":queue.operation.as_ref().map(|op| op.snapshot(at)),
        })
    }

    pub(super) fn admin_hermes_queue_action(&mut self, request: &Value) -> Result<Value, String> {
        let actor = self.require_superadmin(s(request, "token"))?;
        let at = now();
        if request["op"] == READ {
            return Ok(self.hermes_queue_snapshot(at));
        }
        let action = match s(request, "action") {
            "stop_all" => "stop_all",
            "restart" => "restart",
            _ => return Err(INVALID.into()),
        };
        if request["confirmed"] != true {
            return Err(INVALID.into());
        }
        let snapshot = self.hermes_queue_snapshot(at);
        if snapshot["status"] != "online" {
            return Err(server_admin::UNAVAILABLE.into());
        }
        if self
            .hermes_queue
            .operation
            .as_ref()
            .is_some_and(|op| op.pending(at))
        {
            return Err(BUSY.into());
        }
        let bot_id = self
            .admin_hermes_bot_id
            .clone()
            .expect("connected Hermes bot");
        let previous = self.db.clone();
        if action == "stop_all" {
            let running = self.hermes_queue.running;
            for update in self.db["bot_updates"]
                .as_array_mut()
                .expect("bot updates initialized")
            {
                if update["bot"] == bot_id
                    && update["done"] != true
                    && update["update_id"].as_u64() != running
                {
                    update["done"] = json!(true);
                    update["source_cancelled"] = json!(true);
                    if let Some(fields) = update.as_object_mut() {
                        fields.remove("activity_trace");
                    }
                }
            }
        }
        self.record_admin_action(s(&actor, "id"), action, &bot_id);
        if let Err(error) = self.save() {
            self.db = previous;
            return Err(error);
        }
        self.hermes_queue.operation = Some(Operation {
            id: id(),
            action,
            state: "pending",
            issued_at: at,
        });
        Ok(self.hermes_queue_snapshot(at))
    }

    pub(super) fn hermes_worker_queue(
        &mut self,
        bot: &Value,
        request: &Value,
    ) -> Result<Value, String> {
        self.require_admin_hermes_bot(bot, request)?;
        let instance = s(request, "instance");
        if uuid::Uuid::parse_str(instance).is_err() {
            return Err(INVALID.into());
        }
        let at = now();
        let claim = request["claim"].as_u64();
        let active = request["active"].as_u64();
        let authorized_update = |update_id| {
            self.db["bot_updates"].as_array().is_some_and(|updates| {
                updates.iter().any(|update| {
                    update["bot"] == bot["id"]
                        && update["update_id"] == update_id
                        && update["done"] != true
                        && self.invocation_authority(bot, update).is_ok()
                })
            })
        };
        let authorized_claim = claim.is_some_and(authorized_update);
        let authorized_active = active.is_some_and(authorized_update);
        let queue = &mut self.hermes_queue;
        if queue.instance != instance {
            let restarting = queue
                .operation
                .as_ref()
                .is_some_and(|op| op.state == "restarting" && op.pending(at));
            if queue.heartbeat != 0
                && at.saturating_sub(queue.heartbeat) <= HEARTBEAT_TTL
                && !restarting
            {
                return Err(WORKER_CONFLICT.into());
            }
            if let Some(op) = &mut queue.operation {
                if op.pending(at) {
                    op.state = if op.state == "restarting" {
                        "complete"
                    } else {
                        "failed"
                    };
                }
            }
            queue.instance = instance.into();
            queue.running = None;
        }
        queue.heartbeat = at;
        if request["idle"] == true
            || (request["release"].as_u64().is_some()
                && request["release"].as_u64() == queue.running)
        {
            queue.running = None;
        }
        if let Some(op) = &mut queue.operation {
            if op.pending(at) && request["operationId"] == op.id {
                match (op.action, op.state, s(request, "result")) {
                    ("stop_all", "pending", "complete") => op.state = "complete",
                    ("restart", "pending", "restarting") => op.state = "restarting",
                    (_, _, "failed") => op.state = "failed",
                    _ => {}
                }
            }
        }
        let busy = queue.operation.as_ref().is_some_and(|op| op.pending(at));
        if queue.running.is_none() && authorized_active && !busy {
            queue.running = active;
        }
        let admitted =
            authorized_claim && !busy && (queue.running.is_none() || queue.running == claim);
        if admitted {
            queue.running = claim;
        }
        let operation = queue
            .operation
            .as_ref()
            .filter(|op| op.pending(at))
            .map(|op| op.snapshot(at));
        Ok(json!({"admitted":admitted,"operation":operation,"running":queue.running}))
    }
}
