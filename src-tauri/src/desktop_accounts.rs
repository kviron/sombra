use crate::{attachment_cache, session_storage};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MAX_FILE: usize = 16 * 1024 * 1024;
const STORAGE_ERROR: &str = "Не удалось открыть хранилище аккаунтов Windows.";

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct Account {
    pub id: String,
    name: String,
    username: Option<String>,
    avatar: Option<String>,
    pub email: Option<String>,
    pub cookie: String,
}

impl Account {
    pub fn from_response(
        data: &Value,
        cookie: String,
        email: Option<&str>,
    ) -> Result<Self, String> {
        let user = &data["user"];
        let id = user["id"]
            .as_str()
            .filter(|value| !value.is_empty() && value.len() <= 128)
            .ok_or("Сервер не подтвердил аккаунт.")?;
        let optional = |value: &Value| {
            value
                .as_str()
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
        };
        Ok(Self {
            id: id.into(),
            name: user["name"]
                .as_str()
                .filter(|name| !name.is_empty())
                .unwrap_or(id)
                .into(),
            username: optional(&user["username"]),
            avatar: optional(&user["avatar"]).filter(|text| text.len() <= 512 * 1024),
            email: optional(&data["email"]).or_else(|| email.map(str::to_owned)),
            cookie,
        })
    }

    fn public(&self) -> Value {
        json!({
            "id":self.id,"name":self.name,"username":self.username,
            "avatar":self.avatar,"email":self.email,"expired":self.cookie.is_empty()
        })
    }
}

fn path(legacy: &Path, endpoint: &str) -> PathBuf {
    let digest = ring::digest::digest(&ring::digest::SHA256, endpoint.as_bytes());
    let hex: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    legacy.with_file_name(format!("accounts-{hex}.dpapi"))
}

pub(crate) fn load(legacy: &Path, endpoint: &str) -> Result<Option<Vec<Account>>, String> {
    let path = path(legacy, endpoint);
    if !path.exists() {
        return Ok(None);
    }
    let encrypted = attachment_cache::bounded_read(&path, MAX_FILE).ok_or(STORAGE_ERROR)?;
    let decrypted = session_storage::crypt(&encrypted, false)?;
    serde_json::from_slice(&decrypted)
        .map(Some)
        .map_err(|_| STORAGE_ERROR.into())
}

pub(crate) fn save(legacy: &Path, endpoint: &str, accounts: &[Account]) -> Result<(), String> {
    let plain = serde_json::to_vec(accounts).map_err(|_| STORAGE_ERROR)?;
    let encrypted = session_storage::crypt(&plain, true)?;
    if encrypted.len() > MAX_FILE {
        return Err(STORAGE_ERROR.into());
    }
    attachment_cache::atomic(&path(legacy, endpoint), &encrypted)
        .map_err(|_| "Не удалось сохранить аккаунты Windows.".into())
}

pub(crate) fn insert(accounts: &mut Vec<Account>, account: Account) {
    if let Some(index) = accounts.iter().position(|saved| saved.id == account.id) {
        accounts[index] = account;
    } else {
        accounts.push(account);
    }
}

pub(crate) fn summary(accounts: &[Account], active: Option<&str>) -> Value {
    json!({"accounts":accounts.iter().map(Account::public).collect::<Vec<_>>(), "activeId":active})
}
