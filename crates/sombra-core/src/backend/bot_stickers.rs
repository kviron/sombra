//! Human owners manage a bot's private library without acquiring its send permissions.
use super::*;

#[cfg(test)]
#[path = "bot_stickers_tests.rs"]
mod tests;

impl Backend {
    pub(super) fn bot_stickers_action(&mut self, v: &Value, uid: &str) -> Result<Value, String> {
        let index = self.owned_managed_bot_index(v, uid)?;
        let bot_id = s(&self.db["bots"][index], "id").to_owned();
        if v.get("group")
            .is_some_and(|group| group.as_str() != Some(""))
        {
            return Err("BOT_STICKERS_INVALID".into());
        }
        if s(v, "op") == "get_bot_stickers" {
            return Ok(self.bot_private_stickers(&bot_id));
        }
        let fields: &[&str] = match s(v, "action") {
            "import_sticker_pack" => &["pack", "stickers"],
            "rename_sticker_pack" => &["pack", "packId", "name"],
            "save_sticker_item" => &["pack", "packId", "sticker", "name", "keywords", "image"],
            "remove_sticker_items" => &["pack", "packId", "stickers"],
            "remove_sticker" => &["sticker"],
            "remove_sticker_pack" => &["pack", "packId"],
            _ => return Err("BOT_STICKERS_INVALID".into()),
        };
        for key in v.as_object().ok_or("BOT_STICKERS_INVALID")?.keys() {
            if !["op", "bot", "action", "token", "bot_token", "group"].contains(&key.as_str())
                && !fields.contains(&key.as_str())
            {
                return Err("BOT_STICKERS_INVALID".into());
            }
        }
        let mut request = v.clone();
        request["op"] = v["action"].clone();
        match s(v, "action") {
            "import_sticker_pack" => self.import_sticker_pack(&request, &bot_id),
            "remove_sticker" | "remove_sticker_pack" => {
                self.remove_sticker_request(&request, &bot_id)
            }
            _ => self.sticker_catalog_request(&request, &bot_id),
        }
    }

    pub(super) fn bot_private_stickers(&self, bot_id: &str) -> Value {
        let stickers: Vec<_> = self.db["stickers"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|item| {
                item["owner"] == bot_id && s(item, "group").is_empty() && item["archived"] != true
            })
            .map(|item| {
                let mut dto = item.clone();
                dto.as_object_mut().unwrap().remove("asset");
                dto.as_object_mut().unwrap().remove("image");
                self.decorate_sticker_catalog_dto(item, bot_id, &mut dto);
                dto
            })
            .collect();
        json!({"stickers":stickers})
    }

    pub(super) fn bot_sticker_owner_can_view(&self, sticker: &Value, uid: &str) -> bool {
        sticker["archived"] != true
            && s(sticker, "group").is_empty()
            && self
                .owned_managed_bot_index(&json!({"bot":sticker["owner"]}), uid)
                .is_ok()
    }

    pub(super) fn remove_sticker_request(&mut self, v: &Value, uid: &str) -> Result<Value, String> {
        let group = self.editable_sticker_scope(v, uid)?;
        let mut changed = false;
        for sticker in self.db["stickers"].as_array_mut().unwrap() {
            if s(sticker, "group") != group || (group.is_empty() && sticker["owner"] != uid) {
                continue;
            }
            let matches = if s(v, "op") == "remove_sticker" {
                sticker["id"] == v["sticker"]
            } else {
                !s(v, "pack").is_empty() && sticker["pack"] == v["pack"]
            };
            if matches {
                sticker["archived"] = json!(true);
                changed = true;
            }
        }
        if !changed {
            return Err("Стикер или набор не найден".into());
        }
        if group.is_empty() {
            self.prune_empty_public_sticker_packs(uid);
        }
        self.save()?;
        Ok(json!({"ok":true}))
    }
}
