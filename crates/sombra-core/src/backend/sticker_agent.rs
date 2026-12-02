use super::{arr, s, sticker_catalog::sticker_pack_id, token_hash, validate_sticker, Backend};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub(super) const WORKER: &str = "bot_sticker_agent";
const JOB_TTL: u64 = 300;

#[derive(Default)]
pub(super) struct Jobs(BTreeMap<String, Job>);

struct Job {
    owner: String,
    pack: String,
    session: String,
    references: Vec<String>,
    lease: Option<(String, String)>,
    created: u64,
    previews: Vec<Value>,
    next_batch: usize,
}

const PAGE_SIZE: usize = 10;
const MAX_TURNS: usize = 20;

fn pack_items<'a>(backend: &'a Backend, user: &str, pack: &str) -> Vec<&'a Value> {
    backend.db["stickers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| {
            item["owner"] == user
                && s(item, "group").is_empty()
                && item["archived"] != true
                && sticker_pack_id(item).as_deref() == Some(pack)
        })
        .collect()
}

fn pack_page(pack: &str, items: &[&Value], offset: usize) -> Value {
    let rows = items
        .iter()
        .skip(offset)
        .take(PAGE_SIZE)
        .map(|item| {
            json!({
                "id": item["id"], "name": item["name"], "keywords": item["keywords"],
                "packId": pack, "pack": item["pack"], "owner": item["owner"],
                "image": format!("sombra:sticker:{}", s(item, "id"))
            })
        })
        .collect::<Vec<_>>();
    let next = offset.saturating_add(rows.len());
    json!({"id":pack, "name":items.first().and_then(|item| item["pack"].as_str()),
        "total":items.len(), "nextCursor":(next < items.len()).then_some(next), "stickers":rows})
}

fn thread_key(user: &str, pack: &str) -> String {
    token_hash(&format!("sticker-agent:{user}:{pack}"))
}

impl Backend {
    pub(super) fn start_sticker_agent(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        if !self.sticker_drafts_supported() {
            return Err("Генератор стикеров недоступен".into());
        }
        self.prune_sticker_agent_jobs();
        let pack = s(request, "packId");
        if pack_items(self, user, pack).is_empty() {
            return Err("Личный набор не найден".into());
        }
        let key = thread_key(user, pack);
        let id = s(request, "requestId");
        let prompt = s(request, "prompt").trim();
        if uuid::Uuid::parse_str(id).is_err() || prompt.is_empty() || prompt.chars().count() > 2000
        {
            return Err("Некорректный запрос к агенту".into());
        }
        let thread = &self.db["sticker_agent_threads"][&key];
        if thread["id"] == id || arr(&thread["history"]).iter().any(|turn| turn["id"] == id) {
            return self.sticker_agent_state(&key);
        }
        if self.sticker_agent.0.values().any(|job| job.owner == user) {
            return Err("Агент уже работает над запросом".into());
        }
        let references = match request.get("references") {
            None => Vec::new(),
            Some(value) => value
                .as_array()
                .filter(|items| items.len() <= 3)
                .ok_or("Приложите до трёх изображений")?
                .iter()
                .map(|value| {
                    let image = value.as_str().ok_or("Некорректный референс")?;
                    validate_sticker(image)?;
                    Ok::<String, String>(image.to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?,
        };

        let mut history = arr(&thread["history"]);
        if !thread.is_null() {
            history.push(json!({"id":thread["id"], "prompt":thread["prompt"], "reply":thread["reply"], "steps":thread["steps"]}));
        }
        if history.len() >= MAX_TURNS {
            history.remove(0);
        }
        let previous = thread.clone();
        self.db["sticker_agent_threads"][&key] = json!({
            "id":id, "prompt":prompt, "history":history, "status":"running", "steps":[],
            "owner":user, "packId":pack
        });
        if let Err(error) = self.save() {
            self.db["sticker_agent_threads"][&key] = previous;
            return Err(error);
        }
        self.sticker_agent.0.insert(
            key.clone(),
            Job {
                owner: user.into(),
                pack: pack.into(),
                session: s(request, "token").into(),
                references,
                lease: None,
                created: super::now(),
                previews: Vec::new(),
                next_batch: 0,
            },
        );
        self.sticker_agent_state(&key)
    }

    fn prune_sticker_agent_jobs(&mut self) {
        let now = super::now();
        let expired = self
            .sticker_agent
            .0
            .iter()
            .filter(|(_, job)| {
                now.saturating_sub(job.created) >= JOB_TTL
                    || self.authenticate(&job.session).is_err()
                    || pack_items(self, &job.owner, &job.pack).is_empty()
            })
            .map(|(key, _)| key.clone())
            .collect::<Vec<_>>();
        for key in expired {
            self.sticker_agent.0.remove(&key);
            let thread = &mut self.db["sticker_agent_threads"][&key];
            thread["status"] = json!("error");
            thread["reply"] = json!("Запрос к агенту истёк или больше нет доступа к набору.");
            self.state_events.notify();
        }
    }

    pub(super) fn sticker_agent_worker(
        &mut self,
        request: &Value,
        bot: &Value,
    ) -> Result<Value, String> {
        const DENIED: &str = "STICKER_DRAFT_FORBIDDEN";
        if !self.sticker_draft_bot(bot) {
            return Err(DENIED.into());
        }
        self.prune_sticker_agent_jobs();
        let worker = s(bot, "token_hash");
        if request["action"] == "claim" {
            if self.sticker_agent.0.values().any(|job| job.lease.is_some()) {
                return Ok(json!({"draft":null}));
            }
            let Some((key, job)) = self
                .sticker_agent
                .0
                .iter_mut()
                .min_by_key(|(_, job)| job.created)
            else {
                return Ok(json!({"draft":null}));
            };
            let lease = super::id();
            job.lease = Some((token_hash(&lease), worker.into()));
            let thread = &self.db["sticker_agent_threads"][key];
            return Ok(
                json!({"draft":{"id":thread["id"], "job":key, "owner":job.owner,
                "lease":lease, "prompt":thread["prompt"],"references":job.references,"history":thread["history"]}}),
            );
        }
        let key = s(request, "job");
        let job = self
            .sticker_agent
            .0
            .get(key)
            .filter(|job| {
                job.lease.as_ref().is_some_and(|(hash, bot)| {
                    bot == worker && hash == &token_hash(s(request, "lease"))
                })
            })
            .ok_or(DENIED)?;
        let items = pack_items(self, &job.owner, &job.pack);
        match s(request, "action") {
            "authorize" => Ok(json!({"ok":true})),
            "page" => Ok(pack_page(
                &job.pack,
                &items,
                request["cursor"].as_u64().unwrap_or(0) as usize,
            )),
            "reference" => {
                let item = items
                    .into_iter()
                    .find(|item| item["id"] == request["sticker"])
                    .ok_or(DENIED)?;
                Ok(
                    json!({"id":item["id"], "name":item["name"],"keywords":item["keywords"],"image":self.sticker_image(item)?}),
                )
            }
            "step" => {
                let name = s(request, "name");
                let status = s(request, "status");
                if !matches!(
                    name,
                    "tool_search"
                        | "tool_call · read_sticker_pack"
                        | "tool_call · inspect_stickers"
                        | "Генерация изображения"
                ) || !matches!(status, "running" | "done" | "error")
                {
                    return Err("STICKER_DRAFT_INVALID".into());
                }
                let steps = self.db["sticker_agent_threads"][key]["steps"]
                    .as_array_mut()
                    .ok_or(DENIED)?;
                if steps.len() < 80 {
                    steps.push(json!({"name":name,"status":status}));
                    self.state_events.notify();
                }
                Ok(json!({"ok":true}))
            }
            "finish" => {
                let previous = self.db["sticker_agent_threads"][key].clone();
                let failed = request["error"] == true;
                let reply = s(request, "text");
                let mut previews = job.previews.clone();
                let batch = request["batch"].as_u64().unwrap_or(0) as usize;
                if !failed && batch < job.next_batch {
                    return Ok(json!({"ok":true}));
                }
                if !failed && batch != job.next_batch {
                    return Err("STICKER_DRAFT_INVALID".into());
                }
                if !failed {
                    let drafts = request["drafts"]
                        .as_array()
                        .filter(|drafts| drafts.len() <= 10 && previews.len() + drafts.len() <= 20)
                        .ok_or("STICKER_DRAFT_INVALID")?;
                    for draft in drafts {
                        let name = s(draft, "name").trim();
                        if name.is_empty() || name.chars().count() > 40 {
                            return Err("STICKER_DRAFT_INVALID".into());
                        }
                        let keywords = super::parse_sticker_keywords(&draft["keywords"])?;
                        if keywords.is_empty() {
                            return Err("STICKER_DRAFT_INVALID".into());
                        }
                        let target = draft["targetId"]
                            .as_str()
                            .map(|id| items.iter().find(|item| item["id"] == id).ok_or(DENIED))
                            .transpose()?;
                        let image = super::sticker_drafts::output_image(s(draft, "image"))?;
                        let asset = token_hash(&image);
                        self.write_sticker_asset(&image, &asset)?;
                        previews.push(json!({"name":name,"keywords":keywords,"asset":asset,
                            "targetId":target.map(|item| &item["id"]), "targetName":target.map(|item| &item["name"])}));
                    }
                }
                if !failed && request["more"] == true {
                    let job = self.sticker_agent.0.get_mut(key).ok_or(DENIED)?;
                    job.previews = previews;
                    job.next_batch += 1;
                    return Ok(json!({"ok":true}));
                }
                let thread = &mut self.db["sticker_agent_threads"][key];
                thread["status"] = json!(if failed {
                    "error"
                } else if previews.is_empty() {
                    "answer"
                } else {
                    "review"
                });
                thread["reply"] = json!(if failed {
                    "Генерация стикеров не завершилась. Попробуйте ещё раз.".into()
                } else if reply.trim().is_empty() {
                    "Посмотрите готовые варианты. Сохранить их в набор?".into()
                } else {
                    reply.chars().take(2000).collect::<String>()
                });
                thread["drafts"] = json!(if failed { Vec::new() } else { previews });
                if let Err(error) = self.save() {
                    self.db["sticker_agent_threads"][key] = previous;
                    return Err(error);
                }
                self.sticker_agent.0.remove(key);
                self.state_events.notify();
                Ok(json!({"ok":true}))
            }
            _ => Err("STICKER_DRAFT_INVALID".into()),
        }
    }
}

impl Backend {
    pub(super) fn restore_sticker_agent_threads(&mut self) -> Result<(), String> {
        if self.db["sticker_agent_threads"].is_null() {
            self.db["sticker_agent_threads"] = json!({});
        }
        let threads = self.db["sticker_agent_threads"]
            .as_object_mut()
            .ok_or("Invalid sticker agent conversations")?;
        for thread in threads
            .values_mut()
            .filter(|thread| thread["status"] == "running")
        {
            thread["status"] = json!("error");
            thread["reply"] = json!("Сервер перезапустился. Отправьте запрос ещё раз.");
        }
        Ok(())
    }

    pub(super) fn sticker_agent_summaries(&self, user: &str) -> Vec<Value> {
        self.db["sticker_agent_threads"]
            .as_object()
            .into_iter()
            .flat_map(|threads| threads.values())
            .filter(|thread| thread["owner"] == user)
            .filter_map(|thread| {
                let pack = s(thread, "packId");
                let items = pack_items(self, user, pack);
                let first = items.first()?;
                Some(json!({
                    "packId":pack, "name":first["pack"], "id":thread["id"],
                    "status":thread["status"], "seen":thread["seen"] == true,
                    "revision":thread["steps"].as_array().map_or(0, Vec::len)
                }))
            })
            .collect()
    }

    fn sticker_agent_state(&self, key: &str) -> Result<Value, String> {
        let mut state = self.db["sticker_agent_threads"][key].clone();
        if let Some(fields) = state.as_object_mut() {
            fields.remove("owner");
            fields.remove("packId");
            fields.remove("seen");
        }
        if let Some(items) = state.get_mut("drafts").and_then(Value::as_array_mut) {
            for item in items {
                let image = self.sticker_image(item)?;
                item.as_object_mut().unwrap().remove("asset");
                item["image"] = json!(image);
            }
        }
        Ok(state)
    }

    pub(super) fn sticker_agent_request(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        let pack = s(request, "packId");
        let items = pack_items(self, user, pack);
        let pack_name = items
            .first()
            .map(|item| s(item, "pack").to_owned())
            .ok_or("Личный набор не найден")?;
        let key = thread_key(user, pack);
        if request["op"] == "sticker_agent_state" {
            return self.sticker_agent_state(&key);
        }
        let thread = self.db["sticker_agent_threads"][&key].clone();
        if request["op"] == "sticker_agent_seen" {
            if thread["id"] == request["draftId"]
                && thread["seen"] != true
                && matches!(s(&thread, "status"), "review" | "answer" | "error")
            {
                self.db["sticker_agent_threads"][&key]["seen"] = json!(true);
                if let Err(error) = self.save() {
                    self.db["sticker_agent_threads"][&key] = thread;
                    return Err(error);
                }
            }
            return Ok(json!({"ok":true}));
        }
        if thread.is_null() || thread["id"] != request["draftId"] {
            return Err("Этот предпросмотр устарел".into());
        }
        if thread["status"] == "saved" {
            return self.sticker_agent_state(&key);
        }
        let drafts = arr(&thread["drafts"]);
        if thread["status"] != "review" || drafts.is_empty() {
            return Err("Нет черновиков для подтверждения".into());
        }
        let previous = self.db["stickers"].clone();
        let mut results = Vec::new();
        for batch in drafts.chunks(PAGE_SIZE) {
            for draft in batch {
                let result = self.sticker_image(draft).and_then(|image| {
                    let mut entry =
                        json!({"name":draft["name"], "keywords":draft["keywords"], "image":image});
                    if let Some(target) = draft["targetId"].as_str() {
                        entry["op"] = json!("save_sticker_item");
                        entry["pack"] = json!(pack_name);
                        entry["sticker"] = json!(target);
                        self.edit_personal_sticker_pack(&entry, user, pack, false)
                    } else {
                        let digest = token_hash(&image);
                        if pack_items(self, user, pack).iter().any(|item| {
                            s(item, "name") == s(draft, "name").trim()
                                && (item["asset"] == digest || item["image"] == image)
                        }) {
                            return Err("Такой стикер уже есть в наборе".into());
                        }
                        self.store_sticker_pack(
                            &json!({"pack":pack_name, "stickers":[entry]}),
                            user,
                            false,
                        )
                    }
                });
                results.push(json!({"name":draft["name"], "error":result.err()}));
            }
        }
        let current = &mut self.db["sticker_agent_threads"][&key];
        current["status"] = json!("saved");
        let saved = results
            .iter()
            .filter(|item| item["error"].is_null())
            .count();
        current["reply"] = json!(format!("Сохранено стикеров: {saved} из {}.", results.len()));
        current.as_object_mut().unwrap().remove("drafts");
        current["results"] = json!(results);
        if let Err(error) = self.save() {
            self.db["stickers"] = previous;
            self.db["sticker_agent_threads"][&key] = thread;
            return Err(error);
        }
        self.sticker_agent_state(&key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const IMAGE: &str = "data:image/png;base64,iVBORw0KGgo=";

    #[test]
    fn pack_pages_carry_metadata_and_total() {
        let rows: Vec<_> = (0..23)
            .map(|id| {
                json!({"id":id.to_string(),"name":"Эмоция",
            "keywords":["слово"],"pack":"Рокси","owner":"owner"})
            })
            .collect();
        let rows = rows.iter().collect::<Vec<_>>();
        for (offset, size, next) in [(0, 10, Some(10)), (10, 10, Some(20)), (20, 3, None)] {
            let page = pack_page("pack", &rows, offset);
            assert_eq!(page["total"], 23);
            assert_eq!(page["nextCursor"], json!(next));
            assert_eq!(arr(&page["stickers"]).len(), size);
            assert_eq!(
                page["stickers"][0]["image"],
                format!("sombra:sticker:{offset}")
            );
            assert_eq!(page["stickers"][0]["keywords"], json!(["слово"]));
        }
        assert_eq!(pack_page("pack", &[], 0)["total"], 0);
    }

    #[test]
    fn configured_worker_uses_a_lease_for_pack_access_and_previews() {
        let dir = std::env::temp_dir().join(format!("sombra-agent-worker-{}", super::super::id()));
        let mut backend = Backend::open(dir.join("db.json")).unwrap();
        let account = backend
            .request(json!({"op":"register","email":"worker@example.test",
            "name":"Test","password":"strong-password"}))
            .unwrap();
        let session = s(&account, "token");
        let account = backend.authenticate(session).unwrap();
        let user = s(&account, "id");
        let bot = json!({"id":"worker","enabled":true,"token_hash":token_hash("worker-token")});
        backend.sticker_drafts.bot_id = Some("worker".into());
        backend.db["bots"].as_array_mut().unwrap().push(bot.clone());
        backend
            .import_sticker_pack(
                &json!({"pack":"Рокси","stickers":[{"name":"Привет","image":IMAGE}]}),
                user,
            )
            .unwrap();
        let pack = backend.personal_pack_id(user, "Рокси").unwrap();
        let request_id = super::super::id();
        let request = json!({"op":"sticker_agent_start","token":session,"requestId":request_id,
                             "packId":pack,"prompt":"Новое выражение"});
        assert_eq!(backend.request(request).unwrap()["status"], "running");
        let claim = json!({"action":"claim"});
        assert!(backend
            .sticker_agent_worker(&claim, &json!({"id":"foreign","enabled":true}))
            .is_err());
        let draft = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(draft["id"], request_id);
        assert!(backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].is_null());
        let scoped =
            |action: &str| json!({"action":action,"job":draft["job"],"lease":draft["lease"]});
        let mut forged = scoped("page");
        forged["lease"] = json!("foreign");
        assert!(backend.sticker_agent_worker(&forged, &bot).is_err());
        let page = backend.sticker_agent_worker(&scoped("page"), &bot).unwrap();
        assert_eq!(page["total"], 1);
        let mut reference = scoped("reference");
        reference["sticker"] = json!("foreign");
        assert!(backend.sticker_agent_worker(&reference, &bot).is_err());
        reference["sticker"] = page["stickers"][0]["id"].clone();
        assert_eq!(
            backend.sticker_agent_worker(&reference, &bot).unwrap()["image"],
            IMAGE
        );
        let mut step = scoped("step");
        step["name"] = json!("Генерация изображения");
        step["status"] = json!("done");
        backend.sticker_agent_worker(&step, &bot).unwrap();
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(2, 2)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        use base64::{engine::general_purpose::STANDARD, Engine};
        let image = format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        );
        let mut finish = scoped("finish");
        finish["drafts"] = json!([{"name":"Злость","keywords":["злость"],"image":image}]);
        backend.sticker_agent_worker(&finish, &bot).unwrap();
        assert_eq!(pack_items(&backend, user, &pack).len(), 1);
        assert!(backend.sticker_agent_worker(&finish, &bot).is_err());
        let state = backend
            .sticker_agent_state(&thread_key(user, &pack))
            .unwrap();
        assert_eq!(state["status"], "review");
        assert_eq!(state["steps"][0]["status"], "done");
        assert!(state["drafts"][0]["image"]
            .as_str()
            .unwrap()
            .starts_with("data:image/webp"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn review_is_scoped_to_the_current_draft_and_retries_are_idempotent() {
        let dir = std::env::temp_dir().join(format!("sombra-sticker-agent-{}", super::super::id()));
        let path = dir.join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let account = backend
            .request(json!({"op":"register","email":"agent@example.test",
            "name":"Test","password":"strong-password"}))
            .unwrap();
        let token = s(&account, "token").to_owned();
        let owner = backend.authenticate(&token).unwrap();
        let user = s(&owner, "id");
        backend
            .import_sticker_pack(
                &json!({"pack":"Рокси", "stickers":[{"name":"Привет","image":IMAGE}]}),
                user,
            )
            .unwrap();
        let pack = backend.personal_pack_id(user, "Рокси").unwrap();
        let key = thread_key(user, &pack);
        let asset = token_hash(IMAGE);
        let confirm = |backend: &mut Backend, caller: &str, draft: &str| {
            backend.sticker_agent_request(
                &json!({"op":"sticker_agent_confirm","packId":pack,"draftId":draft,
                "drafts":[{"name":"Подмена","image":IMAGE}]}),
                caller,
            )
        };
        assert!(confirm(&mut backend, user, "new").is_err());
        backend.db["sticker_agent_threads"][&key] = json!({"id":"new","status":"running"});
        assert!(confirm(&mut backend, user, "new").is_err());
        backend.db["sticker_agent_threads"][&key] = json!({"id":"new","status":"review","owner":user,"packId":pack,
            "drafts":[{"name":"Злость","keywords":["злость"],"asset":asset}]});
        assert_eq!(pack_items(&backend, user, &pack).len(), 1);
        assert_eq!(
            backend.sticker_agent_summaries(user),
            vec![
                json!({"id":"new","packId":pack,"name":"Рокси","status":"review","seen":false,"revision":0})
            ]
        );
        assert!(backend.sticker_agent_summaries("guest").is_empty());
        for (draft, expected) in [("old", false), ("new", true)] {
            backend
                .sticker_agent_request(
                    &json!({"op":"sticker_agent_seen","packId":pack,"draftId":draft}),
                    user,
                )
                .unwrap();
            assert_eq!(backend.sticker_agent_summaries(user)[0]["seen"], expected);
        }
        assert!(confirm(&mut backend, "guest", "new").is_err());
        assert!(confirm(&mut backend, user, "old").is_err());
        let result = confirm(&mut backend, user, "new").unwrap();
        assert_eq!(result["results"], json!([{"name":"Злость","error":null}]));
        assert_eq!(confirm(&mut backend, user, "new").unwrap(), result);
        let mut backend = Backend::open(path.clone()).unwrap();
        assert_eq!(confirm(&mut backend, user, "new").unwrap(), result);
        let rows = pack_items(&backend, user, &pack);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1]["name"], "Злость");
        let sticker = s(rows[0], "id").to_owned();
        backend.db["sticker_agent_threads"][&key] = json!({"id":"duplicate","status":"review","owner":user,"packId":pack,
            "drafts":[{"name":"Привет","keywords":["другие"],"asset":asset}]});
        let result = confirm(&mut backend, user, "duplicate").unwrap();
        assert!(result["results"][0]["error"].is_string());
        assert_eq!(
            pack_items(&backend, user, &pack)[0]["keywords"],
            Value::Null
        );

        backend.db["sticker_agent_threads"][&key] = json!({"id":"edit","status":"review","owner":user,"packId":pack,
            "drafts":[{"name":"Новый привет","keywords":["привет"],"asset":asset,"targetId":sticker}]});
        let result = confirm(&mut backend, user, "edit").unwrap();
        assert_eq!(result["results"][0]["error"], Value::Null);
        let rows = pack_items(&backend, user, &pack);
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|item| item["name"] == "Новый привет"));
        assert!(rows.iter().any(|item| item["name"] == "Злость"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
