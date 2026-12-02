use super::*;

pub(super) const FORBIDDEN: &str = "ADMIN_FORBIDDEN";
pub(super) const READ: &str = "admin_integrations";
pub(super) const SAVE: &str = "admin_save_integration";
pub(super) const CHECK: &str = "admin_check_integration";
pub(super) const HERMES_RUNTIME: &str = "bot_get_admin_hermes_runtime";
const INVALID: &str = "ADMIN_INTEGRATION_INVALID";
pub(super) const UNAVAILABLE: &str = "ADMIN_INTEGRATION_UNAVAILABLE";
const KEY: &str = "server_integrations";
const AUDIT: &str = "admin_audit";
const PROVIDERS: &[&str] = &["openai", "openrouter", "xai"];

pub(super) fn configured_id(name: &str) -> Option<String> {
    let value = std::env::var(name).ok()?;
    uuid::Uuid::parse_str(&value).ok().map(|id| id.to_string())
}

pub(super) fn configured_link() -> Option<String> {
    let value = std::env::var("SOMBRA_HERMES_ADMIN_LINK").ok()?;
    (value.len() >= 32 && valid_secret(&value)).then(|| token_hash(&value))
}

fn valid_secret(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 512
        && value.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'+' | b'/' | b'=')
        })
}

fn model_ok(value: &str) -> bool {
    value
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphanumeric)
        && value.len() <= 120
        && !value.contains("://")
        && !["sk-", "sk_", "eyJ"]
            .iter()
            .any(|prefix| value.starts_with(prefix))
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_.:/@+".contains(&byte))
}

fn credential_patch(request: &Value, entry: &mut Value, klipy: bool) -> Result<bool, String> {
    if request
        .get("useDefaultCredential")
        .is_some_and(|value| !value.is_boolean())
    {
        return Err(INVALID.into());
    }
    let use_default = request["useDefaultCredential"] == true;
    if let Some(value) = request.get("credential") {
        let value = value.as_str().ok_or(INVALID)?;
        if use_default
            || !valid_secret(value)
            || (klipy
                && !value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_')))
        {
            return Err(INVALID.into());
        }
        entry["credential"] = json!(value);
    } else if use_default {
        entry["credential"] = Value::Null;
    }
    Ok(use_default || request.get("credential").is_some())
}

fn credential_status(entry: &Value, default: bool) -> &'static str {
    if entry["credential"].is_string() {
        "managed"
    } else if default {
        "environment"
    } else {
        "missing"
    }
}

fn provider_url(provider: &str) -> Option<&'static str> {
    match provider {
        "openai" => Some("https://api.openai.com/v1"),
        "openrouter" => Some("https://openrouter.ai/api/v1"),
        "xai" => Some("https://api.x.ai/v1"),
        _ => None,
    }
}

pub(super) enum Probe {
    Klipy(gifs::GifService),
    Yandex(music::StreamHelper),
    Hermes(&'static str, String),
    Unavailable,
}

impl Probe {
    pub(super) async fn check(self) -> Value {
        let result = match self {
            Self::Klipy(gifs) => gifs
                .request(&json!({"op":"gif_search","query":""}))
                .await
                .is_ok(),
            Self::Yandex(helper) => {
                return json!({"status":helper.check_connection().await,"checkedAt":now()})
            }
            Self::Hermes(url, key) => {
                let _ = rustls::crypto::ring::default_provider().install_default();
                if let Ok(client) = reqwest::Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(std::time::Duration::from_secs(8))
                    .build()
                {
                    client
                        .get(url)
                        .bearer_auth(key)
                        .send()
                        .await
                        .is_ok_and(|response| response.status().is_success())
                } else {
                    false
                }
            }
            Self::Unavailable => return json!({"status":"unavailable","checkedAt":now()}),
        };
        json!({"status":if result {"connected"} else {"failed"},"checkedAt":now()})
    }
}

impl Backend {
    pub(super) fn is_superadmin(&self, user: &Value) -> bool {
        user["bot"] != true
            && self
                .superadmin_id
                .as_deref()
                .is_some_and(|id| user["id"] == id)
    }

    pub(super) fn require_superadmin(&self, token: &str) -> Result<Value, String> {
        let user = self.authenticate(token)?;
        if !self.is_superadmin(&user) {
            return Err(FORBIDDEN.into());
        }
        Ok(user)
    }

    /// The caller commits the audit entry with the operation's data in one database save.
    pub(super) fn record_admin_action(&mut self, actor: &str, action: &str, target: &str) {
        if !self.db[AUDIT].is_array() {
            self.db[AUDIT] = json!([]);
        }
        let entries = self.db[AUDIT].as_array_mut().expect("audit initialized");
        entries.push(json!({"actor":actor,"action":action,"target":target,"time":now()}));
        if entries.len() > 500 {
            entries.drain(..entries.len() - 500);
        }
    }

    fn server_integrations(&self) -> Value {
        let state = &self.db[KEY];
        let hermes = &state["hermes"];
        let providers = PROVIDERS
            .iter()
            .map(|provider| {
                let item = &hermes["providers"][provider];
                json!({"id":provider,"credential":credential_status(item,false),
                "models":item["models"].as_array().cloned().unwrap_or_default(),
                "defaultModel":s(item,"defaultModel")})
            })
            .collect::<Vec<_>>();
        let audit = arr(&self.db[AUDIT])
            .into_iter()
            .rev()
            .take(50)
            .collect::<Vec<_>>();
        json!({
            "klipy":{"credential":credential_status(&state["klipy"],gifs::GifService::configured_in_env())},
            "yandex":{"credential":credential_status(&state["yandex"],self.music_helper().is_some()),"helperConfigured":self.music_helper().is_some(),"managedSupported":self.music_managed_credential_supported()},
            "hermes":{"providers":providers,"activeProvider":s(hermes,"activeProvider"),"reasoning":s(hermes,"reasoning"),
                "workerConfigured":self.admin_hermes_bot_id.is_some() && self.admin_hermes_link.is_some()},
            "audit":audit,
        })
    }

    pub(super) fn admin_integration_action(&mut self, request: &Value) -> Result<Value, String> {
        let actor = self.require_superadmin(s(request, "token"))?;
        if request["op"] == READ {
            return Ok(self.server_integrations());
        }
        let mut next = self.db[KEY].clone();
        let integration = s(request, "integration");
        let target = match integration {
            "klipy" | "yandex" => {
                if integration == "yandex"
                    && request.get("credential").is_some()
                    && !self.music_managed_credential_supported()
                {
                    return Err(UNAVAILABLE.into());
                }
                if !credential_patch(request, &mut next[integration], integration == "klipy")? {
                    return Err(INVALID.into());
                }
                integration
            }
            "hermes" => {
                let provider = s(request, "providerId");
                if !PROVIDERS.contains(&provider) {
                    return Err(INVALID.into());
                }
                let hermes = &mut next["hermes"];
                let entry = &mut hermes["providers"][provider];
                credential_patch(request, entry, false)?;
                let models = request["models"].as_array().ok_or(INVALID)?;
                if models.len() > 40
                    || models
                        .iter()
                        .any(|value| !value.as_str().is_some_and(model_ok))
                {
                    return Err(INVALID.into());
                }
                let mut unique = Vec::new();
                for model in models {
                    if !unique.contains(model) {
                        unique.push(model.clone());
                    }
                }
                let model = request["defaultModel"].as_str().ok_or(INVALID)?;
                if (!model.is_empty() || !models.is_empty())
                    && !models.iter().any(|value| value == model)
                {
                    return Err(INVALID.into());
                }
                entry["models"] = json!(unique);
                entry["defaultModel"] = json!(model);
                if let Some(value) = request.get("reasoning") {
                    let level = value.as_str().ok_or(INVALID)?;
                    if !["", "low", "medium", "high"].contains(&level) {
                        return Err(INVALID.into());
                    }
                    hermes["reasoning"] = value.clone();
                }
                if let Some(value) = request.get("active") {
                    if value.as_bool().ok_or(INVALID)? {
                        if self.admin_hermes_bot_id.is_none() || self.admin_hermes_link.is_none() {
                            return Err(UNAVAILABLE.into());
                        }
                        hermes["activeProvider"] = json!(provider);
                    } else if hermes["activeProvider"] == provider {
                        hermes["activeProvider"] = json!("");
                    }
                }
                let active = s(hermes, "activeProvider");
                let active_entry = &hermes["providers"][active];
                if !active.is_empty()
                    && (!active_entry["credential"].is_string()
                        || s(active_entry, "defaultModel").is_empty())
                {
                    return Err(INVALID.into());
                }
                provider
            }
            _ => return Err(INVALID.into()),
        };
        self.db[KEY] = next;
        self.record_admin_action(s(&actor, "id"), "integration_updated", target);
        self.save()?;
        Ok(self.server_integrations())
    }

    pub(super) fn admin_klipy_key(&self) -> Option<&str> {
        self.db[KEY]["klipy"]["credential"].as_str()
    }

    pub(super) fn admin_yandex_token(&self) -> Option<&str> {
        self.db[KEY]["yandex"]["credential"].as_str()
    }

    pub(super) fn admin_prepare_probe(
        &self,
        request: &Value,
        gifs: &gifs::GifService,
    ) -> Result<Probe, String> {
        self.require_superadmin(s(request, "token"))?;
        Ok(match s(request, "integration") {
            "klipy" => {
                let configured = gifs.with_credential(self.admin_klipy_key());
                if configured.provider().is_some() {
                    Probe::Klipy(configured)
                } else {
                    Probe::Unavailable
                }
            }
            "yandex" => self
                .music_helper()
                .map(Probe::Yandex)
                .unwrap_or(Probe::Unavailable),
            "hermes" => {
                let provider = s(request, "providerId");
                let url = match provider {
                    "openai" => "https://api.openai.com/v1/models",
                    "openrouter" => "https://openrouter.ai/api/v1/key",
                    "xai" => "https://api.x.ai/v1/models",
                    _ => return Err(INVALID.into()),
                };
                match self.db[KEY]["hermes"]["providers"][provider]["credential"].as_str() {
                    Some(key) => Probe::Hermes(url, key.into()),
                    None => Probe::Unavailable,
                }
            }
            _ => return Err(INVALID.into()),
        })
    }

    pub(super) fn require_admin_hermes_bot(&self, bot: &Value, request: &Value) -> Result<(), String> {
        if bot["legacy"] == true
            || !self
                .admin_hermes_bot_id
                .as_deref()
                .is_some_and(|id| bot["id"] == id)
            || !self
                .admin_hermes_link
                .as_ref()
                .is_some_and(|link| *link == token_hash(s(request, "link")))
        {
            return Err(FORBIDDEN.into());
        }
        Ok(())
    }

    pub(super) fn admin_hermes_runtime(&self, bot: &Value, request: &Value) -> Result<Value, String> {
        self.require_admin_hermes_bot(bot, request)?;
        let hermes = &self.db[KEY]["hermes"];
        let provider = s(hermes, "activeProvider");
        let Some(url) = provider_url(provider) else {
            return Ok(json!({"route":null}));
        };
        let item = &hermes["providers"][provider];
        Ok(json!({"route":{
            "provider":provider,"model":s(item,"defaultModel"),"models":item["models"],
            "api_key":s(item,"credential"),"base_url":url,"api_mode":"chat_completions",
            "reasoning":s(hermes,"reasoning"),
        }}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_human_identity_is_superadmin() {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut backend = Backend::open(path).unwrap();
        let owner = backend.db["users"][0].clone();
        let token = backend.token(&owner, "test", false).unwrap();
        assert_eq!(backend.require_superadmin(&token).unwrap_err(), FORBIDDEN);
        backend.superadmin_id = Some(s(&owner, "id").into());
        assert_eq!(backend.require_superadmin("").unwrap_err(), "AUTH_REQUIRED");
        assert_eq!(
            backend.require_superadmin(&token).unwrap()["id"],
            owner["id"]
        );
        let mut bot = owner.clone();
        bot["bot"] = json!(true);
        assert!(!backend.is_superadmin(&bot));
        backend.record_admin_action(s(&owner, "id"), "test_action", "target-id");
        assert_eq!(backend.db[AUDIT][0]["actor"], owner["id"]);
    }
}
