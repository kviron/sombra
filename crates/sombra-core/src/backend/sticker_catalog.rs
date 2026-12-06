use super::{Backend, id as new_id, s, token_hash, validate_sticker};
use serde_json::{Value, json};

use base64::{engine::general_purpose::STANDARD, Engine};

const BUILTIN_PACK: &str = "sombra-reactions-v1";
const BUILTIN_MANIFEST: &str = include_str!("sombra-stickers/manifest.json");

macro_rules! bundled_images {
    ($($file:literal),+ $(,)?) => {
        &[$(($file, include_bytes!(concat!("sombra-stickers/", $file))),)+]
    };
}

const BUNDLED_IMAGES: &[(&str, &[u8])] = bundled_images![
    "stickers/01-hello.webp", "stickers/02-bye.webp", "stickers/03-thanks.webp",
    "stickers/04-like.webp", "stickers/05-agree.webp", "stickers/06-disagree.webp",
    "stickers/07-love.webp", "stickers/08-hug.webp", "stickers/09-laugh.webp",
    "stickers/10-mischief.webp", "stickers/11-wink.webp", "stickers/12-shy.webp",
    "stickers/13-wow.webp", "stickers/14-shock.webp", "stickers/15-confused.webp",
    "stickers/16-think.webp", "stickers/17-suspicious.webp", "stickers/18-bored.webp",
    "stickers/19-annoyed.webp", "stickers/20-angry.webp", "stickers/21-sad.webp",
    "stickers/22-cry.webp", "stickers/23-sorry.webp", "stickers/24-oops.webp",
    "stickers/25-facepalm.webp", "stickers/26-sleep.webp", "stickers/27-tired.webp",
    "stickers/28-celebrate.webp", "stickers/29-waiting.webp", "stickers/30-check.webp",
];

pub(super) fn is_builtin_sticker(sticker: &Value) -> bool {
    sticker["packId"] == BUILTIN_PACK
}

fn pack_id(owner: &str, pack: &str) -> String {
    token_hash(&format!("personal-sticker-pack:{owner}:{pack}"))
}
pub(super) fn sticker_pack_id(sticker: &Value) -> Option<String> {
    let pack = s(sticker, "pack");
    let owner = s(sticker, "owner");
    (!pack.is_empty() && !owner.is_empty() && s(sticker, "group").is_empty()).then(|| {
        sticker["packId"]
            .as_str()
            .map_or_else(|| pack_id(owner, pack), str::to_owned)
    })
}

impl Backend {
    /// Install private bundled assets for the configured bot on server startup.
    pub fn enable_builtin_stickers(&mut self, bot_id: &str) -> Result<(), String> {
        if bot_id.is_empty() || !super::arr(&self.db["bots"]).iter().any(|bot| bot["id"] == bot_id) {
            return Err("SOMBRA_STICKER_BOT_ID does not identify a bot".into());
        }
        // This is an initial seed, not a manifest sync. Existing rows (including
        // archived rows and replacement images) retain their owner's edits.
        if super::arr(&self.db["stickers"]).iter().any(|row| row["owner"] == bot_id && is_builtin_sticker(row)) {
            return Ok(());
        }
        let manifest: Value = serde_json::from_str(BUILTIN_MANIFEST).map_err(|e| e.to_string())?;
        let name = s(&manifest, "name");
        let items = manifest["stickers"].as_array().ok_or("Invalid bundled sticker manifest")?;
        if items.len() != BUNDLED_IMAGES.len() {
            return Err("Bundled sticker manifest does not match the assets".into());
        }
        let mut changed = false;
        for (entry, (file, bytes)) in items.iter().zip(BUNDLED_IMAGES) {
            if entry["file"] != *file || s(entry, "id").is_empty() {
                return Err("Bundled sticker manifest does not match the assets".into());
            }
            let sticker_id = format!("sombra-sticker-v1-{}", s(entry, "id"));
            let image = format!("data:image/webp;base64,{}", STANDARD.encode(bytes));
            let asset = token_hash(&image);
            self.write_sticker_asset(&image, &asset)?;
            let metadata = json!({
                "id":sticker_id, "owner":bot_id, "group":"", "pack":name, "packId":BUILTIN_PACK,
                "name":entry["name"], "keywords":entry["keywords"], "asset":asset
            });
            let stickers = self.db["stickers"].as_array_mut().unwrap();
            if let Some(row) = stickers.iter_mut().find(|row| row["id"] == sticker_id) {
                if !is_builtin_sticker(row) {
                    return Err("Bundled sticker id already in use".into());
                }
                if *row != metadata {
                    *row = metadata;
                    changed = true;
                }
            } else {
                stickers.push(metadata);
                changed = true;
            }
        }
        if changed {
            self.save()?;
        }
        Ok(())
    }

    pub(super) fn private_sticker_sendable(&self, sticker_id: &str, bot_id: &str) -> bool {
        self.db["stickers"].as_array().into_iter().flatten().any(|row| {
            row["id"] == sticker_id && row["owner"] == bot_id && row["archived"] != true && s(row, "group").is_empty()
        })
    }

    pub(super) fn personal_pack_id(&self, owner: &str, name: &str) -> Option<String> {
        self.db["stickers"]
            .as_array()?
            .iter()
            .find(|item| {
                item["owner"] == owner && item["pack"] == name && s(item, "group").is_empty()
            })
            .and_then(sticker_pack_id)
    }

    pub(super) fn sticker_pack_draft_id(&self, owner: &str, name: &str) -> Option<String> {
        self.db["sticker_pack_drafts"].as_object()?.iter()
            .find(|(_, draft)| draft["owner"] == owner && draft["name"] == name)
            .map(|(id, _)| id.clone())
    }

    pub(super) fn personal_import_pack_id(&self, owner: &str, name: &str) -> String {
        self.personal_pack_id(owner, name).or_else(|| self.sticker_pack_draft_id(owner, name)).unwrap_or_else(|| {
            let candidate = pack_id(owner, name);
            if self.db["stickers"]
                .as_array()
                .unwrap()
                .iter()
                .any(|item| s(item, "packId") == candidate)
            {
                new_id()
            } else {
                candidate
            }
        })
    }

    pub(super) fn sticker_pack_is_public(&self, sticker: &Value) -> bool {
        sticker["archived"] != true
            && sticker_pack_id(sticker)
                .is_some_and(|id| self.db["public_sticker_packs"][id]["owner"] == sticker["owner"])
    }

    pub(super) fn sticker_pack_installed(&self, sticker: &Value, uid: &str) -> bool {
        sticker_pack_id(sticker).is_some_and(|id| {
            self.db["installed_sticker_packs"][uid][id]
                .as_array()
                .is_some_and(|items| items.iter().any(|item| item == &sticker["id"]))
        })
    }

    fn sticker_pack_gifted(&self, uid: &str, pack_id: &str) -> bool {
        self.db["gifted_sticker_packs"][uid][pack_id] == true
    }

    fn add_sticker_installation(
        &mut self,
        uid: &str,
        pack_id: &str,
        ids: Vec<Value>,
    ) -> Result<(), String> {
        let count: usize = self.db["installed_sticker_packs"][uid]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(_, items)| items.as_array())
            .map(Vec::len)
            .sum();
        if count + ids.len() > 1000 {
            return Err("Можно добавить до 1000 стикеров".into());
        }
        self.db["installed_sticker_packs"][uid][pack_id] = json!(ids);
        Ok(())
    }

    fn remove_sticker_installation(&mut self, uid: &str, pack_id: &str) {
        for field in ["installed_sticker_packs", "gifted_sticker_packs"] {
            if let Some(packs) = self.db[field][uid].as_object_mut() {
                packs.remove(pack_id);
            }
        }
    }

    pub(super) fn decorate_sticker_catalog_dto(
        &self,
        original: &Value,
        uid: &str,
        dto: &mut Value,
    ) {
        let Some(id) = sticker_pack_id(original) else {
            return;
        };
        let installed = self.sticker_pack_installed(original, uid);
        if self.db["sticker_pack_covers"][&id] == original["id"] && original["archived"] != true {
            dto["packCover"] = json!(true);
        }
        dto["packGifted"] = json!(installed && self.sticker_pack_gifted(uid, &id));
        dto["packId"] = json!(id);
        dto["packInstalled"] = json!(installed);
        dto["packAdded"] =
            json!(self.db["installed_sticker_packs"][uid][s(dto, "packId")].is_array());
        dto["packPublic"] = json!(self.sticker_pack_is_public(original));
        if installed {
            dto["archived"] = json!(false);
        }
    }

    fn public_pack_items(&self, row: &Value) -> Vec<&Value> {
        self.db["stickers"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| {
                item["owner"] == row["owner"]
                    && item["pack"] == row["pack"]
                    && s(item, "group").is_empty()
                    && item["archived"] != true
            })
            .collect()
    }

    pub(super) fn prune_empty_public_sticker_packs(&mut self, uid: &str) {
        let empty: Vec<_> = self.db["public_sticker_packs"]
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, row)| row["owner"] == uid && self.public_pack_items(row).is_empty())
            .map(|(key, _)| key.clone())
            .collect();
        if let Some(packs) = self.db["public_sticker_packs"].as_object_mut() {
            for key in empty {
                packs.remove(&key);
            }
        }
    }

    pub(super) fn sticker_catalog_request(
        &mut self,
        v: &Value,
        uid: &str,
    ) -> Result<Value, String> {
        if !s(v, "group").is_empty() {
            return Err("Публичный каталог доступен только для личных наборов".into());
        }
        let id = s(v, "packId");
        match s(v, "op") {
            "list_public_sticker_packs" => {
                let offset = v["offset"]
                    .as_u64()
                    .and_then(|n| usize::try_from(n).ok())
                    .unwrap_or(0);
                let mut packs = self.db["public_sticker_packs"].as_object().into_iter().flatten()
                    .filter(|(key, _)| id.is_empty() || id == *key)
                    .filter_map(|(key, row)| {
                        let items = self.public_pack_items(row);
                        if items.is_empty() { return None; }
                        let count = items.len();
                        let cover = items.iter().find(|item| item["id"] == self.db["sticker_pack_covers"][key])
                            .map(|item| json!({"id":item["id"], "name":item["name"], "pack":item["pack"], "owner":item["owner"]}));
                        let stickers: Vec<_> = items.into_iter().take(if id.is_empty() { 4 } else { 200 }).map(|item| {
                            json!({"id":item["id"],"name":item["name"],"owner":item["owner"],"pack":item["pack"],"keywords":item["keywords"].as_array().cloned().unwrap_or_default()})
                        }).collect();
                        Some(json!({"id":key,"name":row["pack"],"owner":row["owner"],"count":count,"cover":cover,
                            "installed":self.db["installed_sticker_packs"][uid][key].is_array(),
                            "gifted":self.sticker_pack_gifted(uid, key), "stickers":stickers}))
                    }).skip(if id.is_empty() { offset } else { 0 }).take(25).collect::<Vec<_>>();
                let next = (packs.len() == 25).then(|| offset + 24);
                packs.truncate(24);
                return Ok(json!({"packs":packs,"nextOffset":next}));
            }
            "set_sticker_pack_cover" => {
                let sticker = s(v, "sticker");
                let allowed = self.db["stickers"].as_array().into_iter().flatten().any(|row|
                    row["id"] == sticker && row["owner"] == uid && row["archived"] != true
                    && sticker_pack_id(row).as_deref() == Some(id));
                if !allowed {
                    return Err("Стикер не найден в вашем наборе".into());
                }
                let previous = self.db["sticker_pack_covers"].clone();
                self.db["sticker_pack_covers"][id] = json!(sticker);
                if let Err(error) = self.save() {
                    self.db["sticker_pack_covers"] = previous;
                    return Err(error);
                }
                self.state_events.notify();
                return Ok(json!({"ok":true}));
            }
            "set_sticker_pack_public" => {
                let pack = s(v, "pack");
                let public = v["public"].as_bool().ok_or("Укажите видимость набора")?;
                let key = self
                    .personal_pack_id(uid, pack)
                    .ok_or("Личный набор не найден")?;
                if !id.is_empty() && id != key {
                    return Err("Личный набор не найден".into());
                }
                let row = json!({"owner":uid,"pack":pack});
                if public {
                    if self.public_pack_items(&row).is_empty() {
                        return Err("Личный набор не найден".into());
                    }
                    self.db["public_sticker_packs"][&key] = row;
                } else if let Some(packs) = self.db["public_sticker_packs"].as_object_mut() {
                    packs.remove(&key);
                }
            }
            "install_public_sticker_pack" => {
                if self.db["installed_sticker_packs"][uid][id].is_array() {
                    return Ok(json!({"ok":true}));
                }
                let row = &self.db["public_sticker_packs"][id];
                if !row.is_object() || row["owner"] == uid {
                    return Err("Публичный набор недоступен".into());
                }
                let ids: Vec<_> = self
                    .public_pack_items(row)
                    .into_iter()
                    .map(|item| item["id"].clone())
                    .collect();
                if ids.is_empty() {
                    return Err("Публичный набор недоступен".into());
                }
                self.add_sticker_installation(uid, id, ids)?;
            }
            "remove_installed_sticker_pack" => {
                self.remove_sticker_installation(uid, id);
            }
            "share_sticker_pack" => self.share_sticker_pack(v, uid, id)?,
            "transfer_sticker_items" => return self.transfer_sticker_items(v, uid),
            "rename_sticker_pack" | "save_sticker_item" | "remove_sticker_items" => {
                return self.edit_personal_sticker_pack(v, uid, id, true);
            }
            _ => return Err("UNKNOWN_OPERATION".into()),
        }
        self.save()?;
        Ok(json!({"ok":true}))
    }

    fn share_sticker_pack(&mut self, v: &Value, owner: &str, pack_id: &str) -> Result<(), String> {
        let recipient = s(v, "recipient");
        let giving = match s(v, "mode") {
            "gift" => false,
            "give" => true,
            _ => return Err("Неизвестное действие с набором".into()),
        };
        let is_friend = self.db["friends"].as_array().unwrap().iter().any(|row| {
            row["accepted"] == true
                && ((row["from"] == owner && row["to"] == recipient)
                    || (row["to"] == owner && row["from"] == recipient))
        });
        if recipient == owner || !is_friend || !self.db["users"].as_array().unwrap().iter().any(|user| {
            user["id"] == recipient && user["active"] != false && user["bot"] != true
        }) {
            return Err("Выберите друга".into());
        }
        let own_pack = |row: &Value| {
            row["owner"] == owner && sticker_pack_id(row).as_deref() == Some(pack_id)
        };
        let stickers = self.db["stickers"].as_array().unwrap();
        let pack: Vec<_> = stickers.iter().filter(|row| own_pack(row)).collect();
        let mut active = pack.iter().filter(|row| row["archived"] != true).peekable();
        let name = active.peek().map(|row| s(row, "pack")).ok_or("Личный набор не найден")?;
        if !giving {
            if !self.db["installed_sticker_packs"][recipient][pack_id].is_array() {
                let ids = active.map(|row| row["id"].clone()).collect();
                self.add_sticker_installation(recipient, pack_id, ids)?;
            }
            self.db["gifted_sticker_packs"][recipient][pack_id] = json!(true);
            return Ok(());
        }
        if self.personal_pack_id(recipient, name).is_some() {
            return Err("У друга уже есть набор с таким названием".into());
        }
        let recipient_count = stickers.iter().filter(|row| row["owner"] == recipient && s(row, "group").is_empty()).count();
        if recipient_count + pack.len() > 1000 {
            return Err("В библиотеке друга будет больше 1000 стикеров".into());
        }

        for row in self.db["stickers"].as_array_mut().unwrap().iter_mut().filter(|row| own_pack(row)) {
            row["packId"] = json!(pack_id);
            row["owner"] = json!(recipient);
        }
        if let Some(packs) = self.db["public_sticker_packs"].as_object_mut() {
            packs.remove(pack_id);
        }
        self.remove_sticker_installation(owner, pack_id);
        self.remove_sticker_installation(recipient, pack_id);
        Ok(())
    }

    fn transfer_sticker_items(&mut self, v: &Value, uid: &str) -> Result<Value, String> {
        use std::collections::HashSet;

        let moving = match s(v, "mode") {
            "copy" => false,
            "move" => true,
            _ => return Err("Неизвестное действие со стикерами".into()),
        };
        let source_id = s(v, "sourcePackId");
        let target_id = s(v, "targetPackId");
        if source_id.is_empty() || target_id.is_empty() || source_id == target_id {
            return Err("Выберите другой набор".into());
        }
        let raw = v["stickers"]
            .as_array()
            .filter(|ids| !ids.is_empty() && ids.len() <= 200)
            .ok_or("Выберите от 1 до 200 стикеров")?;
        let requested: HashSet<_> = raw
            .iter()
            .map(Value::as_str)
            .collect::<Option<_>>()
            .ok_or("Некорректный стикер")?;
        if requested.len() != raw.len() || requested.contains("") {
            return Err("Некорректный список стикеров".into());
        }

        let items = self.db["stickers"].as_array().unwrap();
        let own_personal = |item: &Value| item["owner"] == uid && s(item, "group").is_empty();
        let in_target = |item: &Value| {
            own_personal(item) && sticker_pack_id(item).as_deref() == Some(target_id)
        };
        let target: Vec<_> = items.iter().filter(|row| in_target(row)).collect();
        let target_name = target
            .iter()
            .find(|item| item["archived"] != true)
            .map(|item| s(item, "pack"))
            .ok_or("Целевой набор не найден")?;
        let selected: Vec<_> = items
            .iter()
            .enumerate()
            .filter(|(_, item)| requested.contains(s(item, "id")))
            .collect();
        let is_accessible = |item: &Value| {
            if sticker_pack_id(item).as_deref() != Some(source_id) {
                return false;
            }
            let active = item["archived"] != true;
            let own = active && own_personal(item);
            if moving {
                own
            } else {
                own || (!self.sticker_pack_gifted(uid, source_id)
                    && (self.sticker_pack_is_public(item) || self.sticker_pack_installed(item, uid)))
            }
        };
        if selected.len() != requested.len() || selected.iter().any(|(_, row)| !is_accessible(row)) {
            return Err("Один из выбранных стикеров недоступен".into());
        }

        let installed: HashSet<_> = self.db["installed_sticker_packs"]
            .as_object()
            .into_iter()
            .flat_map(|accounts| accounts.values())
            .filter_map(|packs| packs[source_id].as_array())
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let equivalent = |a: &Value, b: &Value| {
            a["name"] == b["name"]
                && a["keywords"] == b["keywords"]
                && a["asset"] == b["asset"]
                && a["image"] == b["image"]
        };
        let mut copies = Vec::new();
        let mut changes = Vec::new();
        let mut moved = Vec::new();
        for (index, item) in selected {
            let duplicate = target
                .iter()
                .copied()
                .filter(|row| row["archived"] != true)
                .chain(copies.iter())
                .chain(moved.iter().map(|(_, row)| row))
                .any(|row| equivalent(item, row));
            if duplicate && !moving {
                continue;
            }
            if moving && !duplicate && !installed.contains(s(item, "id")) {
                let mut row = item.clone();
                row["pack"] = json!(target_name);
                row["packId"] = json!(target_id);
                moved.push((index, row));
                continue;
            }
            if moving {
                changes.push(index);
            }
            if !duplicate {
                let mut row = json!({
                    "id": new_id(), "owner": uid, "group": "", "pack": target_name,
                    "packId": target_id, "name": item["name"], "keywords": item["keywords"]
                });
                for key in ["asset", "image"] {
                    if let Some(value) = item.get(key) {
                        row[key] = value.clone();
                    }
                }
                copies.push(row);
            }
        }

        if target.len() + moved.len() + copies.len() > 200
            || items.iter().filter(|row| own_personal(row)).count() + copies.len() > 1000
        {
            return Err("В наборе может быть до 200 стикеров, в библиотеке — до 1000".into());
        }
        let count = if moving { changes.len() + moved.len() } else { copies.len() };
        if count == 0 {
            return Ok(json!({"count":0}));
        }
        let items = self.db["stickers"].as_array_mut().unwrap();
        for index in changes {
            items[index]["archived"] = json!(true);
        }
        for (index, row) in moved {
            items[index] = row;
        }
        items.extend(copies);
        if moving {
            self.prune_empty_public_sticker_packs(uid);
        }
        self.save()?;
        Ok(json!({"count":count}))
    }

    pub(super) fn edit_personal_sticker_pack(
        &mut self,
        v: &Value,
        uid: &str,
        id: &str,
        persist: bool,
    ) -> Result<Value, String> {
        let pack = s(v, "pack");
        if self.personal_pack_id(uid, pack).as_deref() != Some(id) {
            return Err("Личный набор не найден".into());
        }
        let owned = |item: &Value| {
            item["owner"] == uid && item["pack"] == pack && s(item, "group").is_empty()
        };
        let items = self.db["stickers"].as_array().unwrap();
        let active = items
            .iter()
            .filter(|item| owned(item) && item["archived"] != true)
            .count();
        if active == 0 {
            return Err("Личный набор не найден".into());
        }
        match s(v, "op") {
            "rename_sticker_pack" => {
                let name = s(v, "name").trim();
                if name.is_empty() || name.chars().count() > 60 {
                    return Err("Название набора: 1–60 символов".into());
                }
                if pack == name {
                    return Ok(json!({"ok":true}));
                }
                // Reserve names with archived entries too, so installed snapshots stay separate.
                if self.personal_pack_id(uid, name).is_some() {
                    return Err("Набор с таким названием уже существует".into());
                }
                for item in self.db["stickers"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .filter(|item| owned(item))
                {
                    item["pack"] = json!(name);
                    item["packId"] = json!(id);
                }
                if self.db["public_sticker_packs"][id]["owner"] == uid {
                    self.db["public_sticker_packs"][id]["pack"] = json!(name);
                }
            }
            "remove_sticker_items" => {
                let ids = v["stickers"]
                    .as_array()
                    .filter(|ids| !ids.is_empty() && ids.len() < active)
                    .ok_or("Чтобы удалить все эмоции, удалите набор")?;
                let selected: std::collections::HashSet<_> = ids
                    .iter()
                    .map(|value| value.as_str().ok_or("Некорректный стикер"))
                    .collect::<Result<_, _>>()?;
                let selected_item = |item: &Value| {
                    owned(item) && item["archived"] != true && selected.contains(s(item, "id"))
                };
                if items.iter().filter(|item| selected_item(item)).count() != ids.len() {
                    return Err("В наборе нет одного из выбранных стикеров".into());
                }
                for item in self.db["stickers"]
                    .as_array_mut()
                    .unwrap()
                    .iter_mut()
                    .filter(|item| selected_item(item))
                {
                    item["archived"] = json!(true);
                }
            }
            "save_sticker_item" => {
                let name = s(v, "name").trim();
                if name.is_empty() || name.chars().count() > 40 {
                    return Err("Название стикера: 1–40 символов".into());
                }
                let keywords = super::parse_sticker_keywords(&v["keywords"])?;
                if keywords.is_empty() {
                    return Err("Добавьте хотя бы одно ключевое слово".into());
                }
                if v.get("sticker").is_none() {
                    return self.store_sticker_pack(&json!({"pack":pack,"stickers":[{"name":name,"keywords":keywords,"image":v["image"]}]}), uid, persist);
                }
                let index = items
                    .iter()
                    .position(|item| {
                        owned(item) && item["archived"] != true && item["id"] == v["sticker"]
                    })
                    .ok_or("Стикер не найден")?;
                let mut sticker = items[index].clone();
                let mut archive = None;
                if let Some(image) = v.get("image") {
                    let image = image.as_str().ok_or("Некорректное изображение")?;
                    validate_sticker(image)?;
                    let digest = token_hash(image);
                    if sticker["asset"] != digest && sticker["image"] != image {
                        let previous_id = &sticker["id"];
                        let in_history = self.db["messages"]
                            .as_array()
                            .unwrap()
                            .iter()
                            .any(|message| &message["sticker"] == previous_id);
                        let installed = self.db["installed_sticker_packs"]
                            .as_object()
                            .into_iter()
                            .flatten()
                            .any(|(_, packs)| {
                                packs[id]
                                    .as_array()
                                    .is_some_and(|ids| ids.contains(previous_id))
                            });
                        if in_history || installed {
                            let mut previous = sticker.clone();
                            previous["archived"] = json!(true);
                            archive = Some(previous);
                        }
                        self.write_sticker_asset(image, &digest)?;
                        sticker["id"] = json!(new_id());
                        sticker["asset"] = json!(digest);
                        sticker.as_object_mut().unwrap().remove("image");
                    }
                }
                sticker["name"] = json!(name);
                sticker["keywords"] = json!(keywords);
                let items = self.db["stickers"].as_array_mut().unwrap();
                items[index] = sticker;
                items.extend(archive);
            }
            _ => unreachable!(),
        }
        if persist {
            self.save()?;
        }
        Ok(json!({"ok":true}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::id;


    #[test]
    fn bundled_stickers_are_private_and_keep_stable_ids() {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let owner = backend.db["users"][0].clone();
        let owner_id = s(&owner, "id");
        let group = backend.db["groups"][0]["id"].clone();
        let bot = backend.bot_management(
            &json!({"op":"create_bot","group":group,"name":"Sombra","username":"sombra"}),
            owner_id,
        ).unwrap();
        let bot_id = s(&bot["bot"], "id");
        backend.enable_builtin_stickers(bot_id).unwrap();
        backend.enable_builtin_stickers(bot_id).unwrap();
        let items = backend.db["stickers"].as_array().unwrap().clone();
        assert_eq!(items.len(), 30);
        let hello = &items[0];
        assert_eq!(hello["id"], "sombra-sticker-v1-hello");
        assert_eq!(hello["owner"], bot_id);
        assert!(hello["keywords"].as_array().unwrap().contains(&json!("приветик")));
        let token = backend.token(&owner, "builtin-sticker-test", false).unwrap();
        for op in ["state", "list_public_sticker_packs"] {
            let result = backend.request(json!({"op":op,"token":token,"sticker_assets":true})).unwrap();
            let key = if op == "state" { "stickers" } else { "packs" };
            assert!(result[key].as_array().unwrap().is_empty());
        }
        assert!(backend.request(json!({
            "op":"sticker_image","token":token,"sticker":hello["id"]
        })).is_ok());
        drop(backend);
        let mut reopened = Backend::open(path.clone()).unwrap();
        reopened.enable_builtin_stickers(bot_id).unwrap();
        assert_eq!(reopened.db["stickers"], json!(items));
        drop(reopened);
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }


    #[test]
    fn gifting_and_giving_a_pack_enforce_friendship_and_ownership() {
        let dir = std::env::temp_dir().join(id());
        let mut backend = Backend::open(dir.join("db.json")).unwrap();
        let owner = backend.db["users"][0].clone();
        let guest = backend.new_user("Guest", "gift@example.test", "password123");
        backend.db["users"].as_array_mut().unwrap().push(guest.clone());
        let owner_id = s(&owner, "id");
        let guest_id = s(&guest, "id");
        let owner_token = backend.token(&owner, "gift-owner", false).unwrap();
        let guest_token = backend.token(&guest, "gift-guest", false).unwrap();
        let image = "data:image/png;base64,iVBORw0KGgo=";
        for (token, title) in [(&owner_token, "Gift pack"), (&guest_token, "Guest pack")] {
            backend.request(json!({
                "op":"import_sticker_pack","token":token,"pack":title,
                "stickers":[{"name":"Happy","image":image,"keywords":["happy"]}]
            })).unwrap();
        }
        let pack = backend.personal_pack_id(owner_id, "Gift pack").unwrap();
        let guest_pack = backend.personal_pack_id(guest_id, "Guest pack").unwrap();
        let sticker = backend.db["stickers"][0]["id"].clone();
        let share = |mode| json!({"op":"share_sticker_pack","token":owner_token,
            "packId":pack,"recipient":guest_id,"mode":mode});
        assert!(backend.request(share("gift")).is_err());
        assert!(backend.request(share("give")).is_err());
        backend.db["friends"].as_array_mut().unwrap().push(json!({
            "id":"gift-friendship","from":guest_id,"to":owner_id,"accepted":true
        }));
        backend.request(share("gift")).unwrap();
        backend.request(share("gift")).unwrap();
        let state = |backend: &mut Backend, token: &str| {
            backend.request(json!({"op":"state","token":token,"sticker_assets":true})).unwrap()
        };
        let gifted = state(&mut backend, &guest_token);
        assert!(gifted["stickers"].as_array().unwrap().iter().any(|item|
            item["id"] == sticker && item["packGifted"] == true && item["owner"] == owner_id));
        assert!(backend.request(json!({"op":"transfer_sticker_items","token":guest_token,
            "sourcePackId":pack,"targetPackId":guest_pack,"mode":"copy","stickers":[sticker]})).is_err());
        assert!(backend.request(json!({"op":"rename_sticker_pack","token":guest_token,
            "packId":pack,"pack":"Gift pack","name":"Wrong"})).is_err());
        backend.request(json!({"op":"set_sticker_pack_public","token":owner_token,
            "packId":pack,"pack":"Gift pack","public":true})).unwrap();
        assert!(backend.request(json!({"op":"transfer_sticker_items","token":guest_token,
            "sourcePackId":pack,"targetPackId":guest_pack,"mode":"copy","stickers":[sticker]})).is_err());
        backend.request(share("give")).unwrap();
        assert!(backend.db["public_sticker_packs"][&pack].is_null());
        assert!(state(&mut backend, &owner_token)["stickers"].as_array().unwrap().is_empty());
        let now_owned = state(&mut backend, &guest_token);
        assert!(now_owned["stickers"].as_array().unwrap().iter().any(|item|
            item["id"] == sticker && item["packInstalled"] == false && item["owner"] == guest_id));
        assert!(backend.request(share("give")).is_err());
        backend.request(json!({"op":"rename_sticker_pack","token":guest_token,
            "packId":pack,"pack":"Gift pack","name":"My pack"})).unwrap();
        assert_eq!(
            backend.request(json!({"op":"sticker_image","token":guest_token,"sticker":sticker})).unwrap()["image"],
            image
        );
        drop(backend);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn transfer_selected_stickers_respects_access_and_installed_snapshots() {
        let dir = std::env::temp_dir().join(id());
        let mut backend = Backend::open(dir.join("db.json")).unwrap();
        let owner = backend.db["users"][0].clone();
        let guest = backend.new_user("Guest", "transfer@example.test", "password123");
        backend.db["users"].as_array_mut().unwrap().push(guest.clone());
        let owner_token = backend.token(&owner, "owner-test", false).unwrap();
        let guest_token = backend.token(&guest, "guest-test", false).unwrap();
        let image = "data:image/png;base64,iVBORw0KGgo=";
        for (token, title, names) in [
            (&owner_token, "Source", vec!["First", "Second"]),
            (&owner_token, "Owner target", vec!["Existing"]),
            (&guest_token, "Guest target", vec!["Guest existing"]),
        ] {
            let stickers: Vec<_> = names.iter().map(|name| json!({"name":name,"image":image,"keywords":["happy"]})).collect();
            backend.request(json!({"op":"import_sticker_pack","token":token,"pack":title,"stickers":stickers})).unwrap();
        }
        let first = backend.db["stickers"][0]["id"].clone();
        let second = backend.db["stickers"][1]["id"].clone();
        let source = backend.personal_pack_id(s(&owner,"id"),"Source").unwrap();
        let owner_target = backend.personal_pack_id(s(&owner,"id"),"Owner target").unwrap();
        let guest_target = backend.personal_pack_id(s(&guest,"id"),"Guest target").unwrap();
        let transfer = |token: &str, target: &str, mode: &str, stickers: Value| {
            json!({"op":"transfer_sticker_items","token":token,"sourcePackId":source,"targetPackId":target,"mode":mode,"stickers":stickers})
        };
        assert!(backend.request(transfer(&guest_token,&guest_target,"copy",json!([first]))).is_err());
        assert!(backend.request(transfer(&owner_token,&guest_target,"copy",json!([first]))).is_err());
        assert!(backend.request(transfer(&owner_token,&owner_target,"move",json!([first,"missing"]))).is_err());
        assert_eq!(backend.db["stickers"][0]["pack"], "Source");
        backend.request(json!({"op":"set_sticker_pack_public","token":owner_token,"pack":"Source","packId":source,"public":true})).unwrap();
        assert!(backend.request(transfer(&guest_token,&guest_target,"move",json!([first]))).is_err());
        let copied = transfer(&guest_token,&guest_target,"copy",json!([first]));
        assert_eq!(backend.request(copied.clone()).unwrap()["count"], 1);
        assert_eq!(backend.request(copied).unwrap()["count"], 0);
        let copy = &backend.db["stickers"][4];
        assert_ne!(copy["id"], first);
        assert_eq!(copy["owner"], guest["id"]);
        assert_eq!(copy["name"], "First");
        assert_eq!(copy["keywords"], json!(["happy"]));
        assert_eq!(copy["asset"], backend.db["stickers"][0]["asset"]);
        backend.request(json!({"op":"install_public_sticker_pack","token":guest_token,"packId":source})).unwrap();
        backend.request(transfer(&owner_token,&owner_target,"move",json!([first,second]))).unwrap();
        assert_eq!(backend.db["stickers"][0]["archived"], true);
        assert_eq!(backend.db["stickers"][1]["archived"], true);
        assert!(backend.db["public_sticker_packs"][&source].is_null());
        backend.request(transfer(&guest_token,&guest_target,"copy",json!([second]))).unwrap();
        let guest_state = backend.request(json!({"op":"state","token":guest_token,"sticker_assets":true})).unwrap();
        assert!(guest_state["stickers"].as_array().unwrap().iter().any(|sticker| sticker["id"] == first && sticker["packInstalled"] == true && sticker["packId"] == source));
        assert_eq!(backend.request(json!({"op":"sticker_image","token":guest_token,"sticker":second})).unwrap()["image"], image);
        assert_eq!(backend.db["stickers"].as_array().unwrap().iter().filter(|sticker| sticker["packId"] == owner_target && sticker["archived"] != true).count(), 3);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn manage_personal_pack_without_breaking_catalog_snapshots() {
        let dir = std::env::temp_dir().join(id());
        let path = dir.join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let owner = backend.db["users"][0].clone();
        let guest = backend.new_user("Guest", "guest@example.test", "password123");
        backend.db["users"]
            .as_array_mut()
            .unwrap()
            .push(guest.clone());
        let owner_token = backend.token(&owner, "owner-test", false).unwrap();
        let guest_token = backend.token(&guest, "guest-test", false).unwrap();
        let image = "data:image/png;base64,iVBORw0KGgo=";
        let replacement = "data:image/png;base64,iVBORw0KGgoA";
        backend.request(json!({"op":"import_sticker_pack","token":owner_token,"pack":"Original","stickers":[
            {"name":"First","image":image},{"name":"Second","image":image},{"name":"Third","image":image}
        ]})).unwrap();
        let state = backend
            .request(json!({"op":"state","token":owner_token,"sticker_assets":true}))
            .unwrap();
        let items = state["stickers"].as_array().unwrap();
        let pack_id = &items[0]["packId"];
        let first = &items[0]["id"];
        let second = &items[1]["id"];
        let third = &items[2]["id"];
        let cover = |token: &str, sticker: &Value| json!({"op":"set_sticker_pack_cover","token":token,"packId":pack_id,"sticker":sticker});
        assert!(backend.request(cover(&guest_token, third)).is_err());
        assert!(backend.request(cover(&owner_token, &json!("missing"))).is_err());
        backend.request(cover(&owner_token, third)).unwrap();
        let snapshot = backend.request(json!({"op":"state","token":owner_token,"sticker_assets":true})).unwrap();
        assert_eq!(snapshot["stickers"][2]["packCover"], true);
        backend.request(json!({"op":"set_sticker_pack_public","token":owner_token,"pack":"Original","packId":pack_id,"public":true})).unwrap();
        backend
            .request(
                json!({"op":"install_public_sticker_pack","token":guest_token,"packId":pack_id}),
            )
            .unwrap();
        let listing = backend.request(json!({"op":"list_public_sticker_packs","token":guest_token})).unwrap();
        assert_eq!(listing["packs"][0]["cover"]["id"], *third);
        let rename = |token: &str| json!({"op":"rename_sticker_pack","token":token,"pack":"Original","packId":pack_id,"name":"Renamed"});
        assert!(backend.request(rename(&guest_token)).is_err());
        backend.request(rename(&owner_token)).unwrap();
        assert!(backend.request(json!({"op":"save_sticker_item","token":owner_token,"pack":"Renamed","packId":pack_id,"name":"Bad","keywords":[""],"image":image})).is_err());
        backend.request(json!({"op":"save_sticker_item","token":owner_token,"pack":"Renamed","packId":pack_id,"name":"Fourth","keywords":["new"],"image":image})).unwrap();
        let fourth = backend.db["stickers"][3]["id"].clone();
        let group = backend
            .request(json!({"op":"create_group","token":owner_token,"name":"Sticker history"}))
            .unwrap();
        backend.request(json!({"op":"message","token":owner_token,"channel":group["channels"][0]["id"],"sticker":fourth})).unwrap();
        backend.request(json!({"op":"save_sticker_item","token":owner_token,"pack":"Renamed","packId":pack_id,"sticker":fourth,"name":"Fourth","keywords":["new"],"image":replacement})).unwrap();
        backend.request(json!({"op":"save_sticker_item","token":owner_token,"pack":"Renamed","packId":pack_id,"sticker":first,"name":"Updated","keywords":[" hello ","hello"]})).unwrap();
        let matching = backend
            .request(json!({"op":"list_public_sticker_packs","token":guest_token,"packId":pack_id}))
            .unwrap();
        assert_eq!(matching["packs"][0]["stickers"][0]["id"], *first);
        assert_eq!(
            matching["packs"][0]["stickers"][0]["keywords"],
            json!(["hello"])
        );
        backend.request(json!({"op":"save_sticker_item","token":owner_token,"pack":"Renamed","packId":pack_id,"sticker":first,"name":"Updated","keywords":["hello"],"image":replacement})).unwrap();
        let remove = |ids| json!({"op":"remove_sticker_items","token":owner_token,"pack":"Renamed","packId":pack_id,"stickers":ids});
        assert!(backend.request(remove(json!([second, "wrong"]))).is_err());
        backend.request(remove(json!([second, third]))).unwrap();
        backend.request(json!({"op":"import_sticker_pack","token":owner_token,"pack":"Original","stickers":[{"name":"New pack","image":image}]})).unwrap();
        let mut backend = Backend::open(path).unwrap();
        let listing = backend
            .request(json!({"op":"list_public_sticker_packs","token":guest_token,"packId":pack_id}))
            .unwrap();
        let pack = &listing["packs"][0];
        assert_eq!(pack["id"], *pack_id);
        assert_eq!(pack["name"], "Renamed");
        assert_eq!(pack["installed"], true);
        assert_eq!(pack["count"], 2);
        assert_ne!(pack["stickers"][1]["id"], fourth);
        assert_eq!(
            backend
                .request(json!({"op":"sticker_image","token":owner_token,"sticker":fourth}))
                .unwrap()["image"],
            image
        );
        let updated = &pack["stickers"][0];
        assert_ne!(updated["id"], *first);
        assert_eq!(updated["name"], "Updated");
        assert_eq!(
            backend
                .request(json!({"op":"sticker_image","token":guest_token,"sticker":first}))
                .unwrap()["image"],
            image
        );
        assert_eq!(
            backend
                .request(json!({"op":"sticker_image","token":owner_token,"sticker":updated["id"]}))
                .unwrap()["image"],
            replacement
        );
        let state = backend
            .request(json!({"op":"state","token":owner_token,"sticker_assets":true}))
            .unwrap();
        assert!(
            state["stickers"]
                .as_array()
                .unwrap()
                .iter()
                .any(|item| item["pack"] == "Original" && item["packId"] != *pack_id)
        );
        drop(backend);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn public_sticker_catalog_preserves_installed_snapshot_and_privacy() {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut b = Backend::open(path.clone()).unwrap();
        let owner = b.db["users"][0].clone();
        let owner_token = json!(b.token(&owner, "test", false).unwrap());
        let mut register = |name: &str| {
            b.request(json!({"op":"register","name":name,"email":format!("{name}@example.test"),"password":"strong-password"})).unwrap()["token"].clone()
        };
        let guest = register("Guest");
        let stranger = register("Stranger");
        let call = |b: &mut Backend, token: &Value, mut req: Value| {
            req["token"] = token.clone();
            b.request(req)
        };
        let import = json!({"op":"import_sticker_pack","pack":"Same","stickers":[{"name":"One","image":"data:image/png;base64,iVBORw0KGgo="}]});
        call(&mut b, &owner_token, import.clone()).unwrap();
        call(&mut b, &guest, import.clone()).unwrap();
        let owner_state = call(
            &mut b,
            &owner_token,
            json!({"op":"state","sticker_assets":true}),
        )
        .unwrap();
        let source = &owner_state["stickers"][0];
        let pack_id = &source["packId"];
        let asset = json!({"op":"sticker_image","sticker":source["id"]});
        let list = json!({"op":"list_public_sticker_packs"});
        let publish =
            json!({"op":"set_sticker_pack_public","pack":"Same","packId":pack_id,"public":true});
        let install = json!({"op":"install_public_sticker_pack","packId":pack_id});
        assert!(b.request(list.clone()).is_err());
        assert!(call(&mut b, &stranger, asset.clone()).is_err());
        assert!(call(&mut b, &guest, install.clone()).is_err());
        assert!(call(&mut b, &guest, publish.clone()).is_err());
        let mut group_publish = publish.clone();
        group_publish["group"] = json!("group");
        assert!(call(&mut b, &owner_token, group_publish).is_err());
        call(&mut b, &owner_token, publish.clone()).unwrap();
        let catalog = call(&mut b, &guest, list.clone()).unwrap();
        assert_eq!(catalog["packs"][0]["id"], *pack_id);
        assert_eq!(catalog["packs"][0]["count"], 1);
        assert!(catalog["packs"][0]["stickers"][0]["asset"].is_null());
        assert!(call(&mut b, &stranger, asset.clone()).is_ok());
        call(&mut b, &guest, install.clone()).unwrap();
        call(&mut b, &guest, install.clone()).unwrap();
        let mut unpublish = publish.clone();
        unpublish["public"] = json!(false);
        assert!(call(&mut b, &guest, unpublish.clone()).is_err());
        call(&mut b, &owner_token, unpublish).unwrap();
        drop(b);
        let mut b = Backend::open(path.clone()).unwrap();
        assert_eq!(
            call(&mut b, &stranger, list.clone()).unwrap()["packs"],
            json!([])
        );
        assert!(call(&mut b, &stranger, asset.clone()).is_err());
        assert!(call(&mut b, &stranger, install).is_err());
        assert!(call(&mut b, &guest, asset.clone()).is_ok());
        let state = call(&mut b, &guest, json!({"op":"state","sticker_assets":true})).unwrap();
        let source = state["stickers"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["packId"] == *pack_id)
            .unwrap();
        assert_eq!(source["packInstalled"], true);
        assert_eq!(source["packPublic"], false);
        assert_eq!(state["stickers"].as_array().unwrap().len(), 2);
        call(&mut b, &owner_token, publish).unwrap();
        call(
            &mut b,
            &owner_token,
            json!({"op":"remove_sticker_pack","pack":"Same"}),
        )
        .unwrap();
        assert!(call(&mut b, &guest, asset.clone()).is_ok());
        call(&mut b, &owner_token, import).unwrap();
        assert_eq!(call(&mut b, &stranger, list).unwrap()["packs"], json!([]));
        call(
            &mut b,
            &guest,
            json!({"op":"remove_installed_sticker_pack","packId":pack_id}),
        )
        .unwrap();
        assert!(call(&mut b, &guest, asset).is_err());
        drop(b);
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
