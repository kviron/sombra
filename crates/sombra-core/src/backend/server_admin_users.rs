use super::*;

pub(super) const OPS: &[&str] = &[
    "admin_list_users",
    "admin_user_details",
    "admin_update_user",
    "admin_set_user_blocked",
    "admin_revoke_user_session",
    "admin_request_password_reset",
];
pub(super) const MAIL_UNAVAILABLE: &str = "ADMIN_MAIL_UNAVAILABLE";
const PAGE_SIZE: usize = 25;

pub(super) fn validated_email(value: &Value) -> Result<String, String> {
    let invalid = "Введите корректную электронную почту";
    let email = value.as_str().ok_or(invalid)?.trim().to_lowercase();
    let (local, domain) = email.split_once('@').ok_or(invalid)?;
    if email.len() > 254
        || local.len() > 64
        || local.split('.').any(|part| {
            part.is_empty()
                || !part.bytes().all(|byte| {
                    byte.is_ascii_alphanumeric() || b"!#$%&'*+-/=?^_`{|}~".contains(&byte)
                })
        })
        || !domain.contains('.')
        || domain.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        })
    {
        return Err(invalid.into());
    }
    Ok(email)
}

fn profile_patch(profile: &Value) -> Result<serde_json::Map<String, Value>, String> {
    let input = profile
        .as_object()
        .filter(|input| !input.is_empty())
        .ok_or("Некорректный профиль")?;
    let mut patch = serde_json::Map::new();
    for (field, value) in input {
        let value = match field.as_str() {
            "name" => {
                let name = value.as_str().map(str::trim).unwrap_or_default();
                if !(2..=32).contains(&name.chars().count()) || name.chars().any(char::is_control) {
                    return Err("Имя: от 2 до 32 символов".into());
                }
                json!(name)
            }
            "email" => json!(validated_email(value)?),
            "bio" => {
                let bio = value
                    .as_str()
                    .filter(|bio| bio.chars().count() <= 190)
                    .ok_or("О себе: до 190 символов")?;
                json!(bio)
            }
            "birthday"
                if value.is_null()
                    || value.as_str().is_some_and(profile_birthday::valid_birthday) =>
            {
                value.clone()
            }
            "birthday" => return Err("Укажите корректную дату рождения без будущих дат".into()),
            _ => return Err("Некорректный профиль".into()),
        };
        patch.insert(field.clone(), value);
    }
    Ok(patch)
}

impl Backend {
    fn admin_public_user(&self, user: &Value) -> Value {
        json!({
            "id": user["id"], "name": user["name"], "email": user["email"],
            "bio": s(user, "bio"), "birthday": user["birthday"],
            "created_at": user["created_at"], "blocked": user["blocked"] == true,
            "superadmin": self.is_superadmin(user)
        })
    }

    fn admin_target(&self, target: &str) -> Result<(usize, &Value), String> {
        self.db["users"]
            .as_array()
            .unwrap()
            .iter()
            .enumerate()
            .find(|(_, user)| user["id"] == target && user["bot"] != true)
            .ok_or("Пользователь не найден".into())
    }

    pub(super) fn admin_password_reset_target(
        &self,
        token: &str,
        user_id: &str,
    ) -> Result<Value, String> {
        self.require_superadmin(token)?;
        let (_, target) = self.admin_target(user_id)?;
        if target["blocked"] == true {
            return Err("Сначала разблокируйте пользователя".into());
        }
        let mut target = self.admin_public_user(target);
        target["email"] = json!(validated_email(&target["email"])?);
        Ok(target)
    }

    pub(super) fn admin_users_action(&mut self, request: &Value) -> Result<Value, String> {
        let token = s(request, "token");
        let actor = self.require_superadmin(token)?;
        let actor_id = s(&actor, "id");
        let operation = s(request, "op");
        if operation == "admin_list_users" {
            let query = match request.get("query") {
                Some(value) => value
                    .as_str()
                    .filter(|value| value.chars().count() <= 254)
                    .ok_or("Некорректный поисковый запрос")?
                    .trim()
                    .to_lowercase(),
                None => String::new(),
            };
            let offset = match request.get("offset") {
                Some(value) => value
                    .as_u64()
                    .and_then(|offset| usize::try_from(offset).ok())
                    .ok_or("Некорректная страница")?,
                None => 0,
            };
            let mut users = self.db["users"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|user| {
                    user["bot"] != true
                        && (query.is_empty()
                            || ["name", "email"]
                                .iter()
                                .any(|field| s(user, field).to_lowercase().contains(&query)))
                })
                .skip(offset)
                .take(PAGE_SIZE + 1)
                .map(|user| self.admin_public_user(user))
                .collect::<Vec<_>>();
            let next_offset = (users.len() > PAGE_SIZE).then(|| offset + PAGE_SIZE);
            let previous_offset = (offset > 0).then(|| offset.saturating_sub(PAGE_SIZE));
            users.truncate(PAGE_SIZE);
            return Ok(
                json!({"users":users,"nextOffset":next_offset,"previousOffset":previous_offset}),
            );
        }

        let target_id = s(request, "user_id");
        let (index, target) = self.admin_target(target_id)?;
        let mut revoked_session = None;
        let action = match operation {
            "admin_user_details" => {
                let timestamp = now();
                let sessions: Vec<_> = self.db["sessions"].as_array().unwrap().iter()
                    .filter(|row| row["user_id"] == target_id && session_active(row, timestamp))
                    .map(|row| json!({"id":row["id"],"device":row["device"],
                        "created_at":row["created_at"],"last_seen":row["last_seen"],"expires_at":row["expires_at"]}))
                    .collect();
                return Ok(json!({"user":self.admin_public_user(target),"sessions":sessions}));
            }
            "admin_update_user" => {
                let patch = profile_patch(&request["profile"])?;
                if let Some(email) = patch.get("email") {
                    if self.db["users"].as_array().unwrap().iter().any(|user| {
                        user["id"] != target_id
                            && s(user, "email").trim().to_lowercase()
                                == email.as_str().unwrap_or_default()
                    }) {
                        return Err("Эта почта уже зарегистрирована".into());
                    }
                }
                let row = &mut self.db["users"][index];
                if patch.get("email").is_some_and(|email| *email != row["email"]) {
                    row["mail_epoch"] = json!(id());
                }
                row.as_object_mut().unwrap().extend(patch);
                operation
            }
            "admin_set_user_blocked" => {
                let blocked = request["blocked"]
                    .as_bool()
                    .ok_or("Укажите состояние блокировки")?;
                if blocked && self.is_superadmin(target) {
                    return Err("Учётную запись суперадмина нельзя заблокировать".into());
                }
                let account = self.db["users"][index].as_object_mut().unwrap();
                account.insert("blocked".into(), json!(blocked));
                if blocked {
                    // A rollback binary must not be able to log in with a blocked password.
                    if let Some(hash) = account.remove("hash") {
                        account.entry("blocked_password_hash").or_insert(hash);
                    }
                    account.insert("mail_epoch".into(), json!(id()));
                    self.db["sessions"]
                        .as_array_mut()
                        .unwrap()
                        .retain(|row| row["user_id"] != target_id);
                    "admin_block_user"
                } else {
                    if let Some(hash) = account.remove("blocked_password_hash") {
                        account.insert("hash".into(), hash);
                    }
                    "admin_unblock_user"
                }
            }
            "admin_revoke_user_session" => {
                let session_id = s(request, "session_id");
                let sessions = self.db["sessions"].as_array_mut().unwrap();
                let index = sessions
                    .iter()
                    .position(|row| row["id"] == session_id && row["user_id"] == target_id)
                    .ok_or("Сессия не найдена")?;
                revoked_session = Some(s(&sessions.remove(index), "token_hash").to_owned());
                operation
            }
            "admin_request_password_reset" => {
                self.admin_password_reset_target(token, target_id)?;
                return Err(MAIL_UNAVAILABLE.into());
            }
            _ => return Err("Неизвестная команда".into()),
        };
        self.record_admin_action(actor_id, action, target_id);
        self.save()?;

        if action == "admin_block_user" {
            self.presence.remove(target_id);
            self.human_typing.remove(target_id);
            self.disconnect_voice_where(|peer| peer["user"] == target_id);
            self.cleanup_calls(now());
        }
        if let Some(session) = revoked_session {
            self.disconnect_voice_where(|peer| peer["session"] == session);
            self.cleanup_calls(now());
        }
        Ok(json!({"ok":true,"user":self.admin_public_user(&self.db["users"][index])}))
    }
}
