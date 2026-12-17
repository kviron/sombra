use super::{now, token_hash};
use base64::{engine::general_purpose::STANDARD, Engine};
use ring::hmac;
use serde_json::{json, Value};

const TURN_LIFETIME_SECONDS: u64 = 12 * 60 * 60;

/// Only P2P joins and explicit refresh requests issue temporary credentials.
pub(super) fn servers(turn_user: Option<&str>) -> (Value, Option<u64>) {
    let servers = static_servers(std::env::var("MINES_ICE_SERVERS").ok().as_deref());
    let Some(uid) = turn_user else {
        return (Value::Array(servers), None);
    };
    let static_count = servers.len();
    let merged = with_turn(
        servers,
        std::env::var("MINES_TURN_URLS").ok().as_deref(),
        std::env::var("MINES_TURN_SECRET").ok().as_deref(),
        &token_hash(uid),
        now(),
    );
    let ttl = (merged.len() > static_count).then_some(TURN_LIFETIME_SECONDS);
    (Value::Array(merged), ttl)
}

fn static_servers(raw: Option<&str>) -> Vec<Value> {
    let mut servers = raw
        .and_then(|raw| serde_json::from_str::<Vec<Value>>(raw).ok())
        .unwrap_or_default();
    servers.retain_mut(|server| {
        let authenticated = ["username", "credential"]
            .iter()
            .all(|key| server[*key].as_str().is_some_and(|s| !s.trim().is_empty()));
        let usable = |url: &str| {
            url.strip_prefix("stun:").is_some_and(valid_endpoint)
                || (authenticated && valid_turn_url(url))
        };
        match server.get_mut("urls") {
            Some(Value::String(url)) => usable(url),
            Some(Value::Array(urls)) => {
                urls.retain(|url| url.as_str().is_some_and(usable));
                !urls.is_empty()
            }
            _ => false,
        }
    });
    servers
}

fn with_turn(
    mut servers: Vec<Value>,
    turn_urls: Option<&str>,
    secret: Option<&str>,
    subject: &str,
    timestamp: u64,
) -> Vec<Value> {
    let Some(secret) = secret.filter(|s| !s.trim().is_empty()) else {
        return servers;
    };
    let Some(mut urls) = turn_urls.and_then(|s| serde_json::from_str::<Vec<Value>>(s).ok()) else {
        return servers;
    };
    // A single invalid URI can prevent RTCPeerConnection construction.
    urls.retain(|url| url.as_str().is_some_and(valid_turn_url));
    if urls.is_empty() {
        return servers;
    }

    // coturn REST API signs the expiring username with HMAC-SHA1 and standard Base64.
    let username = format!("{}:{subject}", timestamp + TURN_LIFETIME_SECONDS);
    let key = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret.as_bytes());
    let credential = STANDARD.encode(hmac::sign(&key, username.as_bytes()).as_ref());
    servers.push(json!({"urls": urls, "username": username, "credential": credential}));
    servers
}

fn valid_turn_url(url: &str) -> bool {
    let Some(address) = url
        .strip_prefix("turn:")
        .or_else(|| url.strip_prefix("turns:"))
    else {
        return false;
    };
    let endpoint = match address.split_once('?') {
        Some((host, "transport=udp" | "transport=tcp")) => host,
        Some(_) => return false,
        None => address,
    };
    valid_endpoint(endpoint)
}

fn valid_endpoint(endpoint: &str) -> bool {
    if let Some(v6) = endpoint.strip_prefix('[') {
        let Some((host, tail)) = v6.split_once(']') else {
            return false;
        };
        return host.parse::<std::net::Ipv6Addr>().is_ok()
            && (tail.is_empty() || tail.strip_prefix(':').is_some_and(valid_port));
    }
    let host = match endpoint.split_once(':') {
        Some((host, port)) if valid_port(port) => host,
        Some(_) => return false,
        None => endpoint,
    };
    !host.is_empty()
        && host
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

fn valid_port(port: &str) -> bool {
    port.bytes().all(|c| c.is_ascii_digit()) && port.parse::<u16>().is_ok_and(|n| n > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_configuration_keeps_only_usable_routes() {
        let raw = r#"[
            null, {}, {"urls":[]}, {"urls":"turn:relay.test"},
            {"urls":"stun:host:99999"}, {"urls":"stun:host?transport=tcp"},
            {"urls":["stun:[::1]:3478",null,"turn:host","https://bad"]},
            {"urls":"turns:host:5349","username":"user","credential":"pass"}
        ]"#;
        let servers = static_servers(Some(raw));
        assert_eq!(
            servers,
            vec![
                json!({"urls":["stun:[::1]:3478"]}),
                json!({"urls":"turns:host:5349","username":"user","credential":"pass"})
            ]
        );
    }

    #[test]
    fn broken_static_entries_do_not_prevent_dynamic_turn() {
        let servers = static_servers(Some(r#"[{"urls":[]}]"#));
        let result = with_turn(
            servers,
            Some(r#"[null,"turn:relay.test"]"#),
            Some("secret"),
            "user",
            0,
        );
        assert_eq!(result.len(), 1);
        assert_eq!(result[0]["urls"], json!(["turn:relay.test"]));
    }
    #[test]
    fn authenticated_turn_uses_expiring_credentials_and_keeps_static_ice() {
        let configured = vec![json!({"urls":"stun:example.test:3478"})];
        let relay =
            r#"["turn:example.test:3478?transport=udp","turn:example.test:3478?transport=tcp"]"#;
        let merged = with_turn(
            configured.clone(),
            Some(relay),
            Some("test-secret"),
            "fixture",
            1_700_000_000,
        );
        assert_eq!(merged[0], configured[0]);
        assert_eq!(merged[1]["username"], "1700043200:fixture");
        assert_eq!(merged[1]["credential"], "AzZu1XjeI2CBkBqGhUWUMdtthMI=");
        assert_eq!(
            merged[1]["urls"],
            serde_json::from_str::<Value>(relay).unwrap()
        );
        assert_eq!(
            with_turn(configured.clone(), Some(relay), None, "fixture", 0),
            configured
        );
        assert_eq!(
            with_turn(
                configured.clone(),
                Some(r#"["https://example.test"]"#),
                Some("test-secret"),
                "fixture",
                0
            ),
            configured
        );
    }

    #[test]
    fn malformed_relays_do_not_disable_the_remaining_routes() {
        let urls = r#"["turn:", "turn://example.test", "turn:host:65536", "turn:host?transport=http", "turns:[::1]:5349?transport=tcp", "turn:example.test"]"#;
        let result = with_turn(vec![], Some(urls), Some("test-secret"), "fixture", 0);
        assert_eq!(
            result[0]["urls"],
            json!(["turns:[::1]:5349?transport=tcp", "turn:example.test"])
        );
    }

    #[test]
    fn missing_configuration_does_not_issue_credentials() {
        let configured = vec![json!({"urls":"stun:example.test:3478"})];
        for (urls, secret) in [
            (None, "test-secret"),
            (Some("bad json"), "test-secret"),
            (Some("[]"), "test-secret"),
            (Some(r#"["turn:host"]"#), " "),
        ] {
            assert_eq!(
                with_turn(configured.clone(), urls, Some(secret), "fixture", 0),
                configured
            );
        }
    }
}
