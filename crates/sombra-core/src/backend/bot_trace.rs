use super::*;

impl Backend {
    pub(super) fn bot_trace_event(&mut self, request: &Value, ui: usize) -> Result<Value, String> {
        let value = &request["event"];
        let ident = value["id"].as_str().ok_or("BOT_TRACE_INVALID")?;
        if ident.is_empty()
            || ident.len() > 128
            || !ident
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"_-.:".contains(&c))
        {
            return Err("BOT_TRACE_INVALID".into());
        }
        let mut event = json!({"id":ident,"kind":value["kind"]});
        match value["kind"].as_str() {
            Some("tool") => {
                let name = value["name"].as_str().ok_or("BOT_TRACE_INVALID")?;
                if name.is_empty()
                    || name.len() > 120
                    || !name
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"_.:-".contains(&c))
                {
                    return Err("BOT_TRACE_INVALID".into());
                }
                if !matches!(
                    value["status"].as_str(),
                    Some("running" | "complete" | "error")
                ) {
                    return Err("BOT_TRACE_INVALID".into());
                }
                for key in ["name", "status", "arguments", "result"] {
                    if let Some(item) = value.get(key) {
                        event[key] = item.clone();
                    }
                }
            }
            Some("reasoning") => {
                let text = value["text"].as_str().ok_or("BOT_TRACE_INVALID")?;
                event["text"] = json!(text);
            }
            _ => return Err("BOT_TRACE_INVALID".into()),
        }
        if event.to_string().len() > 65536 {
            return Err("BOT_TRACE_LIMIT".into());
        }
        let mut trace = self.db["bot_updates"][ui]["trace_events"]
            .as_array()
            .cloned()
            .unwrap_or_default();
        if let Some(position) = trace.iter().position(|item| item["id"] == ident) {
            trace[position] = event;
        } else {
            if trace.len() >= 64 {
                return Err("BOT_TRACE_LIMIT".into());
            }
            trace.push(event);
        }
        if json!(trace).to_string().len() > 131072 {
            return Err("BOT_TRACE_LIMIT".into());
        }
        let snapshot = self.db.clone();
        self.db["bot_updates"][ui]["trace_events"] = json!(trace);
        let mut updated = None;
        if let Some(responses) = self.db["bot_updates"][ui]["responses"].as_object_mut() {
            if let Some(entry) = responses
                .values_mut()
                .find(|entry| entry["deleted"] != true)
            {
                entry["message"]["botTrace"] = json!(trace);
                updated = entry["message"]["id"].as_str().map(str::to_owned);
            }
        }
        if let Some(id) = updated {
            if let Some(message) = self.db["messages"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|message| message["id"] == id)
            {
                message["botTrace"] = json!(trace);
            }
        }
        if let Err(error) = self.save() {
            self.db = snapshot;
            return Err(error);
        }
        Ok(json!({"ok":true}))
    }
}
