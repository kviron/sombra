use super::{arr, s, sticker_catalog::sticker_pack_id, sticker_drafts::direct_sticker_prompt, token_hash, validate_sticker, Backend};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashSet};

pub(super) const WORKER: &str = "bot_sticker_agent";
const JOB_TTL: u64 = 300;

#[derive(Default)]
pub(super) struct Jobs(BTreeMap<String, Job>);

struct Job {
    owner: String,
    pack: String,
    session: String,
    references: Vec<String>,
    approved_draft: Option<Value>,
    lease: Option<(String, String)>,
    created: u64,
    next_batch: usize,
    revised_previews: usize,
    pack_series: bool,
}

const PAGE_SIZE: usize = 10;
const MAX_TURNS: usize = 20;
const MAX_REFERENCES: usize = 8;
const MAX_ATTACHED_STICKERS: usize = 20;
const PACK_SERIES_STAGE_SIZE: usize = 3;
const MAX_CHATS: usize = 3;
const DEFAULT_CHAT: &str = "default";
const CHAT_NOT_FOUND: &str = "Чат не найден";
const PREVIEW_STALE: &str = "STICKER_PREVIEW_STALE";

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

fn requested_chat(request: &Value) -> Result<&str, String> {
    match request.get("chatId") {
        None => Ok(DEFAULT_CHAT),
        Some(value) => value
            .as_str()
            .filter(|id| *id == DEFAULT_CHAT || uuid::Uuid::parse_str(id).is_ok())
            .ok_or_else(|| CHAT_NOT_FOUND.into()),
    }
}

fn chat_key(user: &str, pack: &str, chat: &str) -> String {
    if chat == DEFAULT_CHAT {
        return thread_key(user, pack);
    }
    token_hash(&format!("sticker-agent-chat:{user}:{pack}:{chat}"))
}

fn chat_id(thread: &Value) -> &str {
    thread["chatId"].as_str().unwrap_or(DEFAULT_CHAT)
}

fn chat_title(thread: &Value) -> String {
    if let Some(title) = thread["title"].as_str() {
        return title.to_owned();
    }
    let prompt = thread["history"]
        .get(0)
        .and_then(|turn| turn["prompt"].as_str())
        .unwrap_or_else(|| s(thread, "prompt"));
    let title: String = prompt
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(48)
        .collect();
    if title.is_empty() {
        "Новый чат".to_owned()
    } else {
        title
    }
}

fn chat_order(thread: &Value) -> u64 {
    thread["chatOrder"].as_u64().unwrap_or_default()
}

fn pending_sticker_turns(thread: &Value) -> Vec<Value> {
    let mut pending = arr(&thread["draftQueue"]);
    pending.retain(|turn| turn["status"] == "review");
    if thread["status"] == "review" {
        pending.push(json!({"id":thread["id"],"status":"review",
            "drafts":thread["drafts"],"savedDrafts":thread["savedDrafts"]}));
    }
    pending
}

fn pending_previews(turn: &Value) -> impl Iterator<Item = (usize, &Value)> {
    turn["drafts"].as_array().into_iter().flatten().enumerate()
        .filter(|(index, item)| item.is_object()
            && !turn["savedDrafts"].as_array().is_some_and(|saved| saved.contains(&json!(index))))
}

fn latest_preview_turn(queue: &[Value]) -> Option<usize> {
    queue.iter().rposition(|turn| turn["status"] == "review" && pending_previews(turn).next().is_some())
}

fn preview_id(turn: &Value, index: usize, item: &Value) -> String {
    format!("{}:{index}:{}", s(turn, "id"), token_hash(&item.to_string()))
}

fn preview_metadata(turn: &Value, position: usize, index: usize, item: &Value) -> Value {
    json!({"id":preview_id(turn, index, item), "position":position, "name":item["name"],
        "keywords":item["keywords"], "targetId":item["targetId"]})
}

fn interrupt_thread(thread: &mut Value, status: &str, message: &str) {
    thread.as_object_mut().unwrap().remove("generatingDraft");
    let has_previews = thread["drafts"].as_array().is_some_and(|items| items.iter().any(Value::is_object));
    thread["status"] = json!(if has_previews { "review" } else { status });
    thread["reply"] = json!(if let Some(progress) = pack_series_progress(thread) {
        format!("Готово {} из {}. {message} Чтобы возобновить серию, напишите «продолжи».",
            progress["completed"], progress["total"])
    } else if has_previews {
        format!("{message} Готовые черновики можно сохранить.")
    } else {
        message.to_owned()
    });
}

fn pack_series_progress(thread: &Value) -> Option<Value> {
    let total = thread["packSeries"]["targets"].as_array()?.len();
    Some(json!({"completed":arr(&thread["completedTargets"]).len(),"total":total}))
}

fn pack_series_followup(prompt: &str) -> bool {
    matches!(prompt.to_lowercase().trim_matches([' ', '.', '?', '!', '…']),
        "продолжи" | "продолжай" | "продолжи дальше" | "продолжай дальше" |
        "давай дальше" | "дальше" | "continue" | "keep going")
}

fn completed_targets(thread: &Value) -> BTreeSet<&str> {
    thread["history"].as_array().into_iter().flatten().rev().take(6)
        .chain(std::iter::once(thread))
        .flat_map(|turn| turn["completedTargets"].as_array().into_iter().flatten())
        .filter_map(Value::as_str)
        .chain(thread["draftQueue"].as_array().into_iter().flatten()
            .flat_map(|turn| turn["drafts"].as_array().into_iter().flatten())
            .filter_map(|draft| draft["targetId"].as_str()))
        .collect()
}

fn chat_reference_assets(thread: &Value) -> HashSet<String> {
    std::iter::once(thread)
        .chain(thread["history"].as_array().into_iter().flatten())
        .flat_map(|turn| ["referenceAssets", "inheritedReferenceAssets"].map(|field| &turn[field]))
        .flat_map(|assets| assets.as_array().into_iter().flatten())
        .filter_map(Value::as_str)
        .filter(|asset| {
            asset.len() == 43
                && asset.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
        })
        .map(str::to_owned)
        .collect()
}

fn retain_unreferenced_assets(value: &Value, candidates: &mut HashSet<String>) {
    if candidates.is_empty() {
        return;
    }
    match value {
        Value::String(value) => {
            candidates.remove(value);
        }
        Value::Array(values) => {
            for value in values {
                retain_unreferenced_assets(value, candidates);
            }
        }
        Value::Object(fields) => {
            for value in fields.values() {
                retain_unreferenced_assets(value, candidates);
            }
        }
        _ => {}
    }
}

impl Backend {
    fn remove_unused_chat_references(&self, mut candidates: HashSet<String>) {
        retain_unreferenced_assets(&self.db, &mut candidates);
        for asset in candidates {
            if let Err(error) = std::fs::remove_file(self.sticker_asset_path(&asset)) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    eprintln!("Failed to remove unused sticker chat attachment: {:?}", error.kind());
                }
            }
        }
    }

    fn agent_pack_name(&self, user: &str, pack: &str) -> Option<&str> {
        pack_items(self, user, pack)
            .first()
            .map(|item| s(item, "pack"))
            .or_else(|| {
                let draft = &self.db["sticker_pack_drafts"][pack];
                (draft["owner"] == user).then(|| s(draft, "name"))
            })
    }

    pub(super) fn sticker_pack_drafts(&self, user: &str) -> Vec<Value> {
        self.db["sticker_pack_drafts"].as_object().into_iter().flatten()
            .filter(|(_, draft)| draft["owner"] == user)
            .map(|(pack, draft)| json!({"id":pack,"name":draft["name"]}))
            .collect()
    }

    fn sticker_chats<'a>(
        &'a self,
        user: &'a str,
        pack: &'a str,
    ) -> impl Iterator<Item = &'a Value> {
        self.db["sticker_agent_threads"]
            .as_object()
            .into_iter()
            .flat_map(|threads| threads.values())
            .filter(move |thread| thread["owner"] == user && thread["packId"] == pack)
    }

    fn next_sticker_chat_order(&self, user: &str, pack: &str) -> u64 {
        self.sticker_chats(user, pack)
            .map(chat_order)
            .max()
            .unwrap_or_default()
            .saturating_add(1)
    }

    fn write_sticker_chat(&mut self, key: &str, next: Option<Value>) -> Result<(), String> {
        let threads = self.db["sticker_agent_threads"].as_object_mut().unwrap();
        let previous = threads.remove(key);
        if let Some(thread) = next {
            threads.insert(key.to_owned(), thread);
        }
        if let Err(error) = self.save() {
            let threads = self.db["sticker_agent_threads"].as_object_mut().unwrap();
            threads.remove(key);
            if let Some(thread) = previous {
                threads.insert(key.to_owned(), thread);
            }
            return Err(error);
        }
        Ok(())
    }

    pub(super) fn sticker_agent_chats_request(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        let pack = s(request, "packId");
        if self.agent_pack_name(user, pack).is_none() {
            return Err("Личный набор не найден".into());
        }
        let action = s(request, "action");
        let mut created = None;
        match action {
            "list" => {}
            "create" => {
                if self.sticker_chats(user, pack).count() >= MAX_CHATS {
                    return Err("Можно создать не больше трёх чатов на набор.".into());
                }
                let chat = super::id();
                let order = self.next_sticker_chat_order(user, pack);
                self.write_sticker_chat(
                    &chat_key(user, pack, &chat),
                    Some(json!({"owner":user,"packId":pack,"chatId":chat,"chatOrder":order})),
                )?;
                created = Some(chat);
            }
            "clear" | "delete" => {
                let chat = requested_chat(request)?;
                let key = chat_key(user, pack, chat);
                let thread = &self.db["sticker_agent_threads"][&key];
                if thread.is_null() {
                    return Err(CHAT_NOT_FOUND.into());
                }
                let reference_assets = chat_reference_assets(thread);
                let next = (action == "clear").then(|| {
                    let mut thread = thread.clone();
                    if thread["status"] == "running" {
                        interrupt_thread(&mut thread, "cancelled", "Запрос остановлен.");
                    }
                    json!({"owner":user,"packId":pack,"chatId":chat,
                        "chatOrder":self.next_sticker_chat_order(user, pack),
                        "draftQueue":pending_sticker_turns(&thread)})
                });
                self.write_sticker_chat(&key, next)?;
                self.sticker_agent.0.remove(&key);
                self.remove_unused_chat_references(reference_assets);
            }
            _ => return Err("Неизвестное действие с чатом".into()),
        }
        if action != "list" {
            self.state_events.notify();
        }
        let mut chats: Vec<_> = self.sticker_chats(user, pack).collect();
        chats.sort_by_key(|thread| std::cmp::Reverse(chat_order(thread)));
        let mut result = json!({"chats": chats.into_iter().map(|thread| {
            json!({"id":chat_id(thread), "title":chat_title(thread)})
        }).collect::<Vec<_>>()});
        if let Some(chat) = created {
            result["chatId"] = json!(chat);
        }
        Ok(result)
    }

    pub(super) fn start_sticker_agent(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        if !self.sticker_drafts_supported() {
            return Err("Генератор стикеров недоступен".into());
        }
        self.prune_sticker_agent_jobs(super::now());
        let pack = s(request, "packId");
        let mut new_pack = None;
        if self.agent_pack_name(user, pack).is_none() {
            let name = s(request, "packName").trim();
            if uuid::Uuid::parse_str(pack).is_err() || name.is_empty()
                || name.chars().count() > 60 || name.chars().any(char::is_control)
                || request["op"] != "sticker_agent_start"
                || !self.db["sticker_pack_drafts"][pack].is_null()
                || self.db["stickers"].as_array().unwrap().iter().any(|item|
                    sticker_pack_id(item).as_deref() == Some(pack))
            {
                return Err("Личный набор не найден".into());
            }
            if self.personal_pack_id(user, name).is_some()
                || self.sticker_pack_draft_id(user, name).is_some()
            {
                return Err("Набор с таким названием уже есть".into());
            }
            if self.sticker_pack_drafts(user).len() >= 20 {
                return Err("Можно создать до 20 черновых наборов".into());
            }
            new_pack = Some(json!({"owner":user,"name":name}));
        }
        let chat = requested_chat(request)?;
        let key = chat_key(user, pack, chat);
        let id = s(request, "requestId");
        let thread = &self.db["sticker_agent_threads"][&key];
        if thread["id"] == id || arr(&thread["history"]).iter().any(|turn| turn["id"] == id) {
            return self.sticker_agent_state(&key);
        }
        let approved_draft = if request["op"] == "sticker_agent_approve" {
            let approval = &request["approveDraftId"];
            if !approval.is_string()
                || thread["id"] != *approval
                || thread["generationError"] != "safety"
                || !thread["proposal"].is_object()
            {
                return Err("Это предложение уже неактуально".into());
            }
            Some(thread["proposal"].clone())
        } else {
            None
        };
        let prompt = approved_draft
            .as_ref()
            .map_or(s(request, "prompt").trim(), |draft| s(draft, "prompt"));
        if approved_draft.is_none() && direct_sticker_prompt(prompt) == Some("") {
            return Err("Напишите описание после /direct".into());
        }
        if uuid::Uuid::parse_str(id).is_err() || prompt.is_empty() || prompt.chars().count() > 2000
        {
            return Err("Некорректный запрос к агенту".into());
        }
        if thread.is_null() {
            if request.get("chatId").is_some() {
                return Err(CHAT_NOT_FOUND.into());
            }
            if self.sticker_chats(user, pack).count() >= MAX_CHATS {
                return Err("Можно создать не больше трёх чатов на набор.".into());
            }
        }
        if self.sticker_agent.0.values().any(|job| job.owner == user) {
            return Err("Агент уже работает над запросом".into());
        }
        let mut references = if approved_draft.is_some() {
            let assets = if thread["inheritedReferenceAssets"].is_array() {
                &thread["inheritedReferenceAssets"]
            } else {
                &thread["referenceAssets"]
            };
            arr(assets)
                .iter()
                .map(|asset| {
                    asset
                        .as_str()
                        .ok_or_else(|| "Референс недоступен".to_owned())
                        .and_then(|asset| self.sticker_image(&json!({"asset":asset})))
                })
                .collect::<Result<Vec<_>, _>>()?
        } else {
            match request.get("references") {
                None => Vec::new(),
                Some(value) => value
                    .as_array()
                    .filter(|items| items.len() <= MAX_REFERENCES)
                    .ok_or("Приложите до восьми изображений")?
                    .iter()
                    .map(|value| {
                        let image = value.as_str().ok_or("Некорректный референс")?;
                        validate_sticker(image)?;
                        Ok::<String, String>(image.to_owned())
                    })
                    .collect::<Result<Vec<_>, _>>()?,
            }
        };

        let sticker_references = if approved_draft.is_some() {
            arr(&thread["stickerReferences"])
        } else if let Some(value) = request.get("stickerIds") {
            let ids = value.as_array()
                .filter(|ids| ids.len() <= MAX_ATTACHED_STICKERS)
                .ok_or("Можно приложить до 20 стикеров из набора")?;
            let items = pack_items(self, user, pack);
            let mut seen = std::collections::HashSet::new();
            ids.iter().map(|value| {
                let id = value.as_str().filter(|id| seen.insert(*id)).ok_or("Некорректный стикер")?;
                let item = items.iter().find(|item| item["id"] == id).ok_or("Стикер не найден в наборе")?;
                Ok::<Value, &str>(json!({"id":id, "packId":pack, "name":item["name"],
                    "keywords":arr(&item["keywords"])}))
            }).collect::<Result<Vec<_>, _>>()?
        } else {
            Vec::new()
        };
        if approved_draft.is_none() && direct_sticker_prompt(prompt).is_some() && !sticker_references.is_empty() {
            return Err("Для работы с прикреплёнными стикерами отправьте обычный запрос, без /direct.".into());
        }
        let draft_queue = pending_sticker_turns(thread);
        let resumes_pack_series = thread["packSeries"].is_object() && pack_series_followup(prompt);
        if !resumes_pack_series && draft_queue.iter().map(|turn| turn["drafts"].as_array().map_or(0, |drafts| drafts.len().saturating_sub(arr(&turn["savedDrafts"]).len()))).sum::<usize>() >= 100 {
            return Err("Сохраните часть черновиков перед новой генерацией".into());
        }
        let mut history = arr(&thread["history"]);
        let title = if thread["id"].is_string() {
            history.push(
                json!({"id":thread["id"], "prompt":thread["prompt"], "reply":thread["reply"],
                "steps":thread["steps"], "stickerReferences":thread["stickerReferences"], "referenceAssets":thread["referenceAssets"], "generationError":thread["generationError"], "completedTargets":thread["completedTargets"], "packSeries":thread["packSeries"]}),
            );
            chat_title(thread)
        } else {
            chat_title(&json!({"prompt":prompt}))
        };
        let inherited = if approved_draft.is_some() {
            thread["inheritedReferenceAssets"].is_array()
        } else {
            references.is_empty() && direct_sticker_prompt(prompt).is_none()
        };
        if inherited && approved_draft.is_none() {
            if let Some(assets) = history.iter().rev()
                .filter_map(|turn| turn["referenceAssets"].as_array())
                .find(|assets| !assets.is_empty())
            {
                references = assets.iter().take(MAX_REFERENCES)
                    .filter_map(Value::as_str)
                    .filter_map(|asset| self.sticker_image(&json!({"asset":asset})).ok())
                    .collect();
            }
        }
        let reference_assets = references
            .iter()
            .map(|image| {
                let asset = token_hash(image);
                self.write_sticker_asset(image, &asset)?;
                Ok::<String, String>(asset)
            })
            .collect::<Result<Vec<_>, _>>()?;
        if history.len() >= MAX_TURNS {
            history.remove(0);
        }
        let order = self.next_sticker_chat_order(user, pack);
        let creating = new_pack.is_some();
        if let Some(draft) = new_pack {
            self.db["sticker_pack_drafts"][pack] = draft;
        }
        let written = self.write_sticker_chat(
            &key,
            Some(json!({
                "id":id, "prompt":prompt, "history":history, "status":"running", "steps":[],
                "owner":user, "packId":pack, "chatId":chat, "chatOrder":order, "title":title,
                "referenceAssets":if inherited { vec![] } else { reference_assets.clone() },
                "inheritedReferenceAssets":(inherited && !reference_assets.is_empty()).then_some(reference_assets),
                "stickerReferences":sticker_references, "draftQueue":draft_queue
            })),
        );
        if let Err(error) = written {
            if creating {
                self.db["sticker_pack_drafts"].as_object_mut().unwrap().remove(pack);
            }
            return Err(error);
        }
        self.sticker_agent.0.insert(
            key.clone(),
            Job {
                owner: user.into(),
                pack: pack.into(),
                session: s(request, "token").into(),
                references,
                approved_draft,
                lease: None,
                created: super::now(),
                next_batch: 0,
                revised_previews: 0,
                pack_series: false,
            },
        );
        self.sticker_agent_state(&key)
    }

    pub(super) fn sticker_agent_deadlines(&self) -> impl Iterator<Item = u64> + '_ {
        self.sticker_agent
            .0
            .values()
            .map(|job| job.created + JOB_TTL)
    }

    pub(super) fn prune_sticker_agent_jobs(&mut self, now: u64) {
        let expired = self
            .sticker_agent
            .0
            .iter()
            .filter(|(_, job)| {
                now.saturating_sub(job.created) >= JOB_TTL
                    || self.authenticate(&job.session).is_err()
                    || self.agent_pack_name(&job.owner, &job.pack).is_none()
            })
            .map(|(key, _)| key.clone())
            .collect::<Vec<_>>();
        if expired.is_empty() {
            return;
        }
        for key in expired {
            self.sticker_agent.0.remove(&key);
            let thread = &mut self.db["sticker_agent_threads"][&key];
            interrupt_thread(thread, "error", "Запрос к агенту истёк или больше нет доступа к набору.");
        }
        if let Err(error) = self.save() {
            eprintln!("Failed to persist expired sticker agent requests: {error}");
        }
        self.state_events.notify();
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
        self.prune_sticker_agent_jobs(super::now());
        let worker = s(bot, "token_hash");
        if request["action"] == "claim" {
            if self.sticker_agent.0.values().any(|job| job.lease.is_some()) {
                return Ok(json!({"draft":null}));
            }
            let threads = &self.db["sticker_agent_threads"];
            let Some((key, job)) = self
                .sticker_agent
                .0
                .iter_mut()
                .filter(|(key, job)| {
                    if job.approved_draft.is_some() {
                        request["supportsApproval"] == true
                    } else {
                        request["supportsDirect"] == true
                            || direct_sticker_prompt(s(&threads[key.as_str()], "prompt")).is_none()
                    }
                })
                .min_by_key(|(_, job)| job.created)
            else {
                return Ok(json!({"draft":null}));
            };
            let lease = super::id();
            job.lease = Some((token_hash(&lease), worker.into()));
            let thread = &self.db["sticker_agent_threads"][key];
            let direct = job.approved_draft.is_none()
                .then(|| direct_sticker_prompt(s(thread, "prompt")))
                .flatten();
            let mut history = if direct.is_some() { Vec::new() } else { arr(&thread["history"]) };
            for turn in history.iter_mut().filter_map(Value::as_object_mut) {
                turn.remove("referenceAssets");
            }
            return Ok(
                json!({"draft":{"id":thread["id"], "job":key, "owner":job.owner,
                "lease":lease, "prompt":thread["prompt"],"references":job.references,"history":history,
                "streamDrafts":true, "completedTargets":completed_targets(thread),
                "supportsPackSeries":true, "canResumePackSeries":thread["history"].as_array()
                    .and_then(|history| history.last()).is_some_and(|last| last["packSeries"].is_object()),
                "activePackSeries":job.pack_series, "nextBatch":job.next_batch,
                "directPrompt":direct,"approvedDraft":job.approved_draft,
                "inheritedReferences":thread["inheritedReferenceAssets"].is_array(),
                "stickerReferences":thread["stickerReferences"]}}),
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
            "list_pack" => Ok(json!({"stickers":items.iter().map(|item| json!({
                "id":item["id"], "name":item["name"], "keywords":item["keywords"]
            })).collect::<Vec<_>>()})),
            action @ ("list_previews" | "read_preview") => {
                let thread = &self.db["sticker_agent_threads"][key];
                if thread["status"] != "running" || thread["owner"] != job.owner || thread["packId"] != job.pack {
                    return Err(DENIED.into());
                }
                let queue = thread["draftQueue"].as_array().map(Vec::as_slice).unwrap_or_default();
                let mut previews = latest_preview_turn(queue).into_iter().flat_map(|index| {
                    let turn = &queue[index];
                    pending_previews(turn).enumerate().map(move |(position, (index, item))|
                        (preview_metadata(turn, position + 1, index, item), item))
                });
                if action == "list_previews" {
                    return Ok(json!({"items":previews.map(|(metadata, _)| metadata).collect::<Vec<_>>()}));
                }
                let (mut metadata, item) = previews
                    .find(|(metadata, _)| metadata["id"] == request["previewId"])
                    .ok_or(PREVIEW_STALE)?;
                metadata["image"] = json!(self.sticker_image(item)?);
                Ok(metadata)
            }
            "begin_pack_series" => {
                let mut next = self.db["sticker_agent_threads"][key].clone();
                if job.approved_draft.is_some() || (!job.pack_series && (job.next_batch != 0 || !next["drafts"].is_null())) {
                    return Err("STICKER_DRAFT_INVALID".into());
                }
                let (mut series, completed) = if job.pack_series {
                    (next["packSeries"].clone(), arr(&next["completedTargets"]))
                } else if request["resume"] == true {
                    let last = next["history"].as_array()
                        .and_then(|history| history.last())
                        .filter(|turn| turn["packSeries"].is_object())
                        .ok_or("STICKER_DRAFT_INVALID")?;
                    (last["packSeries"].clone(), arr(&last["completedTargets"]))
                } else {
                    let ids = items.iter().map(|item| &item["id"]).collect::<Vec<_>>();
                    (json!({"targets":ids,"prompt":next["prompt"]}), Vec::new())
                };
                let mut skipped = arr(&series["skipped"]);
                let active: HashSet<_> = items.iter().map(|item| s(item, "id")).collect();
                let mut pending = Vec::new();
                for id in arr(&series["targets"]) {
                    if completed.contains(&id) || skipped.contains(&id) {
                        continue;
                    }
                    if id.as_str().is_some_and(|id| active.contains(id)) {
                        pending.push(id);
                    } else {
                        skipped.push(id);
                    }
                }
                let result = json!({"targets":pending.iter().take(PACK_SERIES_STAGE_SIZE).collect::<Vec<_>>(),
                    "hasMore":pending.len() > PACK_SERIES_STAGE_SIZE,"completed":completed.len(),
                    "skipped":skipped.len(),"total":arr(&series["targets"]).len(),"prompt":series["prompt"]});
                series["skipped"] = json!(skipped);
                next["packSeries"] = series;
                next["completedTargets"] = json!(completed);
                next["draftRevision"] = json!(next["draftRevision"].as_u64().unwrap_or_default() + 1);
                self.write_sticker_chat(key, Some(next))?;
                let job = self.sticker_agent.0.get_mut(key).ok_or(DENIED)?;
                job.pack_series = true;
                job.created = super::now();
                self.state_events.notify();
                Ok(result)
            }
            "yield_pack_series" if job.pack_series => {
                let job = self.sticker_agent.0.get_mut(key).ok_or(DENIED)?;
                job.lease = None;
                job.created = super::now();
                Ok(json!({"ok":true}))
            }
            "skip_pack_target" if job.pack_series => {
                let mut next = self.db["sticker_agent_threads"][key].clone();
                let target = &request["targetId"];
                let mut skipped = arr(&next["packSeries"]["skipped"]);
                if !arr(&next["packSeries"]["targets"]).contains(target)
                    || arr(&next["completedTargets"]).contains(target)
                {
                    return Err("STICKER_DRAFT_INVALID".into());
                }
                if !skipped.contains(target) {
                    skipped.push(target.clone());
                    next["packSeries"]["skipped"] = json!(skipped);
                    self.write_sticker_chat(key, Some(next))?;
                }
                self.sticker_agent.0.get_mut(key).ok_or(DENIED)?.created = super::now();
                Ok(json!({"ok":true}))
            }
            "page" => {
                let mut page = pack_page(&job.pack, &items, request["cursor"].as_u64().unwrap_or(0) as usize);
                page["name"] = json!(self.agent_pack_name(&job.owner, &job.pack));
                Ok(page)
            },
            "reference" => {
                let item = items
                    .into_iter()
                    .find(|item| item["id"] == request["sticker"]);
                let Some(item) = item else {
                    let thread = &self.db["sticker_agent_threads"][key];
                    if job.pack_series && arr(&thread["packSeries"]["targets"]).contains(&request["sticker"]) {
                        return Ok(json!({"missing":true}));
                    }
                    return Err(DENIED.into());
                };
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
                let thread = &mut self.db["sticker_agent_threads"][key];
                let cleared = name == "Генерация изображения" && status == "error"
                    && thread.as_object_mut().unwrap().remove("generatingDraft").is_some();
                if cleared {
                    thread["draftRevision"] = json!(thread["draftRevision"].as_u64().unwrap_or_default() + 1);
                }
                let steps = thread["steps"]
                    .as_array_mut()
                    .ok_or(DENIED)?;
                if steps.len() < 80 {
                    steps.push(json!({"name":name,"status":status}));
                    self.state_events.notify();
                } else if cleared {
                    self.state_events.notify();
                }
                Ok(json!({"ok":true}))
            }
            "begin_preview" => {
                let name = s(request, "name").trim();
                let mut next = self.db["sticker_agent_threads"][key].clone();
                let limit = if job.pack_series { arr(&next["packSeries"]["targets"]).len() } else { 20 };
                if !(1..=40).contains(&name.chars().count()) || arr(&next["drafts"]).len() >= limit {
                    return Err("STICKER_DRAFT_INVALID".into());
                }
                next["generatingDraft"] = json!({"name":name,"generating":true});
                next["draftRevision"] = json!(next["draftRevision"].as_u64().unwrap_or_default() + 1);
                self.write_sticker_chat(key, Some(next))?;
                self.state_events.notify();
                Ok(json!({"ok":true}))
            }
            "finish" => {
                let previous = self.db["sticker_agent_threads"][key].clone();
                let failed = request["error"] == true;
                let reply = s(request, "text");
                let mut previews = arr(&previous["drafts"]);
                let mut queue = arr(&previous["draftQueue"]);
                let mut revised_previews = job.revised_previews;
                let mut targets = arr(&previous["completedTargets"]);
                let series_targets = arr(&previous["packSeries"]["targets"]);
                let limit = if job.pack_series { series_targets.len() } else { 20 };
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
                        .filter(|drafts| drafts.len() <= 10
                            && previews.len() + revised_previews + drafts.len() <= limit)
                        .ok_or("STICKER_DRAFT_INVALID")?;
                    if drafts.iter().any(|draft| !draft["previewId"].is_null()) {
                        if job.pack_series || job.approved_draft.is_some() || !previews.is_empty()
                            || drafts.iter().any(|draft| draft["previewId"].is_null())
                        {
                            return Err("STICKER_DRAFT_INVALID".into());
                        }
                        let turn = latest_preview_turn(&queue).ok_or(PREVIEW_STALE)?;
                        self.revise_sticker_previews(&mut queue[turn], drafts)?;
                        revised_previews += drafts.len();
                    } else if revised_previews > 0 && !drafts.is_empty() {
                        return Err("STICKER_DRAFT_INVALID".into());
                    } else {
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
                            if job.pack_series && !target.is_some_and(|item| {
                                series_targets.contains(&item["id"]) && !targets.contains(&item["id"])
                                    && !arr(&previous["packSeries"]["skipped"]).contains(&item["id"])
                            }) {
                                return Err("STICKER_DRAFT_INVALID".into());
                            }
                            let image = super::sticker_drafts::output_image(s(draft, "image"))?;
                            let asset = token_hash(&image);
                            self.write_sticker_asset(&image, &asset)?;
                            if let Some(target) = target {
                                if !targets.contains(&target["id"]) {
                                    targets.push(target["id"].clone());
                                }
                            }
                            previews.push(json!({"name":name,"keywords":keywords,"asset":asset,
                                "targetId":target.map(|item| &item["id"]), "targetName":target.map(|item| &item["name"])}));
                        }
                    }
                }
                if !failed && request["more"] == true {
                    let mut next = previous;
                    next["drafts"] = json!(previews);
                    next["draftQueue"] = json!(queue);
                    next["completedTargets"] = json!(targets);
                    next.as_object_mut().unwrap().remove("generatingDraft");
                    next["draftRevision"] = json!(next["draftRevision"].as_u64().unwrap_or_default() + 1);
                    self.write_sticker_chat(key, Some(next))?;
                    let job = self.sticker_agent.0.get_mut(key).ok_or(DENIED)?;
                    job.next_batch += 1;
                    job.revised_previews = revised_previews;
                    if job.pack_series {
                        job.created = super::now();
                    }
                    self.state_events.notify();
                    return Ok(json!({"ok":true}));
                }
                let generation_error = s(request, "generationError");
                let proposal = &request["proposal"];
                if !proposal.is_null()
                    && (failed
                        || generation_error != "safety"
                        || job.approved_draft.is_some()
                        || !previews.is_empty()
                        || revised_previews > 0
                        || !proposal.is_object()
                        || !(1..=1600).contains(&s(proposal, "prompt").chars().count())
                        || !(1..=40).contains(&s(proposal, "name").chars().count())
                        || super::parse_sticker_keywords(&proposal["keywords"])?.is_empty())
                {
                    return Err("STICKER_DRAFT_INVALID".into());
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
                    "Черновики готовы. Их можно сохранить в сетке стикеров.".into()
                } else {
                    reply.chars().take(2000).collect::<String>()
                });
                if !failed && matches!(generation_error, "safety" | "temporary" | "unknown" | "transparency") {
                    thread["generationError"] = json!(generation_error);
                    if proposal.is_object() {
                        thread["proposal"] = proposal.clone();
                    }
                }
                thread["drafts"] = json!(previews);
                thread["draftQueue"] = json!(queue);
                thread["completedTargets"] = json!(targets);
                thread.as_object_mut().unwrap().remove("generatingDraft");
                if failed {
                    interrupt_thread(thread, "error", "Генерация стикеров прервалась.");
                }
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

    fn revise_sticker_previews(&self, turn: &mut Value, drafts: &[Value]) -> Result<(), String> {
        const INVALID: &str = "STICKER_DRAFT_INVALID";
        let mut replacements = Vec::new();
        let mut selected = HashSet::new();
        for draft in drafts {
            let id = s(draft, "previewId");
            let (index, original) = pending_previews(turn)
                .find(|(index, item)| preview_id(turn, *index, item) == id)
                .ok_or(PREVIEW_STALE)?;
            if !selected.insert(index) || !draft["targetId"].is_null() {
                return Err(INVALID.into());
            }
            let name = s(if draft["name"].is_null() { original } else { draft }, "name").trim();
            let keywords = super::parse_sticker_keywords(
                if draft["keywords"].is_null() { &original["keywords"] } else { &draft["keywords"] },
            )?;
            if !(1..=40).contains(&name.chars().count()) || keywords.is_empty() {
                return Err(INVALID.into());
            }
            let image = super::sticker_drafts::output_image(s(draft, "image"))?;
            let asset = token_hash(&image);
            self.write_sticker_asset(&image, &asset)?;
            replacements.push((index, json!({"name":name,"keywords":keywords,"asset":asset,
                "targetId":original["targetId"],"targetName":original["targetName"]})));
        }
        for (index, replacement) in replacements {
            turn["drafts"][index] = replacement;
        }
        Ok(())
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
            interrupt_thread(thread, "error", "Генерация прервалась при перезапуске сервера.");
        }
        Ok(())
    }

    pub(super) fn sticker_agent_summaries(&self, user: &str) -> Vec<Value> {
        let mut summaries: Vec<_> = self.db["sticker_agent_threads"]
            .as_object()
            .into_iter()
            .flat_map(|threads| threads.values())
            .filter(|thread| thread["owner"] == user && thread["id"].is_string())
            .filter_map(|thread| {
                let pack = s(thread, "packId");
                let name = self.agent_pack_name(user, pack)?;
                Some(json!({
                    "packId":pack, "name":name, "id":thread["id"], "chatId":chat_id(thread),
                    "status":thread["status"], "seen":thread["seen"] == true,
                    "revision":thread["steps"].as_array().map_or(0, Vec::len)
                        + thread["draftRevision"].as_u64().unwrap_or_default() as usize
                }))
            })
            .collect();
        // Existing clients pick the first summary for the pack without a chat ID.
        summaries.sort_by_key(|summary| summary["chatId"] != DEFAULT_CHAT);
        summaries
    }

    pub(super) fn sticker_agent_chats_revision(&self, user: &str) -> String {
        let rows: Vec<_> = self.db["sticker_agent_threads"]
            .as_object()
            .into_iter()
            .flat_map(|threads| threads.iter())
            .filter(|(_, thread)| thread["owner"] == user)
            .map(|(key, thread)| format!("{key}:{}", chat_order(thread)))
            .collect();
        token_hash(&rows.join(","))
    }

    fn hydrate_sticker_agent_references(&self, turn: &mut Value) {
        let Some(fields) = turn.as_object_mut() else {
            return;
        };
        if let Some(assets) = fields.remove("referenceAssets") {
            let references: Vec<_> = assets
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter_map(|asset| std::fs::read_to_string(self.sticker_asset_path(asset)).ok())
                .collect();
            fields.insert("references".into(), json!(references));
        }
    }

    fn sticker_agent_state(&self, key: &str) -> Result<Value, String> {
        let mut state = self.db["sticker_agent_threads"][key].clone();
        let mut queue = arr(&state["draftQueue"]);
        if let (Some(owner), Some(pack)) = (state["owner"].as_str(), state["packId"].as_str()) {
            for other in self.sticker_chats(owner, pack).filter(|other| chat_id(other) != chat_id(&state)) {
                queue.extend(pending_sticker_turns(other).into_iter().map(|mut turn| {
                    turn["chatId"] = json!(chat_id(other));
                    turn
                }));
                if other["status"] == "running" {
                    queue.push(json!({"id":other["id"], "chatId":chat_id(other), "status":"running",
                        "drafts":other["drafts"], "generatingDraft":other["generatingDraft"]}));
                }
            }
        }
        queue.retain(|turn| matches!(s(turn, "status"), "review" | "running"));
        if !state["id"].is_string() && queue.is_empty() {
            return Ok(Value::Null);
        }
        if !state["id"].is_string() {
            state["id"] = json!("");
            state["prompt"] = json!("");
            state["history"] = json!([]);
            state["steps"] = json!([]);
            state["status"] = json!("answer");
        }
        state["chatId"] = json!(chat_id(&state));
        if let Some(progress) = pack_series_progress(&state) {
            state["seriesProgress"] = progress;
        }
        if let Some(fields) = state.as_object_mut() {
            fields.remove("owner");
            fields.remove("packId");
            fields.remove("seen");
            fields.remove("inheritedReferenceAssets");
            fields.remove("title");
            fields.remove("chatOrder");
            fields.remove("packSeries");
            fields.remove("completedTargets");
            if let Some(proposal) = fields.remove("proposal") {
                fields.insert("proposedPrompt".into(), proposal["prompt"].clone());
            }
        }
        self.hydrate_sticker_agent_references(&mut state);
        if let Some(history) = state["history"].as_array_mut() {
            for turn in history {
                if let Some(fields) = turn.as_object_mut() {
                    fields.remove("packSeries");
                    fields.remove("completedTargets");
                }
                self.hydrate_sticker_agent_references(turn);
            }
        }
        for turn in queue.iter_mut().chain(std::iter::once(&mut state)) {
            if let Some(items) = turn.get_mut("drafts").and_then(Value::as_array_mut) {
                for item in items.iter_mut().filter(|item| !item.is_null()) {
                    let image = self.sticker_image(item)?;
                    item.as_object_mut().unwrap().remove("asset");
                    item["image"] = json!(image);
                }
            }
        }
        state["draftQueue"] = json!(queue);
        Ok(state)
    }

    pub(super) fn sticker_agent_request(
        &mut self,
        request: &Value,
        user: &str,
    ) -> Result<Value, String> {
        let pack = s(request, "packId");
        let pack_name = self.agent_pack_name(user, pack)
            .map(str::to_owned)
            .ok_or("Личный набор не найден")?;
        let chat = requested_chat(request)?;
        let key = chat_key(user, pack, chat);
        if request["op"] == "sticker_agent_state" {
            let thread = &self.db["sticker_agent_threads"][&key];
            if thread["status"] == "running" && !self.sticker_agent.0.contains_key(&key) {
                let mut interrupted = thread.clone();
                interrupt_thread(&mut interrupted, "error", "Запрос к агенту прерван.");
                self.write_sticker_chat(&key, Some(interrupted))?;
                self.state_events.notify();
            }
            return self.sticker_agent_state(&key);
        }
        let thread = self.db["sticker_agent_threads"][&key].clone();
        if request["op"] == "sticker_agent_cancel" {
            if !thread["id"].is_string() || thread["id"] != request["draftId"] {
                return Err("Этот запрос уже сменился".into());
            }
            if thread["status"] == "running" {
                let mut stopped = thread;
                interrupt_thread(&mut stopped, "cancelled", "Запрос остановлен.");
                stopped["seen"] = json!(true);
                self.write_sticker_chat(&key, Some(stopped))?;
                self.sticker_agent.0.remove(&key);
            }
            return self.sticker_agent_state(&key);
        }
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
        let mut next = thread.clone();
        let current = if thread["id"].is_string() && thread["id"] == request["draftId"] {
            &mut next
        } else {
            next["draftQueue"].as_array_mut().into_iter().flatten()
                .find(|turn| turn["id"] == request["draftId"])
                .ok_or("Этот предпросмотр устарел")?
        };
        let discard = request["op"] == "sticker_agent_discard_one";
        let edit_only = request["op"] == "sticker_agent_edit_one";
        if discard || edit_only || request["op"] == "sticker_agent_confirm_one" {
            if let Some(index) = request["stickerIndex"].as_u64().and_then(|n| usize::try_from(n).ok()) {
                if current["drafts"].get(index).is_some_and(Value::is_null) {
                    return if discard { self.sticker_agent_state(&key) } else { Err("Черновик уже удалён".into()) };
                }
            }
        }
        if current["status"] == "saved" && !discard && !edit_only {
            return self.sticker_agent_state(&key);
        }
        let drafts = arr(&current["drafts"]);
        if current["status"] != "review" || drafts.is_empty() {
            return Err("Нет черновиков для подтверждения".into());
        }
        let selected = if discard || edit_only || request["op"] == "sticker_agent_confirm_one" {
            Some(
                request["stickerIndex"]
                    .as_u64()
                    .filter(|&index| index < drafts.len() as u64)
                    .ok_or("Черновик стикера не найден")? as usize,
            )
        } else {
            None
        };
        let mut saved_drafts = arr(&current["savedDrafts"]);
        if let Some(index) = selected.filter(|_| discard) {
            if saved_drafts.contains(&json!(index)) {
                return Err("Этот стикер уже сохранён".into());
            }
            // Keep indices stable for other clients and in-flight saves. Older clients hide resolved indices.
            current["drafts"][index] = Value::Null;
            saved_drafts.push(json!(index));
            current["savedDrafts"] = json!(saved_drafts);
            if saved_drafts.len() == drafts.len() {
                current["status"] = json!(if drafts.iter().enumerate().any(|(i, d)| i != index && !d.is_null()) {
                    "saved"
                } else {
                    "answer"
                });
            }
            next["draftRevision"] = json!(thread["draftRevision"].as_u64().unwrap_or_default().saturating_add(1));
            self.write_sticker_chat(&key, Some(next))?;
            self.state_events.notify();
            return self.sticker_agent_state(&key);
        }
        if selected.is_some_and(|index| saved_drafts.contains(&json!(index))) {
            return if edit_only { Err("Этот стикер уже сохранён".into()) } else { self.sticker_agent_state(&key) };
        }
        let edit = request.get("edit").filter(|value| !value.is_null());
        if let Some(edit) = edit {
            if selected.is_none() || !edit.is_object() || !edit["name"].is_string() || !edit["keywords"].is_array() {
                return Err("Некорректная правка черновика".into());
            }
            if let Some(image) = edit.get("image") {
                validate_sticker(image.as_str().ok_or("Некорректное изображение")?)?;
            }
        }
        if edit_only {
            let edit = edit.ok_or("Укажите изменения черновика")?;
            let index = selected.ok_or("Черновик стикера не найден")?;
            let name = s(edit, "name").trim();
            let keywords = super::parse_sticker_keywords(&edit["keywords"])?;
            if !(1..=40).contains(&name.chars().count()) || keywords.is_empty() {
                return Err("Введите название и ключевые слова".into());
            }
            let draft = &mut current["drafts"][index];
            draft["name"] = json!(name);
            draft["keywords"] = json!(keywords);
            if let Some(image) = edit["image"].as_str() {
                let asset = token_hash(image);
                self.write_sticker_asset(image, &asset)?;
                draft.as_object_mut().unwrap().remove("image");
                draft["asset"] = json!(asset);
            }
            next["draftRevision"] = json!(thread["draftRevision"].as_u64().unwrap_or_default().saturating_add(1));
            self.write_sticker_chat(&key, Some(next))?;
            self.state_events.notify();
            return self.sticker_agent_state(&key);
        }
        let previous = self.db["stickers"].clone();
        let mut results = Vec::new();
        for (index, draft) in drafts.iter().enumerate() {
            if draft.is_null() || selected.is_some_and(|selection| selection != index) {
                continue;
            }
            if saved_drafts.contains(&json!(index)) {
                results.push(json!({"name":draft["name"], "error":null}));
                continue;
            }
            let image = match edit.and_then(|value| value["image"].as_str()) {
                Some(image) => Ok(image.to_owned()),
                None => self.sticker_image(draft),
            };
            let result = image.and_then(|image| {
                let metadata = edit.unwrap_or(draft);
                let mut entry =
                    json!({"name":metadata["name"], "keywords":metadata["keywords"], "image":image});
                if let Some(target) = draft["targetId"].as_str() {
                    entry["op"] = json!("save_sticker_item");
                    entry["pack"] = json!(pack_name);
                    entry["sticker"] = json!(target);
                    self.edit_personal_sticker_pack(&entry, user, pack, false)
                } else {
                    let digest = token_hash(&image);
                    if pack_items(self, user, pack).iter().any(|item| {
                        s(item, "name") == s(metadata, "name").trim()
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
            if selected.is_some() {
                if let Err(error) = result {
                    self.db["stickers"] = previous;
                    return Err(error);
                }
                if let Some(metadata) = edit {
                    current["drafts"][index]["name"] = json!(s(metadata, "name").trim());
                    current["drafts"][index]["keywords"] = metadata["keywords"].clone();
                }
                saved_drafts.push(json!(index));
            } else {
                results.push(json!({"name":draft["name"], "error":result.err()}));
            }
        }
        if selected.is_some() {
            current["savedDrafts"] = json!(saved_drafts);
            if saved_drafts.len() == drafts.len() {
                current["status"] = json!("saved");
            }
        } else {
            current["status"] = json!("saved");
            let saved = results
                .iter()
                .filter(|item| item["error"].is_null())
                .count();
            current["reply"] = json!(format!("Сохранено стикеров: {saved} из {}.", results.len()));
            current.as_object_mut().unwrap().remove("drafts");
            current["results"] = json!(results);
        }
        let draft_pack = if !pack_items(self, user, pack).is_empty() {
            self.db["sticker_pack_drafts"].as_object_mut().and_then(|packs| packs.remove(pack))
        } else {
            None
        };
        next["draftRevision"] = json!(thread["draftRevision"].as_u64().unwrap_or_default().saturating_add(1));
        self.db["sticker_agent_threads"][&key] = next;
        if let Err(error) = self.save() {
            self.db["stickers"] = previous;
            self.db["sticker_agent_threads"][&key] = thread;
            if let Some(draft) = draft_pack {
                self.db["sticker_pack_drafts"][pack] = draft;
            }
            return Err(error);
        }
        self.state_events.notify();
        self.sticker_agent_state(&key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const IMAGE: &str = "data:image/png;base64,iVBORw0KGgo=";

    fn preview_fixture() -> image::DynamicImage {
        let mut pixels = image::RgbaImage::new(2, 2);
        pixels.put_pixel(0, 0, image::Rgba([255, 0, 0, 255]));
        image::DynamicImage::ImageRgba8(pixels)
    }

    #[test]
    fn saved_chats_are_pack_scoped_bounded_and_cancel_their_own_jobs() {
        const REFERENCE: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQ9y0HAAFyAORF3QdWAAAAAElFTkSuQmCC";
        let dir = std::env::temp_dir().join(format!("sombra-agent-chats-{}", super::super::id()));
        let path = dir.join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let account = backend
            .request(json!({"op":"register","email":"chats@example.test",
            "name":"Test","password":"strong-password"}))
            .unwrap();
        let token = s(&account, "token");
        let account = backend.authenticate(token).unwrap();
        let user = s(&account, "id");
        let bot = json!({"id":"worker","enabled":true,"token_hash":token_hash("worker-token")});
        backend.sticker_drafts.bot_id = Some("worker".into());
        backend.db["bots"].as_array_mut().unwrap().push(bot.clone());
        for pack in ["Рокси", "Другой"] {
            backend
                .import_sticker_pack(
                    &json!({"pack":pack,"stickers":[{"name":"Привет","image":IMAGE}]}),
                    user,
                )
                .unwrap();
        }
        let pack = backend.personal_pack_id(user, "Рокси").unwrap();
        let other_pack = backend.personal_pack_id(user, "Другой").unwrap();
        let chats = |action, chat| json!({"op":"sticker_agent_chats","token":token,"packId":pack,"action":action,"chatId":chat});
        let turn = |op, chat: Option<&str>, id: &str| {
            let mut request = json!({"op":op,"token":token,"packId":pack,"requestId":id,
                "draftId":id,"prompt":"Новая эмоция","references":[REFERENCE]});
            if let Some(chat) = chat {
                request["chatId"] = json!(chat);
            }
            request
        };
        let old = super::super::id();
        let state = backend
            .request(turn("sticker_agent_start", None, &old))
            .unwrap();
        assert_eq!(state["references"], json!([REFERENCE]));
        assert_eq!(
            backend.request(chats("list", "")).unwrap()["chats"][0]["id"],
            "default"
        );
        assert_eq!(
            backend.db["sticker_agent_threads"][thread_key(user, &pack)]["referenceAssets"],
            json!([token_hash(REFERENCE)])
        );
        let revision = backend.sticker_agent_chats_revision(user);
        let first = backend.request(chats("create", "")).unwrap()["chatId"]
            .as_str()
            .unwrap()
            .to_owned();
        assert_ne!(backend.sticker_agent_chats_revision(user), revision);
        let second = backend.request(chats("create", "")).unwrap()["chatId"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(backend.request(chats("create", "")).is_err());
        assert_eq!(
            backend.request(chats("list", "")).unwrap()["chats"],
            json!([
                {"id":second,"title":"Новый чат"}, {"id":first,"title":"Новый чат"},
                {"id":"default","title":"Новая эмоция"}
            ])
        );
        let claim = json!({"action":"claim"});
        let claimed = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert!(backend
            .request(turn("sticker_agent_cancel", Some(&first), &old))
            .is_err());
        assert!(backend
            .request(turn("sticker_agent_cancel", None, &super::super::id()))
            .is_err());
        let cancelled = backend
            .request(turn("sticker_agent_cancel", None, &old))
            .unwrap();
        assert_eq!(cancelled["status"], "cancelled");
        assert_eq!(
            backend
                .request(turn("sticker_agent_cancel", None, &old))
                .unwrap(),
            cancelled
        );
        assert!(backend.sticker_agent_worker(
            &json!({"action":"finish","job":claimed["job"],"lease":claimed["lease"],"text":"Поздний ответ","drafts":[]}),
            &bot
        ).is_err());
        let running = super::super::id();
        let mut followup = turn("sticker_agent_start", None, &running);
        followup["references"] = json!([]);
        let sticker = pack_items(&backend, user, &pack)[0]["id"].clone();
        followup["stickerIds"] = json!([sticker]);
        let state = backend.request(followup).unwrap();
        assert_eq!(state["references"], json!([]));
        let next_job = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(next_job["references"], json!([REFERENCE]));
        assert_eq!(next_job["inheritedReferences"], true);
        assert_eq!(next_job["stickerReferences"][0]["id"], sticker);
        assert_eq!(next_job["stickerReferences"][0]["name"], "Привет");
        assert_eq!(state["history"][0]["references"], json!([REFERENCE]));
        assert!(backend
            .request(turn("sticker_agent_start", Some(&first), &running))
            .is_err());
        let reference_path = backend.sticker_asset_path(&token_hash(REFERENCE));
        assert!(reference_path.is_file());
        backend.request(chats("clear", "default")).unwrap();
        assert!(!reference_path.exists());
        assert!(backend
            .request(turn("sticker_agent_state", None, ""))
            .unwrap()
            .is_null());
        assert!(backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].is_null());

        assert_eq!(
            backend
                .request(turn("sticker_agent_start", Some(&first), &running))
                .unwrap()["id"],
            running
        );
        let claimed = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        let mut foreign_scope = chats("delete", &first);
        foreign_scope["packId"] = json!(other_pack);
        assert!(backend.request(foreign_scope).is_err());
        backend.request(chats("delete", &first)).unwrap();
        assert!(backend
            .request(turn("sticker_agent_start", Some(&first), &running))
            .is_err());
        assert!(backend
            .sticker_agent_worker(
                &json!({"action":"authorize","job":claimed["job"],"lease":claimed["lease"]}),
                &bot
            )
            .is_err());
        let abandoned = super::super::id();
        backend
            .request(turn("sticker_agent_start", Some(&second), &abandoned))
            .unwrap();
        let key = chat_key(user, &pack, &second);
        let deadline = backend.sticker_agent.0[&key].created + JOB_TTL;
        backend.expire_state_events(deadline);
        assert_eq!(
            backend.sticker_agent_state(&key).unwrap()["status"],
            "error"
        );
        assert!(!backend.sticker_agent.0.contains_key(&key));
        let disk: Value = serde_json::from_slice(&std::fs::read(&backend.path).unwrap()).unwrap();
        assert_eq!(disk["sticker_agent_threads"][&key]["status"], "error");
        let interrupted = super::super::id();
        backend
            .request(turn("sticker_agent_start", Some(&second), &interrupted))
            .unwrap();
        backend.sticker_agent.0.remove(&key);
        let state = backend
            .request(turn("sticker_agent_state", Some(&second), ""))
            .unwrap();
        assert_eq!(state["status"], "error");
        assert!(state["reply"].is_string());
        backend.request(chats("clear", &second)).unwrap();

        let mut backend = Backend::open(path).unwrap();
        let rows = backend.request(chats("list", "")).unwrap()["chats"].clone();
        assert_eq!(arr(&rows).len(), 2);
        assert!(!arr(&rows).iter().any(|row| row["id"] == first));
        assert!(backend.sticker_agent_summaries(user).is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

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
    fn draft_pack_and_unsaved_emotions_survive_a_new_turn_clear_and_restart() {
        let dir = std::env::temp_dir().join(super::super::id());
        let path = dir.join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let account = backend.request(json!({"op":"register","email":"draft-pack@example.test",
            "name":"Owner","password":"strong-password"})).unwrap();
        let token = s(&account, "token");
        let owner = backend.authenticate(token).unwrap();
        let user = s(&owner, "id");
        let bot = json!({"id":"worker","enabled":true,"token_hash":token_hash("worker-token")});
        backend.sticker_drafts.bot_id = Some("worker".into());
        backend.db["bots"].as_array_mut().unwrap().push(bot.clone());
        let pack = super::super::id();
        let first = super::super::id();
        let start = |id: &str| json!({"op":"sticker_agent_start","token":token,"packId":pack,
            "packName":"Черновой набор","requestId":id,"prompt":"Нарисуй кота"});
        backend.request(start(&first)).unwrap();
        assert_eq!(backend.sticker_pack_drafts(user), vec![json!({"id":pack,"name":"Черновой набор"})]);
        assert_eq!(backend.sticker_pack_drafts("foreign"), Vec::<Value>::new());
        assert!(pack_items(&backend, user, &pack).is_empty());
        let claim = json!({"action":"claim"});
        let job = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        let page = backend.sticker_agent_worker(&json!({"action":"page","job":job["job"],"lease":job["lease"]}), &bot).unwrap();
        assert_eq!(page["name"], "Черновой набор");
        assert_eq!(page["total"], 0);
        let mut png = std::io::Cursor::new(Vec::new());
        preview_fixture().write_to(&mut png, image::ImageFormat::Png).unwrap();
        let image = format!("data:image/png;base64,{}", base64::Engine::encode(
            &base64::engine::general_purpose::STANDARD, png.into_inner()));
        backend.sticker_agent_worker(&json!({"action":"finish","job":job["job"],"lease":job["lease"],
            "drafts":[{"name":"Радость","keywords":["кот"],"image":image},
                {"name":"Сон","keywords":["отдых"],"image":image}]}), &bot).unwrap();
        let key = thread_key(user, &pack);
        let draft = &backend.db["sticker_agent_threads"][&key]["drafts"][0];
        let saved_preview = backend.sticker_image(draft).unwrap();
        let asset = draft["asset"].clone();
        backend.db["sticker_agent_threads"][&key]["referenceAssets"] = json!([asset]);
        let second = super::super::id();
        backend.request(start(&second)).unwrap();
        let job = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        let scoped = |action: &str| json!({"action":action,"job":job["job"],"lease":job["lease"]});
        let listed = backend.sticker_agent_worker(&scoped("list_previews"), &bot).unwrap();
        let preview_id = s(&listed["items"][1], "id");
        assert_eq!(listed["items"][1]["position"], 2);
        assert_eq!(listed["items"][1]["name"], "Сон");
        let mut read = scoped("read_preview");
        read["previewId"] = json!(preview_id);
        assert_eq!(backend.sticker_agent_worker(&read, &bot).unwrap()["image"], saved_preview);
        let mut forged = read.clone();
        forged["lease"] = json!("foreign");
        assert!(backend.sticker_agent_worker(&forged, &bot).is_err());
        forged = read.clone();
        forged["previewId"] = json!("foreign:0:invalid");
        assert!(backend.sticker_agent_worker(&forged, &bot).is_err());
        let mut revise = scoped("finish");
        revise["more"] = json!(true);
        revise["drafts"] = json!([{"previewId":preview_id,"name":"Дрёма","image":image}]);
        backend.sticker_agent_worker(&revise, &bot).unwrap();
        backend.sticker_agent_worker(&revise, &bot).unwrap();
        assert!(backend.sticker_agent_worker(&read, &bot).is_err());
        let mut finish = scoped("finish");
        finish["batch"] = json!(1);
        finish["drafts"] = json!([]);
        backend.sticker_agent_worker(&finish, &bot).unwrap();
        backend.request(json!({"op":"sticker_agent_chats","action":"clear","packId":pack,"token":token})).unwrap();
        drop(backend);

        let mut backend = Backend::open(path).unwrap();
        let state = backend.request(json!({"op":"sticker_agent_state","packId":pack,"token":token})).unwrap();
        assert_eq!(state["id"], "");
        assert_eq!(state["history"], json!([]));
        assert_eq!(state["draftQueue"][0]["id"], first);
        assert_eq!(state["draftQueue"][0]["drafts"][0]["name"], "Радость");
        assert_eq!(state["draftQueue"][0]["drafts"][0]["image"], saved_preview);
        assert_eq!(state["draftQueue"][0]["drafts"][1]["name"], "Дрёма");
        assert_eq!(state["draftQueue"][0]["drafts"][1]["keywords"], json!(["отдых"]));
        let confirm = json!({"op":"sticker_agent_confirm_one","packId":pack,"token":token,"draftId":first,"stickerIndex":0});
        backend.request(confirm.clone()).unwrap();
        backend.request(confirm).unwrap();
        assert!(backend.sticker_pack_drafts(user).is_empty());
        let stickers = pack_items(&backend, user, &pack);
        assert_eq!(stickers.len(), 1);
        assert_eq!(stickers[0]["name"], "Радость");
        assert_eq!(stickers[0]["keywords"], json!(["кот"]));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn pack_series_keeps_progress_between_leases_and_resumes_after_failure() {
        let dir = std::env::temp_dir().join(format!("sombra-agent-series-{}", super::super::id()));
        let mut backend = Backend::open(dir.join("db.json")).unwrap();
        let account = backend.request(json!({"op":"register","email":"series@example.test",
            "name":"Test","password":"strong-password"})).unwrap();
        let token = s(&account, "token");
        let owner = backend.authenticate(token).unwrap();
        let user = s(&owner, "id");
        let bot = json!({"id":"worker","enabled":true,"token_hash":token_hash("worker-token")});
        backend.sticker_drafts.bot_id = Some("worker".into());
        backend.db["bots"].as_array_mut().unwrap().push(bot.clone());
        let stickers = (0..24).map(|i| json!({"name":format!("Эмоция {i}"),"image":IMAGE})).collect::<Vec<_>>();
        backend.import_sticker_pack(&json!({"pack":"Рокси","stickers":stickers}), user).unwrap();
        let pack = backend.personal_pack_id(user, "Рокси").unwrap();
        let key = thread_key(user, &pack);
        let ids = pack_items(&backend, user, &pack).iter().map(|item| item["id"].clone()).collect::<Vec<_>>();
        let start = |prompt: &str| json!({"op":"sticker_agent_start","token":token,"requestId":super::super::id(),
            "packId":pack,"prompt":prompt,"references":vec![IMAGE;8],"stickerIds":ids[..2]});
        backend.request(start("Переделай все стикеры")).unwrap();
        let claim = json!({"action":"claim"});
        let scope = |job: &Value, action| json!({"action":action,"job":job["job"],"lease":job["lease"]});
        let first = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(arr(&first["references"]).len(), 8);
        assert_eq!(arr(&first["stickerReferences"]).len(), 2);
        let metadata = backend.sticker_agent_worker(&scope(&first, "list_pack"), &bot).unwrap();
        assert_eq!(arr(&metadata["stickers"]).len(), 24);
        assert!(metadata["stickers"][0].get("image").is_none());
        let series = backend.sticker_agent_worker(&scope(&first, "begin_pack_series"), &bot).unwrap();
        assert_eq!(series["targets"], json!(ids[..3]));
        assert_eq!(series["hasMore"], true);
        let mut png = std::io::Cursor::new(Vec::new());
        preview_fixture().write_to(&mut png, image::ImageFormat::Png).unwrap();
        use base64::{engine::general_purpose::STANDARD, Engine};
        let image = format!("data:image/png;base64,{}", STANDARD.encode(png.into_inner()));
        let publish = |job: &Value, batch, target: &Value| {
            let mut request = scope(job, "finish");
            request["batch"] = json!(batch);
            request["more"] = json!(true);
            request["drafts"] = json!([{"name":"Черновик","keywords":["эмоция"],"targetId":target,"image":image}]);
            request
        };
        backend.sticker_agent_worker(&publish(&first, 0, &ids[0]), &bot).unwrap();
        assert!(backend.sticker_agent_worker(&publish(&first, 1, &ids[0]), &bot).is_err());
        backend.sticker_agent_worker(&scope(&first, "yield_pack_series"), &bot).unwrap();
        assert!(backend.sticker_agent_worker(&scope(&first, "authorize"), &bot).is_err());
        let second = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(second["nextBatch"], 1);
        assert_eq!(second["activePackSeries"], true);
        let pending = backend.sticker_agent_worker(&scope(&second, "begin_pack_series"), &bot).unwrap();
        assert_eq!(pending["targets"], json!(ids[1..4]));
        for (index, id) in ids.iter().enumerate().take(21).skip(1) {
            backend.sticker_agent_worker(&publish(&second, index, id), &bot).unwrap();
        }
        let mut failure = scope(&second, "finish");
        failure["error"] = json!(true);
        backend.sticker_agent_worker(&failure, &bot).unwrap();
        assert_eq!(backend.sticker_agent_state(&key).unwrap()["seriesProgress"], json!({"completed":21,"total":24}));
        let mut followup = start("Продолжи");
        followup.as_object_mut().unwrap().remove("references");
        followup.as_object_mut().unwrap().remove("stickerIds");
        let removed = backend.db["stickers"].as_array_mut().unwrap().iter_mut()
            .find(|item| item["id"] == ids[22]).unwrap();
        removed["archived"] = json!(true);
        backend.request(followup).unwrap();
        let resumed = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(resumed["canResumePackSeries"], true);
        assert_eq!(arr(&resumed["references"]).len(), 8);
        let mut restart = scope(&resumed, "begin_pack_series");
        restart["resume"] = json!(true);
        let pending = backend.sticker_agent_worker(&restart, &bot).unwrap();
        assert_eq!(pending["targets"], json!([ids[21], ids[23]]));
        assert_eq!(pending["skipped"], 1);
        assert_eq!(pending["completed"], 21);
        std::fs::remove_dir_all(dir).unwrap();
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
        preview_fixture()
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        use base64::{engine::general_purpose::STANDARD, Engine};
        let image = format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        );
        let mut finish = scoped("finish");
        let mut begin = scoped("begin_preview");
        begin["name"] = json!("Злость");
        backend.sticker_agent_worker(&begin, &bot).unwrap();
        let key = thread_key(user, &pack);
        assert_eq!(backend.sticker_agent_state(&key).unwrap()["generatingDraft"]["name"], "Злость");
        finish["drafts"] = json!([{"name":"Злость","keywords":["злость"],"image":image}]);
        finish["drafts"][0]["targetId"] = page["stickers"][0]["id"].clone();
        finish["more"] = json!(true);
        backend.sticker_agent_worker(&finish, &bot).unwrap();
        backend.sticker_agent_worker(&finish, &bot).unwrap();
        let running = backend.sticker_agent_state(&key).unwrap();
        assert_eq!(running["status"], "running");
        assert_eq!(arr(&running["drafts"]).len(), 1);
        assert!(running["generatingDraft"].is_null());
        backend.sticker_agent_worker(&begin, &bot).unwrap();
        finish["drafts"][0]["name"] = json!("Вторая эмоция");
        finish["batch"] = json!(1);
        backend.sticker_agent_worker(&finish, &bot).unwrap();
        backend.sticker_agent_worker(&begin, &bot).unwrap();
        let mut failure = scoped("finish");
        failure["error"] = json!(true);
        backend.sticker_agent_worker(&failure, &bot).unwrap();
        assert_eq!(pack_items(&backend, user, &pack).len(), 1);
        assert!(backend.sticker_agent_worker(&finish, &bot).is_err());
        let state = backend
            .sticker_agent_state(&thread_key(user, &pack))
            .unwrap();
        assert_eq!(state["status"], "review");
        assert_eq!(arr(&state["drafts"]).len(), 2);
        assert!(state["generatingDraft"].is_null());
        assert_eq!(state["steps"][0]["status"], "done");
        assert!(state["drafts"][0]["image"]
            .as_str()
            .unwrap()
            .starts_with("data:image/webp"));
        let declined = super::super::id();
        let start = json!({"op":"sticker_agent_start","token":session,"requestId":declined,
                           "packId":pack,"prompt":"Продолжи","references":[image]});
        backend.request(start).unwrap();
        let job = backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].clone();
        assert_eq!(job["completedTargets"], json!([page["stickers"][0]["id"]]));
        let proposal =
            json!({"prompt":"Раздражённый кот","name":"Раздражение","keywords":["эмоция"]});
        backend.sticker_agent_worker(&json!({
            "action":"finish","job":job["job"],"lease":job["lease"],"text":"Отказ фильтра","drafts":[],
            "generationError":"safety","proposal":proposal
        }),&bot).unwrap();
        let state = backend
            .sticker_agent_state(&thread_key(user, &pack))
            .unwrap();
        assert_eq!(state["proposedPrompt"], proposal["prompt"]);
        assert!(state.get("proposal").is_none());
        let approved = super::super::id();
        let request = json!({"op":"sticker_agent_approve","token":session,"requestId":approved,
            "packId":pack,"approveDraftId":declined,"prompt":"Подмена"});
        let state = backend.request(request.clone()).unwrap();
        assert_eq!(state["prompt"], proposal["prompt"]);
        assert_eq!(backend.request(request.clone()).unwrap(), state);
        let mut expired = request;
        expired["requestId"] = json!(super::super::id());
        assert!(backend.request(expired).is_err());
        assert!(backend.sticker_agent_worker(&claim, &bot).unwrap()["draft"].is_null());
        let next = backend
            .sticker_agent_worker(&json!({"action":"claim","supportsApproval":true}), &bot)
            .unwrap()["draft"]
            .clone();
        assert_eq!(next["approvedDraft"], proposal);
        assert_eq!(next["references"], json!([image]));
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
                json!({"id":"new","packId":pack,"name":"Рокси","chatId":"default",
                    "status":"review","seen":false,"revision":0})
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
        backend.db["sticker_agent_threads"][&key]["drafts"]
            .as_array_mut()
            .unwrap()
            .push(json!({"name":"Радость","keywords":["радость"],"asset":asset}));
        let original_id = pack_items(&backend,user,&pack)[0]["id"].clone();
        backend.db["sticker_agent_threads"][&key]["drafts"].as_array_mut().unwrap()
            .push(json!({"name":"Удалить","targetId":original_id,"asset":asset}));
        let discard = json!({"op":"sticker_agent_discard_one","packId":pack,"draftId":"new","stickerIndex":2});
        assert!(backend.sticker_agent_request(&discard, "guest").is_err());
        let discarded = backend.sticker_agent_request(&discard, user).unwrap();
        assert!(discarded["drafts"][2].is_null());
        assert_eq!(backend.sticker_agent_request(&discard, user).unwrap(), discarded);
        let stale_save = json!({"op":"sticker_agent_confirm_one","packId":pack,"draftId":"new","stickerIndex":2});
        assert!(backend.sticker_agent_request(&stale_save,user).is_err());
        let draft_edit = json!({"op":"sticker_agent_edit_one","packId":pack,"draftId":"new",
            "stickerIndex":1,"edit":{"name":"Радость до сохранения","keywords":["черновик"]}});
        assert!(backend.sticker_agent_request(&draft_edit, "guest").is_err());
        let edited = backend.sticker_agent_request(&draft_edit, user).unwrap();
        assert_eq!(edited["drafts"][1]["name"], "Радость до сохранения");
        assert_eq!(edited["status"], "review");
        assert_eq!(pack_items(&backend, user, &pack).len(), 1);
        let save_one = |backend: &mut Backend| {
            backend.sticker_agent_request(
                &json!({"op":"sticker_agent_confirm_one","packId":pack,"draftId":"new","stickerIndex":1,"edit":{"name":"Радость","keywords":["поправлено"]}}),
                user,
            ).unwrap()
        };
        let partial = save_one(&mut backend);
        assert_eq!(partial["status"], "review");
        assert_eq!(partial["savedDrafts"], json!([2,1]));
        assert_eq!(save_one(&mut backend), partial);
        assert_eq!(pack_items(&backend, user, &pack).len(), 2);
        assert!(confirm(&mut backend, user, "old").is_err());
        let result = confirm(&mut backend, user, "new").unwrap();
        assert_eq!(
            result["results"],
            json!([{"name":"Злость","error":null},{"name":"Радость","error":null}])
        );
        assert_eq!(confirm(&mut backend, user, "new").unwrap(), result);
        let mut backend = Backend::open(path.clone()).unwrap();
        assert_eq!(confirm(&mut backend, user, "new").unwrap(), result);
        let rows = pack_items(&backend, user, &pack);
        assert_eq!(rows.len(), 3);
        assert_eq!(rows[1]["name"], "Радость");
        assert_eq!(rows[1]["keywords"], json!(["поправлено"]));
        assert_eq!(rows[2]["name"], "Злость");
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
        assert_eq!(rows.len(), 3);
        assert!(rows.iter().any(|item| item["name"] == "Новый привет"));
        assert!(rows.iter().any(|item| item["name"] == "Злость"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
