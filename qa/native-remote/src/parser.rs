use serde::Serialize;
const MAX_FRAME: usize = 64 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Kind {
    Connected,
    Changed,
    #[serde(rename = "voice-invalidate")]
    VoiceInvalidate,
    Disconnected,
    Unsupported,
    Unauthorized,
}

#[derive(Clone, Serialize)]
pub(crate) struct StateStreamEvent {
    kind: Kind,
}

// Parse bytes, rather than decoded chunks: UTF-8 code points may cross HTTP chunks.
#[derive(Default)]
struct Parser {
    line: Vec<u8>,
    event: String,
    frame_size: usize,
}
impl Parser {
    fn push(&mut self, bytes: &[u8]) -> Result<Vec<Kind>, ()> {
        let mut events = Vec::new();
        for &byte in bytes {
            self.frame_size += 1;
            if self.frame_size > MAX_FRAME {
                return Err(());
            }
            if byte != b'\n' {
                self.line.push(byte);
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| ())?
                .trim_end_matches('\r');
            if line.is_empty() {
                match self.event.as_str() {
                    "ready" => events.push(Kind::Connected),
                    "invalidate" => events.push(Kind::Changed),
                    "voice-invalidate" => events.push(Kind::VoiceInvalidate),
                    _ => {}
                }
                self.event.clear();
                self.frame_size = 0;
            } else if let Some(value) = line.strip_prefix("event:") {
                self.event = value.strip_prefix(' ').unwrap_or(value).to_owned();
            }
            self.line.clear();
        }
        Ok(events)
    }
}


#[test] fn parser_bytewise_voice_and_snapshot_distinct(){let mut p=Parser::default();let mut result=vec![];for byte in b"event: ready\r\ndata: {}\r\n\r\nevent: voice-invalidate\ndata: {}\n\nevent: invalidate\ndata: {}\n\nevent: future\ndata: {}\n\n"{result.extend(p.push(&[*byte]).unwrap());}assert_eq!(result,vec![Kind::Connected,Kind::VoiceInvalidate,Kind::Changed]);assert_eq!(serde_json::to_value(StateStreamEvent{kind:Kind::VoiceInvalidate}).unwrap(),serde_json::json!({"kind":"voice-invalidate"}));}