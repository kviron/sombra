use super::{arr, s, sticker_catalog::sticker_pack_id, token_hash, validate_sticker, Backend};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

mod provider;
pub(super) use provider::Provider;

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

type Store = Arc<Mutex<Backend>>;

pub(super) async fn start(store: Store, request: Value) -> Result<Value, String> {
    let session = s(&request, "token").to_owned();
    let (provider, key, job, pack, user, history, references) = {
        let mut backend = store.lock().map_err(|_| "STORAGE_UNAVAILABLE")?;
        let account = backend.authenticate(&session)?;
        let user = s(&account, "id");
        let provider = backend
            .sticker_agent
            .clone()
            .ok_or("Генератор стикеров недоступен")?;
        let pack = s(&request, "packId");
        if pack_items(&backend, user, pack).is_empty() {
            return Err("Личный набор не найден".into());
        }
        let key = thread_key(user, pack);
        let job = s(&request, "requestId");
        let prompt = s(&request, "prompt").trim();
        if uuid::Uuid::parse_str(job).is_err() || prompt.is_empty() || prompt.chars().count() > 2000
        {
            return Err("Некорректный запрос к агенту".into());
        }
        let thread = &backend.db["sticker_agent_threads"][&key];
        if thread["id"] == job || arr(&thread["history"]).iter().any(|turn| turn["id"] == job) {
            return backend.sticker_agent_state(&key);
        }
        if thread["status"] == "running" {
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
            history.push(
                json!({"id":thread["id"], "prompt":thread["prompt"], "reply":thread["reply"],
                "steps":thread["steps"]}),
            );
        }
        if history.len() >= MAX_TURNS {
            history.remove(0);
        }
        let mut context = history.iter().rev().take(6).cloned().collect::<Vec<_>>();
        context.reverse();
        context.push(json!({"prompt":prompt}));
        let previous = thread.clone();
        if backend.db["sticker_agent_threads"]
            .as_object()
            .into_iter()
            .flatten()
            .any(|(_, thread)| thread["owner"] == user && thread["status"] == "running")
        {
            return Err("Агент уже работает над запросом в другом наборе".into());
        }
        backend.db["sticker_agent_threads"][&key] = json!({
            "id":job, "prompt":prompt, "history":history, "status":"running", "steps":[],
            "owner":user, "packId":pack
        });
        if let Err(error) = backend.save() {
            backend.db["sticker_agent_threads"][&key] = previous;
            return Err(error);
        }
        backend.state_events.notify();
        (
            provider,
            key,
            job.to_owned(),
            pack.to_owned(),
            user.to_owned(),
            context,
            references,
        )
    };
    let initial = store
        .lock()
        .map_err(|_| "STORAGE_UNAVAILABLE")?
        .sticker_agent_state(&key)?;
    tokio::spawn(async move {
        let tools = Tools {
            store,
            key,
            job,
            pack,
            user,
            session,
        };
        let result = provider.run(&tools, history, references).await;
        let Ok(mut backend) = tools.store.lock() else {
            return;
        };
        let result = result.and_then(|(reply, drafts)| {
            tools.authorize(&backend)?;
            let mut previews = Vec::new();
            for mut draft in drafts {
                let image = s(&draft, "image");
                validate_sticker(image)?;
                let digest = token_hash(image);
                backend.write_sticker_asset(image, &digest)?;
                draft.as_object_mut().unwrap().remove("image");
                draft["asset"] = json!(digest);
                previews.push(draft);
            }
            Ok((reply, previews))
        });
        let thread = &mut backend.db["sticker_agent_threads"][&tools.key];
        match result {
            Ok((reply, previews)) => {
                thread["reply"] = json!(reply);
                thread["status"] = json!(if previews.is_empty() {
                    "answer"
                } else {
                    "review"
                });
                thread["drafts"] = json!(previews);
            }
            Err(error) => {
                thread["reply"] = json!(error);
                thread["status"] = json!("error");
            }
        }
        if backend.save().is_err() {
            let thread = &mut backend.db["sticker_agent_threads"][&tools.key];
            thread["status"] = json!("error");
            thread["reply"] = json!("Не удалось сохранить черновики");
            thread.as_object_mut().unwrap().remove("drafts");
        }
        backend.state_events.notify();
    });
    Ok(initial)
}

pub(super) struct Tools {
    store: Store,
    key: String,
    job: String,
    pack: String,
    user: String,
    session: String,
}

impl Tools {
    fn authorize(&self, backend: &Backend) -> Result<(), String> {
        let account = backend.authenticate(&self.session)?;
        let thread = &backend.db["sticker_agent_threads"][&self.key];
        if account["id"] != self.user
            || thread["id"] != self.job
            || thread["status"] != "running"
            || pack_items(backend, &self.user, &self.pack).is_empty()
        {
            return Err("Доступ к запросу или набору потерян".into());
        }
        Ok(())
    }

    fn authorize_request(&self) -> Result<(), String> {
        let backend = self.store.lock().map_err(|_| "STORAGE_UNAVAILABLE")?;
        self.authorize(&backend)
    }

    fn step(&self, name: &str, status: &str) -> Result<(), String> {
        let mut backend = self.store.lock().map_err(|_| "STORAGE_UNAVAILABLE")?;
        let thread = &mut backend.db["sticker_agent_threads"][&self.key];
        if thread["id"] != self.job || thread["status"] != "running" {
            return Err("Запрос завершён".into());
        }
        thread["steps"]
            .as_array_mut()
            .unwrap()
            .push(json!({"name":name,"status":status}));
        backend.state_events.notify();
        Ok(())
    }

    fn page(&self, offset: usize) -> Result<Value, String> {
        let backend = self.store.lock().map_err(|_| "STORAGE_UNAVAILABLE")?;
        Ok(pack_page(
            &self.pack,
            &pack_items(&backend, &self.user, &self.pack),
            offset,
        ))
    }

    fn reference(&self, reference: &str) -> Result<(Value, String), String> {
        let sticker = reference
            .strip_prefix("sombra:sticker:")
            .unwrap_or(reference);
        let backend = self.store.lock().map_err(|_| "STORAGE_UNAVAILABLE")?;
        let item = pack_items(&backend, &self.user, &self.pack)
            .into_iter()
            .find(|item| item["id"] == sticker)
            .ok_or("Стикер отсутствует в текущем наборе")?;
        Ok(((*item).clone(), backend.sticker_image(item)?))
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
        let tools = Tools {
            store: Arc::new(Mutex::new(backend)),
            key: key.clone(),
            job: "new".into(),
            pack: pack.clone(),
            user: user.into(),
            session: token.clone(),
        };
        let reference = format!("sombra:sticker:{sticker}");
        let images = provider::inspect_stickers(&tools, &[json!(reference)]).unwrap();
        assert_eq!(images[0]["type"], "input_text");
        assert_eq!(
            images[1],
            json!({"type":"input_image", "image_url":IMAGE, "detail":"low"})
        );
        assert!(provider::inspect_stickers(&tools, &[json!("sombra:sticker:outside")]).is_err());
        let mut backend = tools.store.lock().unwrap();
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
