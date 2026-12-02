use super::*;

fn days_before_year(year: u64) -> u64 {
    let previous = year - 1;
    previous * 365 + previous / 4 - previous / 100 + previous / 400
}

pub(super) fn valid_birthday(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes
            .iter()
            .enumerate()
            .all(|(index, byte)| index == 4 || index == 7 || byte.is_ascii_digit())
    {
        return false;
    }
    let year = date[..4].parse::<u64>().unwrap();
    let month = date[5..7].parse::<usize>().unwrap();
    let day = date[8..].parse::<u64>().unwrap();
    if year == 0 || !(1..=12).contains(&month) {
        return false;
    }
    let mut month_days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) {
        month_days[1] = 29;
    }
    if day == 0 || day > month_days[month - 1] {
        return false;
    }
    let day_number = days_before_year(year) + month_days[..month - 1].iter().sum::<u64>() + day - 1;
    day_number <= days_before_year(1970) + now() / 86_400
}

impl Backend {
    pub(super) fn set_profile_birthday(
        &mut self,
        request: &Value,
        uid: &str,
    ) -> Result<Value, String> {
        let birthday = request.get("birthday").ok_or("Укажите дату рождения")?;
        if !birthday.is_null() && !birthday.as_str().is_some_and(valid_birthday) {
            return Err("Укажите корректную дату рождения без будущих дат".into());
        }
        let account = self.db["users"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|account| account["id"] == uid)
            .ok_or("AUTH_REQUIRED")?;
        if birthday.is_null() {
            account.as_object_mut().unwrap().remove("birthday");
        } else {
            account["birthday"] = birthday.clone();
        }
        self.save()?;
        Ok(json!({"birthday": birthday}))
    }
}
