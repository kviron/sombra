use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    extract::{RawQuery, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use reqwest::{Client, Url};
use tokio::{
    net::TcpListener,
    sync::{oneshot, Semaphore},
};
use tokio_util::sync::CancellationToken;

const ENDPOINT: &str = "https://steamcommunity.com/openid/login";
const IDENTIFIER_SELECT: &str = "http://specs.openid.net/auth/2.0/identifier_select";
const OPENID: &str = "http://specs.openid.net/auth/2.0";
const CALLBACK: &str = "/steam/callback";
const AUTH_ERROR: &str = "Не удалось подтвердить вход через Steam.";
const ATTEMPT_LIMIT: Duration = Duration::from_secs(120);

static ACTIVE: Mutex<Option<(uuid::Uuid, CancellationToken)>> = Mutex::new(None);

struct Attempt(uuid::Uuid);
impl Drop for Attempt {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE.lock() {
            if active.as_ref().is_some_and(|(id, _)| id == &self.0) {
                if let Some((_, cancel)) = active.take() {
                    cancel.cancel();
                }
            }
        }
    }
}

struct Pending {
    host: String,
    state: String,
    return_to: String,
    http: Client,
    result: Mutex<Option<oneshot::Sender<String>>>,
    cancel: CancellationToken,
    verifying: Semaphore,
}

fn request_url(realm: &str, return_to: &str) -> Url {
    let mut url = Url::parse(ENDPOINT).expect("fixed Steam OpenID endpoint");
    url.query_pairs_mut().extend_pairs([
        ("openid.ns", OPENID),
        ("openid.mode", "checkid_setup"),
        ("openid.return_to", return_to),
        ("openid.realm", realm),
        ("openid.claimed_id", IDENTIFIER_SELECT),
        ("openid.identity", IDENTIFIER_SELECT),
    ]);
    url
}

fn assertion(
    query: &str,
    state: &str,
    return_to: &str,
) -> Option<(HashMap<String, String>, String)> {
    if query.len() > 8192 {
        return None;
    }
    let raw = Url::parse("http://127.0.0.1/")
        .ok()?
        .join(&format!("?{query}"))
        .ok()?;
    let mut fields = HashMap::new();
    for (key, value) in raw.query_pairs() {
        if fields.len() >= 24
            || fields
                .insert(key.into_owned(), value.into_owned())
                .is_some()
        {
            return None;
        }
    }
    let get = |key: &str| fields.get(key).map(String::as_str);
    if get("state") != Some(state)
        || get("openid.return_to") != Some(return_to)
        || get("openid.ns") != Some(OPENID)
        || get("openid.mode") != Some("id_res")
        || get("openid.op_endpoint") != Some(ENDPOINT)
        || get("openid.sig")?.is_empty()
    {
        return None;
    }
    let signed: HashSet<_> = get("openid.signed")?.split(',').collect();
    if ![
        "op_endpoint",
        "return_to",
        "response_nonce",
        "assoc_handle",
        "claimed_id",
        "identity",
    ]
    .into_iter()
    .all(|field| {
        signed.contains(field) && get(&format!("openid.{field}")).is_some_and(|v| !v.is_empty())
    }) {
        return None;
    }
    // A verified return_to includes unpredictable state for this two-minute
    // attempt; a response from another or completed attempt cannot be reused.
    let nonce = get("openid.response_nonce")?.as_bytes();
    if !(20..=255).contains(&nonce.len())
        || !nonce[..20].iter().enumerate().all(|(i, b)| match i {
            4 | 7 => *b == b'-',
            10 => *b == b'T',
            13 | 16 => *b == b':',
            19 => *b == b'Z',
            _ => b.is_ascii_digit(),
        })
    {
        return None;
    }
    let claimed = get("openid.claimed_id")?;
    if get("openid.identity") != Some(claimed) {
        return None;
    }
    let id = claimed
        .strip_prefix("https://steamcommunity.com/openid/id/")
        .or_else(|| claimed.strip_prefix("http://steamcommunity.com/openid/id/"))?;
    const INDIVIDUAL: u64 = 76561197960265728;
    if id.len() != 17
        || !id.bytes().all(|b| b.is_ascii_digit())
        || !((INDIVIDUAL + 1)..=(INDIVIDUAL + u32::MAX as u64)).contains(&id.parse::<u64>().ok()?)
    {
        return None;
    }
    let id = id.to_owned();
    fields.retain(|key, _| {
        matches!(
            key.as_str(),
            "openid.ns"
                | "openid.op_endpoint"
                | "openid.claimed_id"
                | "openid.identity"
                | "openid.return_to"
                | "openid.response_nonce"
                | "openid.assoc_handle"
                | "openid.signed"
                | "openid.sig"
        )
    });
    fields.insert("openid.mode".into(), "check_authentication".into());
    Some((fields, id))
}

fn is_valid_response(body: &[u8]) -> bool {
    let Ok(body) = std::str::from_utf8(body) else {
        return false;
    };
    let mut lines = HashMap::new();
    for line in body.lines() {
        let Some((key, value)) = line.split_once(':') else {
            return false;
        };
        if lines.insert(key, value).is_some() {
            return false;
        }
    }
    lines.get("ns") == Some(&OPENID) && lines.get("is_valid") == Some(&"true")
}

async fn verify(client: &Client, fields: HashMap<String, String>) -> Result<bool, reqwest::Error> {
    let mut data = Url::parse(ENDPOINT).expect("fixed Steam OpenID endpoint");
    data.query_pairs_mut().extend_pairs(fields);
    let mut response = client
        .post(ENDPOINT)
        .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(data.query().unwrap_or("").to_owned())
        .send()
        .await?
        .error_for_status()?;
    if !response.status().is_success() {
        return Ok(false);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if body.len() + chunk.len() > 4096 {
            return Ok(false);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(is_valid_response(&body))
}

fn page(status: StatusCode, text: &'static str) -> Response {
    (
        status,
        [
            (header::CACHE_CONTROL, HeaderValue::from_static("no-store")),
            (
                header::REFERRER_POLICY,
                HeaderValue::from_static("no-referrer"),
            ),
            (
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'"),
            ),
            (
                header::X_CONTENT_TYPE_OPTIONS,
                HeaderValue::from_static("nosniff"),
            ),
        ],
        text,
    )
        .into_response()
}

async fn callback(
    State(pending): State<Arc<Pending>>,
    method: Method,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
) -> Response {
    let bad = || {
        page(
            StatusCode::BAD_REQUEST,
            "Вход не подтверждён. Вернитесь в Sombra и повторите попытку.",
        )
    };
    if method != Method::GET {
        return bad();
    }
    let mut hosts = headers.get_all(header::HOST).iter();
    if hosts.next().and_then(|host| host.to_str().ok()) != Some(pending.host.as_str())
        || hosts.next().is_some()
    {
        return bad();
    }
    let Some((fields, steam_id)) =
        query.and_then(|query| assertion(&query, &pending.state, &pending.return_to))
    else {
        return bad();
    };
    let Ok(_permit) = pending.verifying.try_acquire() else {
        return bad();
    };
    let valid = tokio::select! {
        _ = pending.cancel.cancelled() => false,
        value = verify(&pending.http, fields) => matches!(value, Ok(true)),
    };
    if valid {
        let sent = pending
            .result
            .lock()
            .ok()
            .and_then(|mut slot| slot.take())
            .is_some_and(|tx| tx.send(steam_id).is_ok());
        if sent {
            return page(
                StatusCode::OK,
                "Вход подтверждён. Можно закрыть вкладку и вернуться в Sombra.",
            );
        }
    }
    bad()
}

async fn authorize(
    id: uuid::Uuid,
    open: impl FnOnce(Url) -> Result<(), String>,
) -> Result<String, String> {
    let cancel = CancellationToken::new();
    {
        let mut active = ACTIVE.lock().map_err(|_| AUTH_ERROR)?;
        if active.is_some() {
            return Err("Вход в Steam уже открыт.".into());
        }
        *active = Some((id, cancel.clone()));
    }
    let _attempt = Attempt(id);
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .await
        .map_err(|_| AUTH_ERROR)?;
    let host = listener.local_addr().map_err(|_| AUTH_ERROR)?.to_string();
    let realm = format!("http://{host}/");
    let state = uuid::Uuid::new_v4().simple().to_string();
    let return_to = format!("http://{host}{CALLBACK}?state={state}");
    let _ = rustls::crypto::ring::default_provider().install_default();
    let http = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| AUTH_ERROR)?;
    let (result, verified) = oneshot::channel();
    let pending = Arc::new(Pending {
        host,
        state,
        return_to: return_to.clone(),
        http,
        result: Mutex::new(Some(result)),
        cancel: cancel.clone(),
        verifying: Semaphore::new(1),
    });
    let route = Router::new()
        .route(CALLBACK, get(callback))
        .with_state(pending);
    let server_cancel = cancel.clone();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, route)
            .with_graceful_shutdown(server_cancel.cancelled_owned())
            .await;
    });
    // Covers success, cancellation, browser-launch errors and dropped invokes.
    let stop = cancel.clone();
    tokio::spawn(async move {
        stop.cancelled().await;
        let mut server = server;
        if tokio::time::timeout(Duration::from_secs(2), &mut server)
            .await
            .is_err()
        {
            server.abort();
        }
    });
    open(request_url(&realm, &return_to))?;
    let result = tokio::select! {
        _ = cancel.cancelled() => Err("Вход отменён.".into()),
        outcome = tokio::time::timeout(ATTEMPT_LIMIT, verified) => match outcome {
            Ok(Ok(steam_id)) => Ok(steam_id),
            Ok(Err(_)) => Err(AUTH_ERROR.into()),
            Err(_) => Err("Время для входа в Steam истекло. Попробуйте ещё раз.".into())
        }
    };
    cancel.cancel();
    result
}

#[tauri::command]
pub async fn wallpaper_steam_sign_in(
    window: tauri::WebviewWindow,
    attempt: String,
) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    if window.label() != "main" {
        return Err(AUTH_ERROR.into());
    }
    let id = uuid::Uuid::parse_str(&attempt).map_err(|_| AUTH_ERROR)?;
    authorize(id, |url| {
        window
            .opener()
            .open_url(url.as_str(), None::<&str>)
            .map_err(|_| "Не удалось открыть Steam в браузере.".into())
    })
    .await
}

#[tauri::command]
pub fn wallpaper_steam_cancel(window: tauri::WebviewWindow, attempt: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err(AUTH_ERROR.into());
    }
    let id = uuid::Uuid::parse_str(&attempt).map_err(|_| AUTH_ERROR)?;
    if let Some((current, cancel)) = ACTIVE.lock().map_err(|_| AUTH_ERROR)?.as_ref() {
        if current == &id {
            cancel.cancel();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const STATE: &str = "random";
    const RETURN: &str = "http://127.0.0.1:7080/steam/callback?state=random";

    fn sample() -> HashMap<&'static str, &'static str> {
        HashMap::from([
            ("state", STATE),
            ("openid.ns", OPENID),
            ("openid.mode", "id_res"),
            ("openid.return_to", RETURN),
            ("openid.op_endpoint", ENDPOINT),
            (
                "openid.claimed_id",
                "http://steamcommunity.com/openid/id/76561200000000000",
            ),
            (
                "openid.identity",
                "http://steamcommunity.com/openid/id/76561200000000000",
            ),
            (
                "openid.signed",
                "op_endpoint,return_to,response_nonce,assoc_handle,claimed_id,identity",
            ),
            ("openid.response_nonce", "2026-12-19T14:00:00Zopaque"),
            ("openid.assoc_handle", "example"),
            ("openid.sig", "signature"),
        ])
    }

    fn query(fields: HashMap<&str, &str>) -> String {
        let mut url = Url::parse(RETURN).unwrap();
        url.set_query(None);
        url.query_pairs_mut().extend_pairs(fields);
        url.query().unwrap().to_owned()
    }

    #[test]
    fn accepts_canonical_assertion_for_verification() {
        let mut sample = sample();
        sample.insert("unexpected", "not forwarded");
        let (fields, steam_id) = assertion(&query(sample), STATE, RETURN).unwrap();
        assert_eq!(steam_id, "76561200000000000");
        assert_eq!(fields["openid.mode"], "check_authentication");
        assert!(!fields.contains_key("state"));
        assert!(!fields.contains_key("unexpected"));
    }

    #[test]
    fn rejects_wrong_return_provider_identity_nonce_and_duplicate_keys() {
        for (key, value) in [
            ("state", "previous"),
            (
                "openid.return_to",
                "http://127.0.0.1:7081/steam/callback?state=random",
            ),
            (
                "openid.op_endpoint",
                "http://steamcommunity.com/openid/login",
            ),
            (
                "openid.identity",
                "http://steamcommunity.com/openid/id/76561200000000001",
            ),
            ("openid.signed", "op_endpoint,claimed_id,identity"),
            ("openid.response_nonce", "xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"),
        ] {
            let mut fields = sample();
            fields.insert(key, value);
            assert!(assertion(&query(fields), STATE, RETURN).is_none(), "{key}");
        }
        let duplicated = format!("{}&state=random", query(sample()));
        assert!(assertion(&duplicated, STATE, RETURN).is_none());
    }

    #[test]
    fn requires_exact_and_unambiguous_steam_verification() {
        assert!(is_valid_response(
            b"ns:http://specs.openid.net/auth/2.0\nis_valid:true\n"
        ));
        assert!(!is_valid_response(
            b"ns:http://specs.openid.net/auth/2.0\nis_valid:false\n"
        ));
        assert!(!is_valid_response(
            b"ns:http://specs.openid.net/auth/2.0\nis_valid:false\nis_valid:true\n"
        ));
        assert!(!is_valid_response(b"other:is_valid:true\n"));
    }

    #[test]
    fn sends_browser_only_to_valve_and_binds_callback() {
        let url = request_url("http://127.0.0.1:7080/", RETURN);
        assert!(url.as_str().starts_with(ENDPOINT));
        assert_eq!(
            url.query_pairs()
                .find(|(k, _)| k == "openid.return_to")
                .unwrap()
                .1,
            RETURN
        );
    }
}
