use super::*;

impl Backend {
    pub(super) fn game_context_bot(&self, sender: &str, channel: &str) -> Option<&str> {
        let dialog = self.db["dialogs"]
            .as_array()?
            .iter()
            .find(|dialog| dialog["id"] == channel)?;
        let members = dialog["members"].as_array()?;
        if members.len() != 2 || !members.iter().any(|member| member == sender) {
            return None;
        }
        let bot_id = members.iter().find(|member| *member != sender)?.as_str()?;
        if !self.voice_diagnostics.accepts(bot_id)
            || !self.db["bots"]
                .as_array()?
                .iter()
                .any(|bot| bot["id"] == bot_id && bot["enabled"] != false && bot["legacy"] != true)
            || !self.db["users"]
                .as_array()?
                .iter()
                .any(|user| user["id"] == sender && user["bot"] != true && user["active"] != false)
        {
            return None;
        }
        Some(bot_id)
    }
}

pub(super) fn validate(value: &Value) -> Result<(), String> {
    let id = s(value, "id");
    let name = s(value, "name");
    if value.as_object().is_none_or(|fields| fields.len() != 4)
        || id.is_empty()
        || id.len() > 64
        || !id.as_bytes()[0].is_ascii_alphanumeric()
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        || name.trim().is_empty()
        || name.chars().count() > 120
        || name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | '\u{2028}' | '\u{2029}'))
        || value["platform"] != "windows"
        || !matches!(
            s(value, "windowMode"),
            "windowed" | "borderless" | "unknown"
        )
    {
        return Err("GAME_CONTEXT_INVALID".into());
    }
    Ok(())
}
