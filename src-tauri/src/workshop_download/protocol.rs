#[derive(serde::Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Event {
    Preparing,
    SessionNotSaved,
    Qr { rows: Vec<String> },
    Downloading { percent: Option<u8> },
}

// DepotDownloader 3.4.0/QRCoder 1.6 draws two blocks (or two spaces)
// per module, including a quiet zone. Only those cells go to the local UI;
// never expose arbitrary subprocess messages, filenames, account names or URLs.
#[cfg(any(test, all(windows, target_arch = "x86_64")))]
fn qr_row(line: &[u8]) -> Option<String> {
    if !(58..=740).contains(&line.len()) {
        return None;
    }
    let mut row = String::new();
    let mut rest = line;
    while !rest.is_empty() {
        let (cell, len) = if rest.starts_with(b"  ") {
            ('0', 2)
        } else if rest.starts_with("██".as_bytes()) {
            ('1', 6)
        } else if rest.starts_with(&[0xdb, 0xdb]) {
            // OEM Windows encodings can use DB for a full block.
            ('1', 2)
        } else {
            return None;
        };
        row.push(cell);
        rest = &rest[len..];
    }
    (row.len() >= 29 && row.len() <= 105 && (row.len() - 29) % 4 == 0).then_some(row)
}

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
#[derive(Default)]
pub(super) struct Output {
    rows: Option<Vec<String>>,
    downloading: bool,
    pub(super) completed: bool,
    percent: Option<u8>,
}

#[cfg(any(test, all(windows, target_arch = "x86_64")))]
impl Output {
    pub(super) fn line(&mut self, line: &[u8]) -> Option<Event> {
        if line == b"Use the Steam Mobile App to sign in with this QR code:" {
            self.rows = Some(Vec::new());
            return None;
        }
        if let Some(mut rows) = self.rows.take() {
            if let Some(row) = qr_row(line) {
                let width = row.len();
                if rows.first().is_none_or(|first| first.len() == width) {
                    rows.push(row);
                    if rows.len() == width {
                        return Some(Event::Qr { rows });
                    }
                    self.rows = Some(rows);
                    return None;
                }
            }
        }
        if line == b"SOMBRA_SESSION_NOT_SAVED" {
            return Some(Event::SessionNotSaved);
        }
        let line = std::str::from_utf8(line).ok()?.trim();
        if line.starts_with("Total downloaded:") || line.starts_with("Download complete:") {
            self.completed = true;
        }
        if let Some(number) = line.split_once('%').map(|x| x.0).and_then(|n| n.parse::<f32>().ok()) {
            if number.is_finite() && (0.0..=100.0).contains(&number) {
                let percent = Some(number.floor() as u8);
                if self.percent == percent {
                    return None;
                }
                self.percent = percent;
                self.downloading = true;
                return Some(Event::Downloading { percent });
            }
        }
        if !self.downloading && (line.starts_with("Processing depot ") || line.starts_with("Downloading ")) {
            self.downloading = true;
            return Some(Event::Downloading { percent: None });
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_qr_cells_and_progress_are_forwarded() {
        let mut output = Output::default();
        assert!(output.line(b"account login: never send me").is_none());
        assert!(matches!(output.line(b"SOMBRA_SESSION_NOT_SAVED"), Some(Event::SessionNotSaved)));
        assert!(output.line(b"SOMBRA_SESSION_NOT_SAVED arbitrary details").is_none());
        assert!(output.line(b"Use the Steam Mobile App to sign in with this QR code:").is_none());
        let row = format!("{}{}", "  ".repeat(20), "██".repeat(9));
        for _ in 0..28 {
            assert!(output.line(row.as_bytes()).is_none());
        }
        let Some(Event::Qr { rows }) = output.line(row.as_bytes()) else { panic!("missing QR") };
        assert_eq!(rows, vec![format!("{}{}", "0".repeat(20), "1".repeat(9)); 29]);
        assert!(matches!(output.line(b"22.90% private path/account"), Some(Event::Downloading { percent: Some(22) })));
        assert!(output.line(b"22.99% duplicate").is_none());
        assert!(!output.completed);
        output.line(b"Total downloaded: 22 bytes (28 bytes uncompressed) from 1 depots");
        assert!(output.completed);
    }

    #[test]
    fn accepts_oem_blocks_and_rejects_text_or_overlong_rows() {
        assert_eq!(qr_row(&[0xdb; 58]), Some("1".repeat(29)));
        assert!(qr_row(&[b'X'; 58]).is_none());
        assert!(qr_row(&[b' '; 750]).is_none());
    }
}
