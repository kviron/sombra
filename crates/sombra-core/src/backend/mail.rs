use super::*;
use ring::hmac;
use std::{collections::HashMap, time::Duration};

const KEY: &str = "mail_settings";
const MINUTE: u64 = 60;
const HOUR: u64 = 60 * MINUTE;
const MAX_ADDRESSES: usize = 512;
const INVALID_CODE: &str = "Код неверный или устарел";
const INVALID_RESET: &str = "Ссылка недействительна или устарела";
pub(super) const UPSTREAM: &str = "Почтовый сервис не принял письмо";
pub(super) const RATE_LIMIT: &str = "Подождите перед повторной отправкой письма";
pub(super) const IS_DELIVERY: &[&str] = &[
    "mail_request_code",
    "mail_request_reset",
    "admin_request_password_reset",
    "admin_send_test_mail",
];
pub(super) const IS_ACTION: &[&str] = &[
    "mail_auth_status",
    "mail_code_login",
    "mail_reset_password",
    "admin_mail_settings",
    "admin_save_mail_settings",
];
use server_admin_users::{validated_email, MAIL_UNAVAILABLE};

#[derive(Clone, Default, Serialize, Deserialize)]
struct Config {
    enabled: bool,
    sender: String,
    api_key: String,
    revision: String,
}

impl Config {
    fn configured(&self) -> bool {
        !self.sender.is_empty() && !self.api_key.is_empty()
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Kind {
    Login,
    Reset,
    Test,
}

struct Challenge {
    user: String,
    email: String,
    account: String,
    proof: hmac::Tag,
    until: u64,
    attempts: u8,
}

#[derive(Default)]
struct Quota {
    last: Option<u64>,
    since: u64,
    count: u32,
}

impl Quota {
    fn available(&self, time: u64, window: u64, limit: u32) -> bool {
        time.saturating_sub(self.since) >= window || self.count < limit
    }

    fn record(&mut self, time: u64, window: u64) {
        if time.saturating_sub(self.since) >= window {
            self.since = time;
            self.count = 0;
        }
        self.last = Some(time);
        self.count += 1;
    }
}

pub(super) struct Mail {
    pub(super) origin: Option<reqwest::Url>,
    pub(super) endpoint: String,
    addresses: HashMap<String, Quota>,
    total: Quota,
    challenges: HashMap<(Kind, String), Challenge>,
}

impl Default for Mail {
    fn default() -> Self {
        let origin = std::env::var("SOMBRA_MAIL_PUBLIC_ORIGIN")
            .ok()
            .and_then(|value| reqwest::Url::parse(&value).ok())
            .filter(|url| {
                url.scheme() == "https"
                    && url.host().is_some()
                    && url.path() == "/"
                    && url.query().is_none()
                    && url.fragment().is_none()
                    && url.username().is_empty()
                    && url.password().is_none()
            });
        Self {
            origin,
            endpoint: "https://api.resend.com/emails".into(),
            addresses: HashMap::new(),
            total: Quota::default(),
            challenges: HashMap::new(),
        }
    }
}

impl Mail {
    fn reserve(&mut self, email: &str, time: u64) -> bool {
        self.addresses
            .retain(|_, quota| time.saturating_sub(quota.since) < HOUR);
        self.challenges.retain(|_, entry| entry.until > time);
        if !self.total.available(time, MINUTE, 25)
            || (!self.addresses.contains_key(email) && self.addresses.len() >= MAX_ADDRESSES)
        {
            return false;
        }
        let quota = self.addresses.entry(email.into()).or_default();
        if quota
            .last
            .is_some_and(|last| time.saturating_sub(last) < MINUTE)
            || !quota.available(time, HOUR, 6)
        {
            return false;
        }
        quota.record(time, HOUR);
        self.total.record(time, MINUTE);
        true
    }
}

fn account_version(user: &Value) -> String {
    token_hash(&format!(
        "{}\n{}\n{}\n{}\n{}",
        s(user, "id"),
        s(user, "email"),
        s(user, "salt"),
        s(user, "hash"),
        s(user, "mail_epoch")
    ))
}

fn proof(kind: Kind, email: &str, secret: &str) -> String {
    let purpose = if kind == Kind::Login {
        "login"
    } else {
        "reset"
    };
    format!("{purpose}\n{email}\n{secret}")
}

struct Delivery {
    kind: Kind,
    email: String,
    config: Config,
    endpoint: String,
    subject: &'static str,
    text: String,
    challenge: Option<Challenge>,
}

impl Backend {
    fn mail_config(&self) -> Config {
        serde_json::from_value(self.db[KEY].clone()).unwrap_or_default()
    }

    fn mail_enabled(&self, config: &Config) -> bool {
        config.enabled && config.configured() && self.mail.origin.is_some()
    }

    fn mail_settings(&self, config: &Config) -> Value {
        json!({
            "enabled": self.mail_enabled(config),
            "configured": config.configured(),
            "recoveryReady": self.mail.origin.is_some(),
            "sender": config.sender
        })
    }

    fn mail_account(&self, email: &str) -> Option<&Value> {
        self.db["users"]
            .as_array()?
            .iter()
            .find(|user| user["email"] == email && user["bot"] != true && user["blocked"] != true)
    }

    fn challenge_key(&self) -> hmac::Key {
        hmac::Key::new(hmac::HMAC_SHA256, s(&self.db, "secret").as_bytes())
    }

    pub(super) fn mail_action(&mut self, request: &Value) -> Result<Value, String> {
        let op = s(request, "op");
        let config = self.mail_config();
        match op {
            "mail_auth_status" => return Ok(json!({"enabled": self.mail_enabled(&config)})),
            "mail_code_login" | "mail_reset_password" => {
                return self.consume_mail_challenge(request, &config);
            }
            _ => {}
        }
        let actor = self.require_superadmin(s(request, "token"))?;
        if op == "admin_mail_settings" {
            return Ok(self.mail_settings(&config));
        }
        let enabled = request["enabled"]
            .as_bool()
            .ok_or("Укажите режим работы почты")?;
        let sender = if s(request, "sender").is_empty() && !enabled {
            String::new()
        } else {
            validated_email(&request["sender"])?
        };
        let api_key = match request.get("api_key") {
            None => config.api_key,
            Some(value) => value
                .as_str()
                .filter(|key| key.len() <= 512 && key.bytes().all(|byte| byte.is_ascii_graphic()))
                .ok_or("Некорректный ключ почтового сервиса")?
                .to_owned(),
        };
        let config = Config {
            enabled,
            sender,
            api_key,
            revision: id(),
        };
        if enabled && !self.mail_enabled(&config) {
            return Err(
                "Укажите отправителя и ключ. Для восстановления нужен HTTPS-адрес сервера".into(),
            );
        }
        self.db[KEY] = json!(config);
        self.record_admin_action(s(&actor, "id"), "admin_save_mail_settings", "mail");
        self.save()?;
        self.mail.challenges.clear();
        Ok(self.mail_settings(&config))
    }

    fn prepare_mail(&mut self, request: &Value) -> Result<Option<Delivery>, String> {
        let operation = s(request, "op");
        let config = self.mail_config();
        let admin = operation.starts_with("admin_");
        if admin {
            self.require_superadmin(s(request, "token"))?;
        }
        let kind = match operation {
            "mail_request_code" => Kind::Login,
            "admin_send_test_mail" => Kind::Test,
            _ => Kind::Reset,
        };
        if !(if kind == Kind::Test {
            config.configured()
        } else {
            self.mail_enabled(&config)
        }) {
            return Err(MAIL_UNAVAILABLE.into());
        }
        let email = if operation == "admin_request_password_reset" {
            let target =
                self.admin_password_reset_target(s(request, "token"), s(request, "user_id"))?;
            s(&target, "email").to_owned()
        } else if let Ok(email) = validated_email(&request["email"]) {
            email
        } else if admin {
            return Err("Введите корректную электронную почту".into());
        } else {
            return Ok(None);
        };
        let user = self.mail_account(&email).cloned();
        if kind != Kind::Test && user.is_none() {
            return Ok(None);
        }
        let time = now();
        if !self.mail.reserve(&email, time) {
            return if admin {
                Err(RATE_LIMIT.into())
            } else {
                Ok(None)
            };
        }
        let (subject, text, secret, lifetime) = match kind {
            Kind::Test => (
                "Проверка почтового сервиса Sombra",
                "Это тестовое письмо из настроек сервера Sombra.".to_string(),
                String::new(),
                0,
            ),
            Kind::Login => {
                let code = format!("{:06}", uuid::Uuid::new_v4().as_u128() % 1_000_000);
                (
                    "Код входа в Sombra",
                    format!("Код входа: {code}\n\nКод действует 10 минут."),
                    code,
                    10 * MINUTE,
                )
            }
            Kind::Reset => {
                let secret = format!("{}{}", id(), id());
                let mut url = self
                    .mail
                    .origin
                    .as_ref()
                    .unwrap()
                    .join("/api/recover")
                    .unwrap();
                url.set_fragment(Some(&format!("token={secret}")));
                (
                    "Восстановление пароля Sombra",
                    format!("Ссылка для сброса пароля действует 30 минут.\n\n{url}"),
                    secret,
                    30 * MINUTE,
                )
            }
        };
        let challenge = (kind != Kind::Test).then(|| {
            let user = user.as_ref().unwrap();
            Challenge {
                user: s(user, "id").into(),
                email: email.clone(),
                account: account_version(user),
                proof: hmac::sign(
                    &self.challenge_key(),
                    proof(kind, &email, &secret).as_bytes(),
                ),
                until: time + lifetime,
                attempts: 5,
            }
        });
        Ok(Some(Delivery {
            kind,
            email,
            config,
            endpoint: self.mail.endpoint.clone(),
            subject,
            text,
            challenge,
        }))
    }

    fn finish_mail(&mut self, request: &Value, delivery: Delivery) -> Result<(), String> {
        let op = s(request, "op");
        if self.mail_config().revision != delivery.config.revision {
            return Err("Настройки почты изменились. Повторите отправку".into());
        }
        if let Some(challenge) = &delivery.challenge {
            if self
                .mail_account(&challenge.email)
                .is_none_or(|user| account_version(user) != challenge.account)
            {
                return Err("Данные аккаунта изменились. Повторите отправку".into());
            }
        }
        if op.starts_with("admin_") {
            let actor = self.require_superadmin(s(request, "token"))?;
            let target = if op == "admin_request_password_reset" {
                self.admin_password_reset_target(s(request, "token"), s(request, "user_id"))?;
                s(request, "user_id")
            } else {
                "mail"
            };
            let before = self.db["admin_audit"].clone();
            self.record_admin_action(s(&actor, "id"), op, target);
            if let Err(error) = self.save() {
                self.db["admin_audit"] = before;
                return Err(error);
            }
        }
        if let Some(challenge) = delivery.challenge {
            self.mail
                .challenges
                .insert((delivery.kind, delivery.email), challenge);
        }
        Ok(())
    }

    fn consume_mail_challenge(
        &mut self,
        request: &Value,
        config: &Config,
    ) -> Result<Value, String> {
        if !self.mail_enabled(config) {
            return Err(MAIL_UNAVAILABLE.into());
        }
        let key = self.challenge_key();
        let time = now();
        self.mail
            .challenges
            .retain(|_, entry| entry.until > time && entry.attempts > 0);
        if request["op"] == "mail_code_login" {
            let email = validated_email(&request["email"]).map_err(|_| INVALID_CODE)?;
            let code = s(request, "code");
            let slot = (Kind::Login, email.clone());
            let entry = self.mail.challenges.get_mut(&slot).ok_or(INVALID_CODE)?;
            entry.attempts -= 1;
            if code.len() != 6
                || !code.bytes().all(|b| b.is_ascii_digit())
                || hmac::verify(
                    &key,
                    proof(Kind::Login, &email, code).as_bytes(),
                    entry.proof.as_ref(),
                )
                .is_err()
            {
                return Err(INVALID_CODE.into());
            }
            let account = entry.account.clone();
            let user = self
                .mail_account(&email)
                .filter(|user| account_version(user) == account)
                .cloned()
                .ok_or(INVALID_CODE)?;
            let token = self.token(
                &user,
                s(request, "device"),
                request["remember_me"].as_bool().unwrap_or(false),
            )?;
            self.mail.challenges.remove(&slot);
            let uid = s(&user, "id");
            self.touch_presence(uid);
            return Ok(json!({"token":token,"user":self.public_for(&user, uid)}));
        }
        let secret = s(request, "reset_token");
        if secret.len() != 72 || !secret.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') {
            return Err(INVALID_RESET.into());
        }
        let entry = self
            .mail
            .challenges
            .iter()
            .find_map(|((kind, email), entry)| {
                (*kind == Kind::Reset
                    && hmac::verify(
                        &key,
                        proof(Kind::Reset, email, secret).as_bytes(),
                        entry.proof.as_ref(),
                    )
                    .is_ok())
                .then_some(entry)
            })
            .ok_or(INVALID_RESET)?;
        let user = self
            .mail_account(&entry.email)
            .filter(|user| account_version(user) == entry.account)
            .ok_or(INVALID_RESET)?;
        let uid = s(user, "id").to_owned();
        let password = s(request, "password");
        if !(8..=256).contains(&password.len()) {
            return Err("Пароль: 8–256 символов".into());
        }
        let salt = id();
        let user = self.db["users"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|user| user["id"] == uid)
            .unwrap();
        user["hash"] = json!(hash(password, &salt));
        user["salt"] = json!(salt);
        self.db["sessions"]
            .as_array_mut()
            .unwrap()
            .retain(|row| row["user_id"] != uid);
        self.save()?;
        self.mail.challenges.retain(|_, entry| entry.user != uid);
        self.human_typing.remove(&uid);
        self.disconnect_voice_where(|peer| peer["user"] == uid);
        self.cleanup_calls(now());
        self.state_events.notify();
        Ok(json!({"ok":true}))
    }
}

async fn send(delivery: &Delivery) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| UPSTREAM)?;
    let response = client
        .post(&delivery.endpoint)
        .bearer_auth(&delivery.config.api_key)
        .json(&json!({
            "from":delivery.config.sender, "to":[delivery.email],
            "subject":delivery.subject, "text":delivery.text
        }))
        .send()
        .await
        .map_err(|_| UPSTREAM)?;
    if !response.status().is_success() {
        return Err(UPSTREAM.into());
    }
    Ok(())
}

pub(super) async fn deliver(backend: Arc<Mutex<Backend>>, request: Value) -> Result<Value, String> {
    let Some(delivery) = backend
        .lock()
        .map_err(|_| "STORAGE_UNAVAILABLE")?
        .prepare_mail(&request)?
    else {
        return Ok(json!({"ok":true}));
    };
    if s(&request, "op").starts_with("admin_") {
        send(&delivery).await?;
        tokio::task::spawn_blocking(move || {
            backend
                .lock()
                .map_err(|_| "STORAGE_UNAVAILABLE")?
                .finish_mail(&request, delivery)
        })
        .await
        .map_err(|_| "STORAGE_UNAVAILABLE")??;
    } else {
        // The public response must be independent of account existence and provider latency.
        tokio::spawn(async move {
            let result = send(&delivery).await.and_then(|()| {
                backend
                    .lock()
                    .map_err(|_| "STORAGE_UNAVAILABLE")?
                    .finish_mail(&request, delivery)
            });
            if result.is_err() {
                if let Ok(backend) = backend.lock() {
                    backend.diagnostics.server(
                        diagnostics::operation(s(&request, "op")),
                        502,
                        "mail_delivery",
                    );
                }
            }
        });
    }
    Ok(json!({"ok":true}))
}

pub(super) async fn recovery_page() -> impl axum::response::IntoResponse {
    let nonce = B64.encode(id().as_bytes());
    let csp = format!("default-src 'none'; script-src 'nonce-{nonce}'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    (
        [
            ("cache-control", "no-store"),
            ("referrer-policy", "no-referrer"),
            ("x-content-type-options", "nosniff"),
            ("content-security-policy", csp.as_str()),
        ]
        .map(|(key, value)| {
            (
                axum::http::HeaderName::from_static(key),
                axum::http::HeaderValue::from_str(value).unwrap(),
            )
        }),
        axum::response::Html(
            include_str!("mail_recovery.html").replace("__SCRIPT_NONCE__", &nonce),
        ),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expired_challenges_and_exhausted_code_attempts_are_rejected() {
        let path = std::env::temp_dir().join(id()).join("db.json");
        let mut backend = Backend::open(path.clone()).unwrap();
        let owner = backend.db["users"][0].clone();
        let email = s(&owner, "email");
        backend.mail.origin = Some("https://sombra.example.test".parse().unwrap());
        let config = Config {
            enabled: true,
            sender: "sombra@example.test".into(),
            api_key: "test".into(),
            revision: id(),
        };
        backend.db[KEY] = json!(config);
        let install = |backend: &mut Backend, kind, secret, until| {
            let key = backend.challenge_key();
            backend.mail.challenges.insert(
                (kind, email.into()),
                Challenge {
                    user: s(&owner, "id").into(),
                    email: email.into(),
                    account: account_version(&owner),
                    proof: hmac::sign(&key, proof(kind, email, secret).as_bytes()),
                    until,
                    attempts: 5,
                },
            );
        };
        let login = |code| json!({"op":"mail_code_login","email":email,"code":code});
        install(&mut backend, Kind::Login, "012345", now() - 1);
        assert_eq!(backend.request(login("012345")).unwrap_err(), INVALID_CODE);
        install(&mut backend, Kind::Login, "012345", now() + MINUTE);
        for _ in 0..5 {
            assert_eq!(backend.request(login("543210")).unwrap_err(), INVALID_CODE);
        }
        assert_eq!(backend.request(login("012345")).unwrap_err(), INVALID_CODE);
        let secret = format!("{}{}", id(), id());
        install(&mut backend, Kind::Reset, &secret, now() - 1);
        assert_eq!(
            backend
                .request(json!({
                    "op":"mail_reset_password","reset_token":secret,"password":"new-password"
                }))
                .unwrap_err(),
            INVALID_RESET
        );
        let _ = std::fs::remove_dir_all(path.parent().unwrap());
    }
}
