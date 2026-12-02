use super::*;

pub(super) const FORBIDDEN: &str = "ADMIN_FORBIDDEN";
const AUDIT: &str = "admin_audit";

pub(super) fn configured_id(name: &str) -> Option<String> {
    let value = std::env::var(name).ok()?;
    uuid::Uuid::parse_str(&value).ok().map(|id| id.to_string())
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
