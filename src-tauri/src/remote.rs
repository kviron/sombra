mod preview_transfer;
pub(crate) use preview_transfer::Event as AttachmentPreviewEvent;

use sombra_core::backend::diagnostics::{
    desktop_runtime_category, operation, Event, MAX_EVENTS, REPORT_BATCH,
};
use crate::network_journal::{NetworkEntry, NetworkJournal, RequestTrace};
use sombra_core::diagnostic_file::Sink;
use serde_json::{json, Value};
#[cfg(test)]
use std::fs;
use std::{
    collections::VecDeque,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
pub(crate) const API: &str = match option_env!("SOMBRA_API_URL") {
    Some(url) => url,
    None => "https://sombra.mi-nerva.ru/api",
};
const SESSION_CHANGED: &str = "Сессия изменилась. Повторите запрос.";

#[derive(Default)]
struct DesktopDiagnostics {
    pending: VecDeque<Event>,
    uploading: bool,
    retry_at: Option<Instant>,
}

pub struct Remote {
    #[cfg(test)]
    endpoint: String,
    client: reqwest::Client,
    state_events_client: reqwest::Client,
    pub(crate) state_events: crate::state_events::Streams,
    cookie: Mutex<String>,
    active_account: Mutex<Option<String>>,
    path: PathBuf,
    diagnostics: Arc<Mutex<DesktopDiagnostics>>,
    diagnostic_file: Sink,
    network: Arc<NetworkJournal>,
    pub(crate) cache: Mutex<crate::attachment_cache::Cache>,
    pub(crate) cache_directory_change: tokio::sync::Mutex<()>,
    requests: tokio::sync::Mutex<()>,
    image_transfers: preview_transfer::Registry,
    generation: std::sync::atomic::AtomicU64,
}

impl Remote {
    pub fn new(path: PathBuf) -> Result<Self, reqwest::Error> {
        // reqwest uses rustls-no-provider; install one before constructing any client.
        // A previously installed provider is valid too (including repeated initialization).
        let _ = rustls::crypto::ring::default_provider().install_default();
        Ok(Self {
            #[cfg(test)]
            endpoint: API.into(),
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            state_events_client: crate::state_events::client()?,
            state_events: crate::state_events::Streams::default(),
            cookie: Mutex::new(String::new()),
            active_account: Mutex::new(None),
            cache: Mutex::new(crate::attachment_cache::Cache::load(
                path.parent()
                    .unwrap_or(Path::new("."))
                    .join("attachment-cache"),
            )),
            cache_directory_change: tokio::sync::Mutex::new(()),
            requests: tokio::sync::Mutex::new(()),
            image_transfers: preview_transfer::Registry::default(),
            generation: std::sync::atomic::AtomicU64::new(0),
            diagnostic_file: Sink::start(path.parent().unwrap_or(Path::new(".")).to_path_buf()),
            path,
            diagnostics: Arc::default(),
            network: Arc::default(),
        })
    }

    pub(crate) fn start_state_events(
        &self,
        id: String,
        channel: tauri::ipc::Channel<crate::state_events::StateStreamEvent>,
    ) -> Result<(), String> {
        let cookie = self.cookie.lock().map_err(|_| "Session unavailable")?;
        if cookie.is_empty() || cookie.as_str() == "mines_session=" {
            return Err("AUTH_REQUIRED".into());
        }
        self.state_events.start(
            id,
            channel,
            self.state_events_client.clone(),
            crate::state_events::endpoint(API)?,
            cookie.clone(),
        )
    }

    fn invalidate_session_stream(
        &self,
        clear_cookie: bool,
        advance_generation: bool,
    ) -> Result<(), String> {
        let mut cookie = self.cookie.lock().map_err(|_| "Session unavailable")?;
        self.state_events.session_changed();
        if advance_generation {
            self.generation
                .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        if clear_cookie {
            cookie.clear();
        }
        Ok(())
    }

    fn record_failure(&self, name: &str, category: &'static str, status: Option<u16>) {
        let name = operation(name);
        if matches!(name, "diagnostics_recent" | "diagnostics_report") {
            return;
        }
        let event = Event::desktop(name, category, status);
        self.diagnostic_file.record(&event);
        if let Ok(mut diagnostics) = self.diagnostics.lock() {
            // Keep ordinary HTTP rejections local; the server already sees its own status.
            if category != "http_error" || status.is_some_and(|code| code >= 500) {
                if diagnostics.pending.len() == MAX_EVENTS {
                    diagnostics.pending.pop_front();
                }
                diagnostics.pending.push_back(event);
            }
        }
    }

    fn flush_diagnostics(&self) {
        let cookie = match self.cookie.lock() {
            Ok(cookie)
                if cookie.starts_with("mines_session=") && cookie.as_str() != "mines_session=" =>
            {
                cookie.clone()
            }
            _ => return,
        };
        let Ok(mut diagnostics) = self.diagnostics.lock() else {
            return;
        };
        if diagnostics.uploading
            || diagnostics.pending.is_empty()
            || diagnostics
                .retry_at
                .is_some_and(|retry| retry > Instant::now())
        {
            return;
        }
        diagnostics.uploading = true;
        let count = REPORT_BATCH.min(diagnostics.pending.len());
        let events: Vec<_> = diagnostics.pending.drain(..count).collect();
        let pending = Arc::clone(&self.diagnostics);
        let client = self.client.clone();
        let network = Arc::clone(&self.network);
        #[cfg(test)]
        let endpoint = self.endpoint.clone();
        #[cfg(not(test))]
        let endpoint = API;
        tauri::async_runtime::spawn(async move {
            let mut trace = network.start("diagnostics_report");
            let response = client
                .post(endpoint)
                .timeout(Duration::from_secs(5))
                .header(reqwest::header::COOKIE, cookie)
                .json(&json!({"op": "diagnostics_report", "events": events}))
                .send()
                .await;
            trace.status = response.as_ref().ok().map(|response| response.status().as_u16());
            trace.finish(response.as_ref().is_ok_and(|response| response.status().is_success()));
            if let Ok(mut diagnostics) = pending.lock() {
                diagnostics.uploading = false;
                let retry_in = match response {
                    Ok(response) if response.status().is_success() => return,
                    Ok(response) if response.status() == reqwest::StatusCode::BAD_REQUEST => {
                        Duration::from_secs(60)
                    }
                    _ => Duration::from_secs(10),
                };
                diagnostics.retry_at = Some(Instant::now() + retry_in);
                for event in events.into_iter().rev() {
                    diagnostics.pending.push_front(event);
                }
                while diagnostics.pending.len() > MAX_EVENTS {
                    diagnostics.pending.pop_front();
                }
            }
        });
    }
}

fn session_cookie(header: &str) -> Option<String> {
    let pair = header.split(';').next()?.trim();
    pair.strip_prefix("mines_session=").map(|_| pair.to_owned())
}

#[tauri::command]
pub fn read_network_journal(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Remote>,
) -> Result<Vec<NetworkEntry>, &'static str> {
    if window.label() != "main" {
        return Err("LOCAL_DIAGNOSTICS_UNAVAILABLE");
    }
    Ok(state.network.entries())
}

#[tauri::command]
pub fn clear_network_journal(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Remote>,
) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("LOCAL_DIAGNOSTICS_UNAVAILABLE");
    }
    state.network.clear();
    Ok(())
}
#[tauri::command]
pub fn record_desktop_diagnostic(state: tauri::State<'_, Remote>, operation: &str, category: &str) {
    if let Some(category) = desktop_runtime_category(operation, category) {
        if matches!(category, "camera_on" | "camera_off") {
            state.diagnostic_file.record(&Event::desktop("voice_camera", category, None));
            return;
        }
        state.record_failure(operation, category, None);
        state.flush_diagnostics();
    }
}

impl Remote {
    fn account_endpoint(&self) -> &str {
        #[cfg(test)]
        return &self.endpoint;
        #[cfg(not(test))]
        return API;
    }

    fn saved_accounts(&self) -> Result<Option<Vec<crate::desktop_accounts::Account>>, String> {
        crate::desktop_accounts::load(&self.path, self.account_endpoint())
    }

    fn save_accounts(&self, accounts: &[crate::desktop_accounts::Account]) -> Result<(), String> {
        crate::desktop_accounts::save(&self.path, self.account_endpoint(), accounts)
    }

    fn account_summary(&self, accounts: &[crate::desktop_accounts::Account]) -> Result<Value, String> {
        let active = self.active_account.lock().map_err(|_| "Session unavailable")?;
        Ok(crate::desktop_accounts::summary(accounts, active.as_deref()))
    }

    // Validate prospective credentials without touching the currently active session.
    async fn account_http(&self, request: Value, cookie: Option<&str>) -> Result<(Value, Option<String>), String> {
        let name = operation(request["op"].as_str().unwrap_or_default());
        let mut trace = self.network.start(name);
        let mut outgoing = self.client.post(self.account_endpoint()).json(&request);
        if let Some(cookie) = cookie {
            outgoing = outgoing.header(reqwest::header::COOKIE, cookie);
        }
        let response = outgoing.send().await.map_err(|_| {
            self.record_failure(name, "transport", None);
            "REMOTE_UNAVAILABLE:Не удалось связаться с сервером Sombra. Проверьте подключение и повторите попытку."
        })?;
        let status = response.status();
        trace.status = Some(status.as_u16());
        let response_cookie = response
            .headers()
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok().and_then(session_cookie))
            .last();
        let result = if status == reqwest::StatusCode::UNAUTHORIZED && cookie.is_some() {
            Err("AUTH_REQUIRED".into())
        } else if status.is_server_error() {
            Err("REMOTE_UNAVAILABLE:Сервер Sombra временно недоступен.".into())
        } else {
            match response.json::<Value>().await {
                Ok(body) => match body.get("error").and_then(Value::as_str) {
                    Some(error) => Err(error.into()),
                    None if status.is_success() => body.get("data").cloned()
                        .map(|data| (data, response_cookie))
                        .ok_or_else(|| "Некорректный ответ сервера Sombra".into()),
                    None => Err("Не удалось подтвердить вход.".into()),
                },
                Err(error) if error.is_timeout() => Err("REMOTE_UNAVAILABLE:Сервер Sombra слишком долго отвечает.".into()),
                Err(_) => Err("Некорректный ответ сервера Sombra".into()),
            }
        };
        trace.finish(result.is_ok());
        result
    }

    async fn migrate_accounts(&self) -> Result<Vec<crate::desktop_accounts::Account>, String> {
        if let Some(accounts) = self.saved_accounts()? {
            return Ok(accounts);
        }
        // The unversioned cookie has no recorded origin. Never send it to a new endpoint.
        if !cfg!(test) && self.account_endpoint() != "https://sombra.mi-nerva.ru/api" {
            return Ok(Vec::new());
        }
        let cookie = crate::session_storage::load(&self.path);
        if cookie.is_empty() || cookie == "mines_session=" {
            return Ok(Vec::new());
        }
        let accounts = match self.account_http(json!({"op":"me"}), Some(&cookie)).await {
            Ok((data, updated)) => vec![crate::desktop_accounts::Account::from_response(
                &data, updated.unwrap_or(cookie), None,
            )?],
            Err(error) if error == "AUTH_REQUIRED" => Vec::new(),
            Err(error) => return Err(error),
        };
        self.save_accounts(&accounts)?;
        let _ = std::fs::remove_file(&self.path);
        Ok(accounts)
    }

    fn activate_account(&self, cache: &mut crate::attachment_cache::Cache, account: &crate::desktop_accounts::Account) -> Result<(), String> {
        let mut cookie = self.cookie.lock().map_err(|_| "Session unavailable")?;
        let mut active = self.active_account.lock().map_err(|_| "Session unavailable")?;
        cache.invalidate();
        self.state_events.session_changed();
        if let Ok(mut diagnostics) = self.diagnostics.lock() {
            diagnostics.pending.clear();
        }
        self.generation.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        *cookie = account.cookie.clone();
        *active = Some(account.id.clone());
        Ok(())
    }

    async fn sign_in(&self, mut request: Value) -> Result<Value, String> {
        let _order = self.requests.lock().await;
        let generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        let mut accounts = self.migrate_accounts().await?;
        let email = request["email"].as_str().map(str::to_owned);
        if let Some(fields) = request.as_object_mut() { fields.remove("token"); }
        let (mut data, cookie) = self.account_http(request, None).await?;
        let cookie = cookie.filter(|cookie| cookie != "mines_session=")
            .ok_or("Сервер не выдал сессию.")?;
        let account = crate::desktop_accounts::Account::from_response(&data, cookie, email.as_deref())?;
        let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        crate::desktop_accounts::insert(&mut accounts, account.clone());
        self.save_accounts(&accounts)?;
        self.activate_account(&mut cache, &account)?;
        if let Some(fields) = data.as_object_mut() { fields.remove("token"); }
        Ok(data)
    }

    async fn select_account(&self, id: &str) -> Result<Value, String> {
        let _order = self.requests.lock().await;
        let generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        let mut accounts = self.migrate_accounts().await?;
        let index = accounts.iter().position(|account| account.id == id).ok_or("AUTH_REQUIRED")?;
        let account = &accounts[index];
        if account.cookie.is_empty() {
            return Err("AUTH_REQUIRED".into());
        }
        let checked = self.account_http(json!({"op":"me"}), Some(&account.cookie)).await;
        let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        let refreshed = match checked {
            Ok((data, cookie)) if data["user"]["id"] == id => crate::desktop_accounts::Account::from_response(
                &data, cookie.unwrap_or_else(|| account.cookie.clone()), account.email.as_deref(),
            )?,
            Ok(_) => return Err("Сервер не подтвердил аккаунт.".into()),
            Err(error) if error == "AUTH_REQUIRED" => {
                accounts[index].cookie.clear();
                self.save_accounts(&accounts)?;
                let was_active = self.active_account.lock().map_err(|_| "Session unavailable")?.as_deref() == Some(id);
                if was_active {
                    cache.invalidate();
                    self.invalidate_session_stream(true, true)?;
                    *self.active_account.lock().map_err(|_| "Session unavailable")? = None;
                }
                return Err(error);
            }
            Err(error) => return Err(error),
        };
        accounts[index] = refreshed.clone();
        self.save_accounts(&accounts)?;
        self.activate_account(&mut cache, &refreshed)?;
        self.account_summary(&accounts)
    }

    fn end_active_account(&self, remove: bool) -> Result<(), String> {
        let id = self.active_account.lock().map_err(|_| "Session unavailable")?.take();
        if let Some(id) = id {
            let mut accounts = self.saved_accounts()?.unwrap_or_default();
            if remove {
                accounts.retain(|account| account.id != id);
            } else if let Some(account) = accounts.iter_mut().find(|account| account.id == id) {
                account.cookie.clear();
            }
            self.save_accounts(&accounts)?;
        }
        Ok(())
    }

    async fn http(&self, request: Value) -> Result<Value, String> {
        let generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        self.http_at(request, generation).await
    }

    async fn http_at(&self, request: Value, generation: u64) -> Result<Value, String> {
        self.http_at_with_progress(request, generation, None).await
    }

    async fn http_at_with_progress(
        &self, request: Value, generation: u64,
        progress: Option<&tauri::ipc::Channel<AttachmentPreviewEvent>>,
    ) -> Result<Value, String> {
        let op = operation(request["op"].as_str().unwrap_or_default());
        let mut trace = self.network.start(op);
        let result = self.send_http(request, op, generation, &mut trace, progress).await;
        trace.finish(result.is_ok());
        result
    }

    async fn send_http(
        &self,
        mut request: Value,
        op: &str,
        generation: u64,
        trace: &mut RequestTrace<'_>,
        progress: Option<&tauri::ipc::Channel<AttachmentPreviewEvent>>,
    ) -> Result<Value, String> {
        if let Some(object) = request.as_object_mut() {
            object.remove("token");
        }
        let cookie = {
            let current_cookie = self.cookie.lock().map_err(|_| {
                self.record_failure(op, "session_storage", None);
                "Session unavailable"
            })?;
            if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(SESSION_CHANGED.into());
            }
            current_cookie.clone()
        };
        #[cfg(test)]
        let endpoint = self.endpoint.as_str();
        #[cfg(not(test))]
        let endpoint = API;
        let mut outgoing = self.client.post(endpoint).json(&request);
        if !cookie.is_empty() {
            outgoing = outgoing.header(reqwest::header::COOKIE, cookie);
        }
        if op == "voice_poll" {
            outgoing = outgoing.timeout(Duration::from_secs(5));
        }
        if op == "state" {
            // The snapshot is the one request that must outlive a slow link.
            outgoing = outgoing.timeout(Duration::from_secs(30));
        }
        if op == "upload_message_attachment" || (op == "attachment_file" && request["metadata_only"] != true) || (op == "message" && request.get("attachment").is_some()) {
            outgoing = outgoing.timeout(Duration::from_secs(90));
        }
        let response = outgoing.send().await.map_err(|error| {
        self.record_failure(op, if error.is_timeout() { "timeout" } else { "transport" }, None);
        "REMOTE_UNAVAILABLE:Не удалось связаться с сервером Sombra. Проверьте подключение и повторите попытку."
    })?;
        let status = response.status();
        trace.status = Some(status.as_u16());
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        let record_failure = |category| self.record_failure(op, category, Some(status.as_u16()));
        if !status.is_success() {
            record_failure("http_error");
        }
        {
            let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
            if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
                return Err(SESSION_CHANGED.into());
            }
            for value in response.headers().get_all(reqwest::header::SET_COOKIE) {
                if let Some(cookie) = value.to_str().ok().and_then(session_cookie) {
                    if cookie == "mines_session=" || cookie.is_empty() {
                        cache.invalidate();
                        self.invalidate_session_stream(true, false)?;
                        self.end_active_account(matches!(op, "logout" | "logout_all"))?;
                    } else {
                        let active = self.active_account.lock().map_err(|_| "Session unavailable")?;
                        if let Some(id) = active.as_ref() {
                            let mut accounts = self.saved_accounts()?.unwrap_or_default();
                            if let Some(account) = accounts.iter_mut().find(|account| &account.id == id) {
                                account.cookie = cookie.clone();
                                self.save_accounts(&accounts)?;
                            }
                        }
                        let mut current_cookie = self.cookie.lock().map_err(|_| "Session unavailable")?;
                        if *current_cookie != cookie {
                            self.state_events.session_changed();
                            *current_cookie = cookie;
                        }
                    }
                }
            }
            if status == reqwest::StatusCode::FORBIDDEN {
                cache.invalidate();
            }
            if status == reqwest::StatusCode::UNAUTHORIZED {
                cache.invalidate();
                self.invalidate_session_stream(true, true)
                    .inspect_err(|_| record_failure("session_storage"))?;
                self.end_active_account(false)
                    .inspect_err(|_| record_failure("session_storage"))?;
                return Err("AUTH_REQUIRED".into());
            }
        }
        if matches!(op, "voice_poll" | "voice_signal" | "voice_join") && status.is_server_error() {
            return Err(format!(
                "REMOTE_UNAVAILABLE:Сервер временно недоступен ({status})"
            ));
        }
        let body: Value = match progress.filter(|_| status.is_success()) {
            Some(progress) => preview_transfer::read_json(response, progress).await,
            None => response.json().await.map_err(preview_transfer::ReadError::from),
        }
        .map_err(|error| match error {
            preview_transfer::ReadError::Timeout => {
                record_failure("timeout");
                "REMOTE_UNAVAILABLE:Сервер Sombra слишком долго отвечает."
            }
            preview_transfer::ReadError::Invalid => {
                record_failure("invalid_response");
                "Некорректный ответ сервера Sombra"
            }
        })?;
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        if let Some(error) = body.get("error").and_then(Value::as_str) {
            // A backend visibility denial may be HTTP 400, not only 401/403.
            // Revoke the accepted snapshot on any attachment rejection except TTL expiry.
            if op == "attachment_file"
                && error != "ATTACHMENT_EXPIRED"
                && error != "Срок хранения вложения истёк: файл больше недоступен"
            {
                let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
                if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
                    return Err(SESSION_CHANGED.into());
                }
                cache.invalidate();
            }
            if error == "AUTH_REQUIRED" {
                let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
                if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
                    return Err(SESSION_CHANGED.into());
                }
                cache.invalidate();
                self.invalidate_session_stream(true, true)?;
                self.end_active_account(false)?;
            }
            return Err(error.into());
        }
        if !status.is_success() {
            return Err(format!("Сервер временно недоступен ({status})"));
        }
        let data = body.get("data").cloned().ok_or_else(|| {
            record_failure("invalid_response");
            "Некорректный ответ сервера Sombra"
        })?;
        self.flush_diagnostics();
        Ok(data)
    }
}
impl Remote {
    async fn ensure_storage_scope(&self) -> Result<(), String> {
        {
            let cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
            let cookie = self.cookie.lock().map_err(|_| "Session unavailable")?;
            if cache.account.is_some() && !cookie.is_empty() && cookie.as_str() != "mines_session="
            {
                return Ok(());
            }
        }
        let _order = self.requests.lock().await;
        self.ensure_cache_scope().await
    }
    async fn ensure_cache_scope(&self) -> Result<(), String> {
        if self.cache.lock().map_err(|_| "Cache unavailable")?.fresh() {
            return Ok(());
        }
        let generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        let revision = self
            .cache
            .lock()
            .map_err(|_| "Cache unavailable")?
            .scope_revision;
        let data = self.http(json!({"op":"state"})).await?;
        let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        if cache.scope_revision != revision {
            return Err("REMOTE_UNAVAILABLE:Состояние изменилось. Повторите запрос.".into());
        }
        if cache
            .account
            .as_deref()
            .is_some_and(|account| Some(account) != data["me"]["id"].as_str())
        {
            self.invalidate_session_stream(false, false)?;
        }
        if !cache.accept(&data) {
            return Err("AUTH_REQUIRED".into());
        }
        Ok(())
    }
    async fn request(&self, request: Value) -> Result<Value, String> {
        self.request_with_progress(request, None).await
    }

    async fn request_with_progress(
        &self, mut request: Value, progress: Option<&tauri::ipc::Channel<AttachmentPreviewEvent>>,
    ) -> Result<Value, String> {
        let op = request["op"].as_str().unwrap_or_default().to_owned();
        if matches!(op.as_str(), "login" | "register" | "mail_code_login") {
            return self.sign_in(request).await;
        }
        if matches!(
            op.as_str(),
            "logout" | "logout_all" | "change_password" | "login" | "register" | "mail_code_login"
        ) {
            let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
            cache.invalidate();
            self.invalidate_session_stream(false, true)?;
        }
        let generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
        if op == "attachment_file" {
            if request.get("attachment_id").is_some_and(|value| value.as_str().is_none_or(str::is_empty)) {
                return Err("Некорректный идентификатор вложения".into());
            }
            if request["metadata_only"] == true {
                return self.http_at(request, generation).await;
            }
        }
        let mut order = if matches!(
            op.as_str(),
            "state"
                | "attachment_file"
                | "logout"
                | "logout_all"
                | "change_password"
                | "login"
                | "register"
                | "mail_code_login"
        ) {
            Some(self.requests.lock().await)
        } else {
            None
        };
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        let message = request["message"].as_str().unwrap_or_default().to_owned();
        let selected = request.get("attachment_id").and_then(Value::as_str).map(str::to_owned);
        let attachment_id = selected.as_deref();
        let preview = op == "attachment_file" && request["thumbnail"] == true;
        let mut expected_attachment = None;
        let mut history_metadata = None;
        let revision = if op == "attachment_file" {
            self.ensure_cache_scope().await?;
            let (metadata, scope_revision, cache_revision) = {
                let cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
                let metadata = cache.metadata(&message, attachment_id).cloned();
                if metadata.is_none() && !cache.supports_attachment_metadata {
                    return Err("Сообщение не найдено".into());
                }
                (metadata, cache.scope_revision, cache.revision)
            };
            expected_attachment = metadata;
            if preview && expected_attachment.is_none() {
                // History outside the snapshot can reuse disk bytes after a small authorization request.
                drop(order.take());
                let mut lookup = json!({"op":"attachment_file","message":message,"metadata_only":true});
                if let Some(id) = attachment_id { lookup["attachment_id"] = json!(id); }
                let meta = self.http_at(lookup, generation).await?;
                order = Some(self.requests.lock().await);
                let cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
                if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst)
                    || cache.scope_revision != scope_revision
                    || meta["id"].as_str().is_none()
                    || attachment_id.is_some_and(|id| meta["id"] != id)
                {
                    return Err("Сообщение не найдено".into());
                }
                history_metadata = Some(meta);
            }
            let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
            let cached = if preview {
                expected_attachment.as_ref().or(history_metadata.as_ref())
                    .and_then(|meta| cache.read_preview(&message, meta))
            } else {
                cache.read(&message, attachment_id)
            };
            if let Some(payload) = cached {
                return Ok(payload);
            }
            if expected_attachment.is_none() || attachment_id.is_some() {
                request["with_attachment_id"] = json!(true);
            }
            cache_revision
        } else {
            0
        };
        let state_revision = self
            .cache
            .lock()
            .map_err(|_| "Cache unavailable")?
            .scope_revision;
        // Large files must not hold up state polls, chat refreshes or logout.
        if op == "attachment_file" {
            drop(order.take());
        }
        let mut result = self.http_at_with_progress(request, generation, progress).await;
        if op == "attachment_file" {
            // Older originals are online-only. Keep both HTTP requests outside the lock used by state and logout.
            if result.is_ok() && expected_attachment.is_none() && history_metadata.is_none()
                && generation == self.generation.load(std::sync::atomic::Ordering::SeqCst)
            {
                let mut lookup = json!({"op":"attachment_file","message":message,"metadata_only":true});
                if let Some(id) = attachment_id { lookup["attachment_id"] = json!(id); }
                match self.http_at(lookup, generation).await {
                    Ok(metadata) => history_metadata = Some(metadata),
                    Err(reason) => result = Err(reason),
                }
            }
            order = Some(self.requests.lock().await);
            {
                let _scope = self.cache.lock().map_err(|_| "Cache unavailable")?;
                let current_generation = self.generation.load(std::sync::atomic::Ordering::SeqCst);
                if generation != current_generation {
                    // A current 401 invalidates its own generation. Preserve that authentication
                    // failure, but never attribute an older account's failure to a newer session.
                    if current_generation == generation.wrapping_add(1)
                        && result.as_ref().is_err_and(|error| error == "AUTH_REQUIRED")
                        && self
                            .cookie
                            .lock()
                            .map_err(|_| "Session unavailable")?
                            .is_empty()
                    {
                        return result;
                    }
                    return Err(SESSION_CHANGED.into());
                }
            }
            // A successful payload is not authorization: revalidate after the transfer.
            if result.is_ok() {
                self.ensure_cache_scope().await?;
            }
        }
        if result.is_ok() && matches!(op.as_str(), "logout" | "logout_all") {
            let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
            if generation == self.generation.load(std::sync::atomic::Ordering::SeqCst) {
                cache.invalidate();
                self.invalidate_session_stream(true, false)?;
                self.end_active_account(true)?;
            }
        }
        let mut data = result?;
        let mut cache = self.cache.lock().map_err(|_| "Cache unavailable")?;
        if generation != self.generation.load(std::sync::atomic::Ordering::SeqCst) {
            return Err(SESSION_CHANGED.into());
        }
        if op == "state" {
            if cache.scope_revision != state_revision {
                return Err("REMOTE_UNAVAILABLE:Состояние изменилось. Повторите запрос.".into());
            }
            if cache
                .account
                .as_deref()
                .is_some_and(|account| Some(account) != data["me"]["id"].as_str())
            {
                self.invalidate_session_stream(false, false)?;
            }
            if !cache.accept(&data) {
                return Err("AUTH_REQUIRED".into());
            }
            cache.decorate(&mut data);
        } else if let Some(metadata) = history_metadata {
            if cache.scope_revision != state_revision || !cache.supports_attachment_metadata
                || metadata["id"].as_str().is_none() || metadata["id"] != data["id"]
                || attachment_id.is_some_and(|id| metadata["id"] != id)
                || !crate::attachment_cache::Cache::matches_variant(&metadata, &data, preview)
            {
                return Err("Сообщение не найдено".into());
            }
            if preview {
                cache.write_preview(&message, &metadata, &data, revision);
            }
        } else if op == "attachment_file" {
            let authorized = expected_attachment
                .as_ref()
                .zip(cache.metadata(&message, attachment_id))
                .is_some_and(|(before, current)| {
                    crate::attachment_cache::Cache::same_attachment(before, current)
                });
            if !authorized {
                return Err("Сообщение не найдено".into());
            }
            let metadata = expected_attachment.as_ref().unwrap();
            if !crate::attachment_cache::Cache::matches_variant(metadata, &data, preview)
                || (data["id"].is_string() && attachment_id.is_some_and(|id| data["id"] != id))
            {
                return Err("Некорректное вложение".into());
            }
            if preview {
                cache.write_preview(&message, metadata, &data, revision);
            } else {
                cache.write(&message, attachment_id, &data, revision);
            }
        }
        drop(order);
        Ok(data)
    }
}
#[tauri::command]
pub async fn remote_api(
    app: tauri::AppHandle,
    state: tauri::State<'_, Remote>,
    request: Value,
) -> Result<Value, String> {
    execute_remote_request(&app, &state, request, None).await
}

#[tauri::command]
pub(crate) async fn start_attachment_preview(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Remote>,
    id: uuid::Uuid,
    message: String,
    attachment_id: String,
    thumbnail: bool,
    progress: tauri::ipc::Channel<AttachmentPreviewEvent>,
) -> Result<Value, String> {
    if window.label() != "main" {
        return Err("Image preview is unavailable in this window".into());
    }
    use tauri::Manager;
    let job = state.image_transfers.start(window.label(), id)?;
    progress.send(preview_transfer::Event::Started).map_err(|_| "Image transfer unavailable")?;
    let request = json!({
        "op": "attachment_file",
        "message": message,
        "attachment_id": attachment_id,
        "thumbnail": thumbnail,
    });
    let app = window.app_handle();
    tokio::select! {
        biased;
        _ = job.cancelled() => Err("ATTACHMENT_CANCELLED".into()),
        result = execute_remote_request(app, &state, request, Some(&progress)) => result,
    }
}

#[tauri::command]
pub(crate) fn cancel_attachment_preview(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Remote>,
    id: uuid::Uuid,
) {
    state.image_transfers.cancel(window.label(), id);
}

async fn execute_remote_request(
    app: &tauri::AppHandle,
    state: &Remote,
    mut request: Value,
    progress: Option<&tauri::ipc::Channel<AttachmentPreviewEvent>>,
) -> Result<Value, String> {
    use tauri::Manager;
    if let Some(object) = request.as_object_mut() {
        object.remove("token");
    }
    let name = operation(request["op"].as_str().unwrap_or_default());
    let mcp = app.state::<crate::mcp::McpState>();
    let trace = mcp.current();
    let started = Instant::now();
    let result = if progress.is_some() {
        state.request_with_progress(request, progress).await
    } else {
        state.request(request).await
    };
    if (result.is_ok() && matches!(name, "login" | "register" | "mail_code_login" | "logout" | "logout_all" | "change_password"))
        || result.as_ref().is_err_and(|error| error == "AUTH_REQUIRED") && state.cookie.lock().is_ok_and(|cookie| cookie.is_empty())
    {
        mcp.stop();
    }
    if let Some(trace) = trace {
        trace.record_api(name, started.elapsed(), result.is_ok());
    }
    result
}
#[tauri::command]
pub async fn desktop_accounts(window: tauri::WebviewWindow, state: tauri::State<'_, Remote>) -> Result<Value, String> {
    if window.label() != "main" { return Err("Настройки аккаунтов доступны в главном окне.".into()); }
    let _order = state.requests.lock().await;
    let accounts = state.migrate_accounts().await?;
    state.account_summary(&accounts)
}

#[tauri::command]
pub async fn desktop_select_account(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Remote>,
    account_id: String,
) -> Result<Value, String> {
    use tauri::Manager;
    if window.label() != "main" { return Err("Настройки аккаунтов доступны в главном окне.".into()); }
    let result = state.select_account(&account_id).await;
    if result.is_ok() {
        app.state::<crate::mcp::McpState>().stop();
    }
    result
}
#[tauri::command]
pub async fn attachment_cache_info(state: tauri::State<'_, Remote>) -> Result<Value, String> {
    state.ensure_storage_scope().await?;
    Ok(state.cache.lock().map_err(|_| "Cache unavailable")?.info())
}
#[tauri::command]
pub async fn set_attachment_cache_limit(
    state: tauri::State<'_, Remote>,
    limit_mi_b: u32,
) -> Result<Value, String> {
    state.ensure_storage_scope().await?;
    state
        .cache
        .lock()
        .map_err(|_| "Cache unavailable")?
        .set_limit(limit_mi_b)
}
#[tauri::command]
pub async fn clear_attachment_cache(state: tauri::State<'_, Remote>) -> Result<Value, String> {
    // Invalidate in-flight writes before waiting for any HTTP request.
    {
        state.cache.lock().map_err(|_| "Cache unavailable")?.clear();
    }
    state.ensure_storage_scope().await?;
    let mut cache = state.cache.lock().map_err(|_| "Cache unavailable")?;
    cache.clear();
    Ok(cache.info())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn network_log_shows_pending_http_result_and_failure_without_request_data() {
        let started = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let (s, r) = (started.clone(), release.clone());
        let app = axum::Router::new().route("/api", axum::routing::post(move || {
            let (s, r) = (s.clone(), r.clone());
            async move {
                s.notify_one();
                r.notified().await;
                (axum::http::StatusCode::BAD_REQUEST, axum::Json(json!({"error":"private-response"})))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/api", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut remote = Remote::new(root.join("session.dpapi")).unwrap();
        remote.endpoint = endpoint;
        let pending = remote.http(json!({"op":"message","text":"private-request"}));
        tokio::pin!(pending);
        tokio::select! {
            _ = &mut pending => panic!("request completed before the server released it"),
            _ = started.notified() => {}
        }
        let rows = serde_json::to_value(remote.network.entries()).unwrap();
        assert_eq!(rows[0]["operation"], "message");
        assert_eq!(rows[0]["outcome"], "pending");
        assert!(rows[0]["status"].is_null());
        release.notify_one();
        assert!(pending.await.is_err());
        let rows = serde_json::to_value(remote.network.entries()).unwrap();
        assert_eq!(rows[0]["outcome"], "failed");
        assert_eq!(rows[0]["status"], 400);
        assert!(rows[0]["durationMs"].is_u64());
        assert!(!rows.to_string().contains("private-"));
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    #[cfg(windows)]
    async fn email_code_login_persists_the_new_cookie_and_invalidates_the_old_scope() {
        use axum::{Json, http::{HeaderMap, StatusCode}, routing::post};
        let app = axum::Router::new().route("/api", post(|headers: HeaderMap, Json(request): Json<Value>| async move {
            if request["op"] == "mail_code_login" {
                return (
                    StatusCode::OK,
                    [("set-cookie", "mines_session=mail-fixture; HttpOnly; SameSite=Strict")],
                    Json(json!({"data":{"user":{"id":"mail-fixture"}}})),
                );
            }
            assert_eq!(headers["cookie"], "mines_session=mail-fixture");
            (
                StatusCode::OK,
                [("cache-control", "no-store")],
                Json(json!({"data":{"user":{"id":"mail-fixture"}}})),
            )
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/api", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let session_path = root.join("session.dpapi");
        let mut remote = Remote::new(session_path.clone()).unwrap();
        remote.endpoint = endpoint.clone();
        let previous = remote.generation.load(std::sync::atomic::Ordering::SeqCst);
        let result = remote.request(json!({"op":"mail_code_login","code":"012345"})).await.unwrap();
        assert_eq!(result["user"]["id"], "mail-fixture");
        assert_ne!(remote.generation.load(std::sync::atomic::Ordering::SeqCst), previous);
        let saved = remote.saved_accounts().unwrap().unwrap();
        assert_eq!(saved[0].cookie, "mines_session=mail-fixture");
        assert!(!session_path.exists());
        drop(remote);
        let mut restored = Remote::new(session_path).unwrap();
        restored.endpoint = endpoint;
        assert!(restored.cookie.lock().unwrap().is_empty());
        restored.select_account("mail-fixture").await.unwrap();
        assert_eq!(restored.request(json!({"op":"me"})).await.unwrap()["user"]["id"], "mail-fixture");
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    #[cfg(windows)]
    async fn legacy_migration_switch_and_logout_do_not_lose_the_other_session() {
        use axum::{http::{HeaderMap, StatusCode}, routing::post, Json};
        use std::sync::atomic::{AtomicU8, Ordering};
        let mode = Arc::new(AtomicU8::new(0));
        let test_mode = Arc::clone(&mode);
        let app = axum::Router::new().route("/api", post(move |headers: HeaderMap, Json(request): Json<Value>| {
            let mode = test_mode.load(Ordering::SeqCst);
            async move {
                let cookie = headers.get("cookie").and_then(|value| value.to_str().ok()).unwrap_or_default();
                if request["op"] == "login" {
                    assert!(cookie.is_empty());
                    if request["password"] == "bad" {
                        return (StatusCode::UNAUTHORIZED, [("cache-control", "no-store")],
                            Json(json!({"error":"Неверный пароль"})));
                    }
                    return (StatusCode::OK, [("set-cookie", "mines_session=account-b; HttpOnly")],
                        Json(json!({"data":{"user":{"id":"b","name":"Beta"}}})));
                }
                if request["op"] == "logout" {
                    assert_eq!(cookie, "mines_session=legacy-a");
                    return (StatusCode::OK, [("set-cookie", "mines_session=; Max-Age=0")],
                        Json(json!({"data":{"ok":true}})));
                }
                match (cookie, mode) {
                    ("mines_session=legacy-a", 0) | ("mines_session=account-b", 2) =>
                        (StatusCode::SERVICE_UNAVAILABLE, [("cache-control", "no-store")], Json(json!({}))),
                    ("mines_session=legacy-a", _) => (StatusCode::OK, [("cache-control", "no-store")],
                        Json(json!({"data":{"user":{"id":"a","name":"Alpha"},"email":"a@example.test"}}))),
                    ("mines_session=account-b", 3) => (StatusCode::UNAUTHORIZED, [("cache-control", "no-store")],
                        Json(json!({"error":"AUTH_REQUIRED"}))),
                    ("mines_session=account-b", _) => (StatusCode::OK, [("cache-control", "no-store")],
                        Json(json!({"data":{"user":{"id":"b","name":"Beta"}}}))),
                    _ => panic!("unexpected cookie/op"),
                }
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = root.join("session.dpapi");
        let mut remote = Remote::new(path.clone()).unwrap();
        remote.endpoint = format!("http://{}/api", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        crate::session_storage::save(&path, "mines_session=legacy-a").unwrap();
        assert!(remote.migrate_accounts().await.err().unwrap().starts_with("REMOTE_UNAVAILABLE"));
        assert_eq!(crate::session_storage::load(&path), "mines_session=legacy-a");
        mode.store(1, Ordering::SeqCst);
        let migrated = remote.migrate_accounts().await.unwrap();
        assert_eq!(migrated[0].id, "a");
        assert!(!path.exists());
        assert!(remote.account_summary(&migrated).unwrap()["activeId"].is_null());
        remote.select_account("a").await.unwrap();
        assert_eq!(remote.request(json!({"op":"login","password":"bad"})).await.unwrap_err(), "Неверный пароль");
        assert_eq!(remote.cookie.lock().unwrap().as_str(), "mines_session=legacy-a");
        remote.request(json!({"op":"login","password":"good","email":"b@example.test"})).await.unwrap();
        remote.select_account("a").await.unwrap();
        mode.store(2, Ordering::SeqCst);
        assert!(remote.select_account("b").await.unwrap_err().starts_with("REMOTE_UNAVAILABLE"));
        assert_eq!(remote.cookie.lock().unwrap().as_str(), "mines_session=legacy-a");
        mode.store(3, Ordering::SeqCst);
        assert_eq!(remote.select_account("b").await.unwrap_err(), "AUTH_REQUIRED");
        let saved = remote.saved_accounts().unwrap().unwrap();
        assert_eq!(remote.account_summary(&saved).unwrap()["accounts"][1]["expired"], true);
        assert_eq!(remote.cookie.lock().unwrap().as_str(), "mines_session=legacy-a");
        mode.store(1, Ordering::SeqCst);
        remote.request(json!({"op":"login","password":"good","email":"b@example.test"})).await.unwrap();
        remote.select_account("a").await.unwrap();
        remote.request(json!({"op":"logout"})).await.unwrap();
        let saved = remote.saved_accounts().unwrap().unwrap();
        let summary = remote.account_summary(&saved).unwrap();
        assert_eq!(summary["accounts"][0]["id"], "b");
        assert!(summary["activeId"].is_null());
        assert_eq!(saved.len(), 1);
        assert!(!summary.to_string().contains("mines_session"));
        assert_eq!(remote.select_account("b").await.unwrap()["activeId"], "b");
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    #[cfg(windows)]
    async fn native_profile_decoration_round_trips_through_real_api_and_stored_session() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let backend = sombra_core::backend::Backend::open(root.join("server/db.json")).unwrap();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}/api", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            axum::serve(listener, sombra_core::backend::api_router(backend))
                .await
                .unwrap()
        });
        let session_path = root.join("desktop/session.dpapi");
        let mut remote = Remote::new(session_path.clone()).unwrap();
        remote.endpoint = endpoint.clone();
        remote.request(json!({"op":"register","email":"native-profile@local.test","name":"Native profile","password":"Synthetic-Profile-123!"})).await.unwrap();
        let avatar = json!({"v":1,"target":"avatar","seed":19,"layers":[{"effect":"holy/divine-shield","palette":"ember","anchor":"ring","intensity":0.9}]});
        let saved = remote.request(json!({"op":"set_profile_decoration","token":"stale-webview-token","target":"avatar","decoration":avatar})).await.unwrap();
        assert_eq!(saved["user"]["decorations"]["avatar"], avatar);
        drop(remote);
        let mut remote = Remote::new(session_path).unwrap();
        remote.endpoint = endpoint;
        let account_id = remote.saved_accounts().unwrap().unwrap()[0].id.clone();
        remote.select_account(&account_id).await.unwrap();
        let state = remote.request(json!({"op":"state"})).await.unwrap();
        assert_eq!(state["me"]["decorations"]["avatar"], avatar);
        let public = state["users"]
            .as_array()
            .unwrap()
            .iter()
            .find(|u| u["id"] == state["me"]["id"])
            .unwrap();
        assert_eq!(public["decorations"]["avatar"], avatar);
        let removed = remote
            .request(json!({"op":"set_profile_decoration","target":"avatar","decoration":null}))
            .await
            .unwrap();
        assert!(removed["user"].get("decorations").is_none());
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }
    #[tokio::test]
    #[cfg(windows)]
    async fn attachment_cache_late_state_cannot_resurrect_revoked_scope() {
        let started = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let (s, r) = (started.clone(), release.clone());
        let app = axum::Router::new().route(
            "/",
            axum::routing::post(move || {
                let (s, r) = (s.clone(), r.clone());
                async move {
                    s.notify_one();
                    r.notified().await;
                    axum::Json(json!({"data":{"me":{"id":"account"},"messages":[]}}))
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut remote = Remote::new(root.join("session.dpapi")).unwrap();
        remote.endpoint = format!("http://{address}/");
        *remote.cookie.lock().unwrap() = "mines_session=test".into();
        let remote = Arc::new(remote);
        remote
            .cache
            .lock()
            .unwrap()
            .accept(&json!({"me":{"id":"account"},"messages":[]}));
        let r = remote.clone();
        let pending = tokio::spawn(async move { r.request(json!({"op":"state"})).await });
        started.notified().await;
        {
            let mut cache = remote.cache.lock().unwrap();
            cache.clear();
            cache.set_limit(0).unwrap();
        }
        release.notify_one();
        pending
            .await
            .unwrap()
            .expect("clear/disable must not invalidate state authorization");
        assert!(remote.cache.lock().unwrap().account.is_some());
        let r = remote.clone();
        let pending = tokio::spawn(async move { r.request(json!({"op":"state"})).await });
        started.notified().await;
        remote.cache.lock().unwrap().invalidate();
        release.notify_one();
        assert!(pending
            .await
            .unwrap()
            .unwrap_err()
            .starts_with("REMOTE_UNAVAILABLE:"));
        assert!(remote.cache.lock().unwrap().account.is_none());
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }
    #[tokio::test]
    async fn attachment_cache_historical_previews_require_current_metadata_and_originals_stay_online() {
        use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
        let allowed = Arc::new(AtomicBool::new(true));
        let check = allowed.clone();
        let previews = Arc::new(AtomicUsize::new(0));
        let server_previews = previews.clone();
        let app = axum::Router::new().route("/", axum::routing::post(move |axum::Json(request): axum::Json<Value>| {
            let check = check.clone();
            let server_previews = server_previews.clone();
            async move {
                let data = if request["op"] == "state" {
                    json!({"me":{"id":"reader"},"messages":[],"features":{"attachmentMetadata":true}})
                } else if request["metadata_only"] == true {
                    if !check.load(Ordering::SeqCst) {
                        return (axum::http::StatusCode::BAD_REQUEST, axum::Json(json!({"error":"Сообщение не найдено"})));
                    }
                    json!({"id":"photo","name":"x","mime":"image/png","size":1})
                } else if request["thumbnail"] == true {
                    server_previews.fetch_add(1, Ordering::SeqCst);
                    json!({"id":"photo","name":"x","mime":"image/webp","thumbnail":true,"data":"UklGRjEyMzRXRUJQ"})
                } else {
                    json!({"id":"photo","name":"x","mime":"image/png","data":"eA=="})
                };
                (axum::http::StatusCode::OK, axum::Json(json!({"data":data})))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut remote = Remote::new(root.join("session.dpapi")).unwrap();
        remote.endpoint = format!("http://{}/", listener.local_addr().unwrap());
        *remote.cookie.lock().unwrap() = "mines_session=test".into();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let request = json!({"op":"attachment_file","message":"older"});
        assert_eq!(remote.request(request.clone()).await.unwrap()["data"], "eA==");
        assert_eq!(remote.cache.lock().unwrap().info()["files"], 0);
        #[cfg(windows)]
        {
            let preview = json!({"op":"attachment_file","message":"older","attachment_id":"photo","thumbnail":true});
            assert_eq!(remote.request(preview.clone()).await.unwrap()["thumbnail"], true);
            remote.request(json!({"op":"state"})).await.unwrap();
            assert_eq!(remote.request(preview.clone()).await.unwrap()["cached"], true);
            assert_eq!(previews.load(Ordering::SeqCst), 1);
            assert_eq!(remote.request(request.clone()).await.unwrap()["data"], "eA==");
            remote.cache.lock().unwrap().clear();
            assert_ne!(remote.request(preview.clone()).await.unwrap()["cached"], true);
            assert_eq!(previews.load(Ordering::SeqCst), 2);
            allowed.store(false, Ordering::SeqCst);
            assert_eq!(remote.request(preview).await.unwrap_err(), "Сообщение не найдено");
            assert_eq!(previews.load(Ordering::SeqCst), 2);
        }
        allowed.store(false, Ordering::SeqCst);
        assert_eq!(remote.request(request).await.unwrap_err(), "Сообщение не найдено");
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }

    #[tokio::test]
    #[cfg(windows)]
    async fn attachment_cache_transfers_do_not_block_state_and_recheck_revocation() {
        use std::sync::atomic::{AtomicBool, Ordering};
        let visible = Arc::new(AtomicBool::new(true));
        let account_b = Arc::new(AtomicBool::new(false));
        let server_account_b = account_b.clone();
        let started = Arc::new(tokio::sync::Notify::new());
        let release = Arc::new(tokio::sync::Notify::new());
        let (server_visible, server_started, server_release) =
            (visible.clone(), started.clone(), release.clone());
        let app=axum::Router::new().route("/",axum::routing::post(move |axum::Json(request):axum::Json<Value>| {
            let (visible,started,release,account_b)=(server_visible.clone(),server_started.clone(),server_release.clone(),server_account_b.clone());async move {
                let mut headers=axum::http::HeaderMap::new();
                let data=match request["op"].as_str().unwrap_or_default(){
                    "login"=>{account_b.store(true,Ordering::SeqCst);headers.insert(axum::http::header::SET_COOKIE,axum::http::HeaderValue::from_static("mines_session=account-b; HttpOnly"));json!({"user":{"id":"account-b"}})},
                    "state"=>json!({"me":{"id":if account_b.load(Ordering::SeqCst){"account-b"}else{"account"}},"messages":if visible.load(Ordering::SeqCst){json!([{"id":"m","attachment":{"id":"a","name":"x","mime":"application/octet-stream","size":1}}])}else{json!([])}}),
                    "attachment_file"=>{started.notify_one();release.notified().await;json!({"name":"x","mime":"application/octet-stream","data":"eA=="})},
                    _=>json!({})
                };(headers,axum::Json(json!({"data":data})))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut remote = Remote::new(root.join("session.dpapi")).unwrap();
        remote.endpoint = format!("http://{address}/");
        *remote.cookie.lock().unwrap() = "mines_session=test".into();
        let remote = Arc::new(remote);
        let file = json!({"op":"attachment_file","message":"m"});
        remote.request(json!({"op":"state"})).await.unwrap();
        let r = remote.clone();
        let request = file.clone();
        let transfer = tokio::spawn(async move { r.request(request).await });
        started.notified().await;
        tokio::time::timeout(
            Duration::from_secs(1),
            remote.request(json!({"op":"state"})),
        )
        .await
        .expect("state blocked by attachment HTTP")
        .unwrap();
        release.notify_one();
        transfer.await.unwrap().unwrap();
        assert_eq!(remote.request(file.clone()).await.unwrap()["cached"], true);
        remote.cache.lock().unwrap().clear();
        let r = remote.clone();
        let request = file.clone();
        let transfer = tokio::spawn(async move { r.request(request).await });
        started.notified().await;
        visible.store(false, Ordering::SeqCst);
        tokio::time::timeout(
            Duration::from_secs(1),
            remote.request(json!({"op":"state"})),
        )
        .await
        .unwrap()
        .unwrap();
        release.notify_one();
        assert!(transfer.await.unwrap().is_err());
        assert_eq!(remote.cache.lock().unwrap().info()["files"], 0);
        visible.store(true, Ordering::SeqCst);
        remote.request(json!({"op":"state"})).await.unwrap();
        let r = remote.clone();
        let transfer = tokio::spawn(async move { r.request(file).await });
        started.notified().await;
        tokio::time::timeout(
            Duration::from_secs(1),
            remote.request(json!({"op":"logout"})),
        )
        .await
        .expect("logout blocked by attachment HTTP")
        .unwrap();
        assert!(remote.cache.lock().unwrap().account.is_none());
        remote.request(json!({"op":"login"})).await.unwrap();
        remote.request(json!({"op":"state"})).await.unwrap();
        assert_eq!(
            remote.cookie.lock().unwrap().as_str(),
            "mines_session=account-b"
        );
        assert_eq!(
            remote.cache.lock().unwrap().account.as_deref(),
            Some("account-b")
        );
        release.notify_one();
        assert_eq!(transfer.await.unwrap().unwrap_err(), SESSION_CHANGED);
        assert_eq!(
            remote.cookie.lock().unwrap().as_str(),
            "mines_session=account-b"
        );
        assert_eq!(
            remote.cache.lock().unwrap().account.as_deref(),
            Some("account-b")
        );
        assert_eq!(
            remote.request(json!({"op":"state"})).await.unwrap()["me"]["id"],
            "account-b"
        );
        server.abort();
        let _ = server.await;
        let _ = fs::remove_dir_all(root);
    }
    #[tokio::test]
    #[cfg(windows)]
    async fn attachment_cache_native_http_auth_visibility_and_stale_failure() {
        use std::sync::atomic::{AtomicU32, Ordering};
        let mode = Arc::new(AtomicU32::new(0));
        let calls = Arc::new(AtomicU32::new(0));
        let state_calls = Arc::new(AtomicU32::new(0));
        let server_state_calls = state_calls.clone();
        let server_mode = mode.clone();
        let server_calls = calls.clone();
        let app=axum::Router::new().route("/",axum::routing::post(move |axum::Json(request):axum::Json<Value>| {
            let mode=server_mode.clone();let calls=server_calls.clone();let state_calls=server_state_calls.clone();async move {
                let current=mode.load(Ordering::SeqCst);
                if current==1 {return (axum::http::StatusCode::UNAUTHORIZED,axum::Json(json!({"error":"AUTH_REQUIRED"})));}
                let data=if request["op"]=="state" {state_calls.fetch_add(1,Ordering::SeqCst);json!({"me":{"id":"native-account"},"messages":if current==3 {json!([])} else {json!([{"id":"m","attachment":{"id":"a","name":"x","size":1,"mime":"application/octet-stream","expired":true}},{"id":"b","attachment":{"id":"b-attachment","name":"x","size":1,"mime":"application/octet-stream"}}])}})}else {
                    calls.fetch_add(1,Ordering::SeqCst);
                    if current==5 {return (axum::http::StatusCode::BAD_REQUEST,axum::Json(json!({"error":"ATTACHMENT_EXPIRED"})));}
                    if current==4 {return (axum::http::StatusCode::BAD_REQUEST,axum::Json(json!({"error":"Сообщение не найдено"})));}
                    if current==2 {return (axum::http::StatusCode::FORBIDDEN,axum::Json(json!({"error":"Forbidden"})));}
                    json!({"name":"x","mime":"application/octet-stream","data":"eA=="})
                };(axum::http::StatusCode::OK,axum::Json(json!({"data":data})))
            }
        }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut remote = Remote::new(root.join("session.dpapi")).unwrap();
        remote.endpoint = format!("http://{address}/");
        *remote.cookie.lock().unwrap() = "mines_session=test-only".into();
        let request =
            json!({"op":"attachment_file","message":"m","cached":true,"account":"untrusted"});
        assert!(remote
            .request(request.clone())
            .await
            .unwrap()
            .get("cached")
            .is_none());
        assert_eq!(
            remote.request(request.clone()).await.unwrap()["cached"],
            true
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(state_calls.load(Ordering::SeqCst), 1);
        // Simultaneous views reuse the already accepted native snapshot, not a JS hint.
        let (first, second) = tokio::join!(
            remote.request(request.clone()),
            remote.request(request.clone())
        );
        assert_eq!(first.unwrap()["cached"], true);
        assert_eq!(second.unwrap()["cached"], true);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(state_calls.load(Ordering::SeqCst), 1);
        // Even concurrent stale hits require exactly one refresh under the request gate.
        remote.cache.lock().unwrap().accepted = Some(Instant::now() - Duration::from_secs(6));
        let (first, second) = tokio::join!(
            remote.request(request.clone()),
            remote.request(request.clone())
        );
        assert_eq!(first.unwrap()["cached"], true);
        assert_eq!(second.unwrap()["cached"], true);
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        assert_eq!(state_calls.load(Ordering::SeqCst), 2);
        // A cache miss's HTTP-400 visibility denial must revoke other cached entries.
        mode.store(5, Ordering::SeqCst);
        assert_eq!(
            remote
                .request(json!({"op":"attachment_file","message":"b"}))
                .await
                .unwrap_err(),
            "ATTACHMENT_EXPIRED"
        );
        assert!(remote.cache.lock().unwrap().account.is_some());
        assert_eq!(
            remote.request(request.clone()).await.unwrap()["cached"],
            true
        );
        mode.store(4, Ordering::SeqCst);
        assert_eq!(
            remote
                .request(json!({"op":"attachment_file","message":"b"}))
                .await
                .unwrap_err(),
            "Сообщение не найдено"
        );
        assert!(remote.cache.lock().unwrap().account.is_none());
        mode.store(3, Ordering::SeqCst);
        // No JS state poll: native file access must revalidate and see the hidden snapshot.
        assert!(remote.request(request.clone()).await.is_err());
        assert!(remote.request(request.clone()).await.is_err());
        assert_eq!(remote.cache.lock().unwrap().info()["files"], 0);
        mode.store(0, Ordering::SeqCst);
        remote.request(json!({"op":"state"})).await.unwrap();
        mode.store(2, Ordering::SeqCst);
        assert_eq!(
            remote.request(request.clone()).await.unwrap_err(),
            "Forbidden"
        );
        assert!(remote.cache.lock().unwrap().account.is_none());
        mode.store(0, Ordering::SeqCst);
        remote.request(request.clone()).await.unwrap();
        mode.store(1, Ordering::SeqCst);
        assert_eq!(
            remote
                .request(json!({"op":"attachment_file","message":"b"}))
                .await
                .unwrap_err(),
            "AUTH_REQUIRED"
        );
        assert!(remote.cookie.lock().unwrap().is_empty());
        *remote.cookie.lock().unwrap() = "mines_session=test-only".into();
        mode.store(0, Ordering::SeqCst);
        remote.request(json!({"op":"state"})).await.unwrap();
        remote.cache.lock().unwrap().accepted = Some(Instant::now() - Duration::from_secs(6));
        mode.store(1, Ordering::SeqCst);
        assert_eq!(
            remote.request(request.clone()).await.unwrap_err(),
            "AUTH_REQUIRED"
        );
        assert!(remote.cookie.lock().unwrap().is_empty());
        assert!(remote.cache.lock().unwrap().account.is_none());
        *remote.cookie.lock().unwrap() = "mines_session=test-only".into();
        mode.store(0, Ordering::SeqCst);
        remote.request(json!({"op":"state"})).await.unwrap();
        remote.cache.lock().unwrap().accepted = Some(Instant::now() - Duration::from_secs(6));
        server.abort();
        let _ = server.await;
        assert!(remote
            .request(request)
            .await
            .unwrap_err()
            .starts_with("REMOTE_UNAVAILABLE:"));
        let _ = fs::remove_dir_all(root);
    }
    #[test]
    fn desktop_log_rotates_and_omits_arbitrary_operation_names() {
        let directory = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let client = Remote::new(directory.join("session.dpapi")).unwrap();
        for _ in 0..1200 {
            client.record_failure("private-operation-value", "transport", None);
        }
        for name in ["diagnostics.jsonl", "diagnostics.previous.jsonl"] {
            let bytes = std::fs::read(directory.join(name)).unwrap();
            assert!(bytes.len() <= 64 * 1024);
            let last: Value =
                serde_json::from_str(std::str::from_utf8(&bytes).unwrap().lines().last().unwrap())
                    .unwrap();
            assert_eq!(last["operation"], "unknown");
            assert_eq!(last["category"], "transport");
            assert!(!String::from_utf8(bytes)
                .unwrap()
                .contains("private-operation-value"));
        }
        std::fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn remote_client_starts_without_prior_tls_initialization() {
        let directory = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = directory.join("session.dpapi");
        assert!(Remote::new(path.clone()).is_ok());
        assert!(Remote::new(path).is_ok());
        fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn session_cookie_login_logout() {
        assert_eq!(
            session_cookie("mines_session=abc; Secure; HttpOnly"),
            Some("mines_session=abc".into())
        );
        assert_eq!(
            session_cookie("mines_session=; Max-Age=0"),
            Some("mines_session=".into())
        );
        assert_eq!(session_cookie("other=abc"), None);
    }
}
