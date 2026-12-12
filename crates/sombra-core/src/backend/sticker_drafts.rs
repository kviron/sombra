use super::*;
use base64::engine::general_purpose::STANDARD;
use image::{codecs::webp::WebPEncoder, ExtendedColorType, ImageFormat, ImageReader};
use std::io::Cursor;

pub(super) const CREATE: &str = "create_sticker_draft";
pub(super) const GET: &str = "get_sticker_draft";
pub(super) const APPLY: &str = "apply_sticker_draft";
pub(super) const CLAIM: &str = "bot_claim_sticker_draft";
pub(super) const AUTHORIZE: &str = "bot_authorize_sticker_draft";
pub(super) const FINISH: &str = "bot_finish_sticker_draft";

pub(super) fn direct_sticker_prompt(prompt: &str) -> Option<&str> {
    let remaining = prompt.trim().strip_prefix("/direct")?;
    (remaining.is_empty() || remaining.starts_with(char::is_whitespace)).then(|| remaining.trim())
}

const INVALID: &str = "STICKER_DRAFT_INVALID";
const INVALID_TRANSPARENCY: &str = "STICKER_DRAFT_INVALID_TRANSPARENCY";
const MISSING: &str = "STICKER_DRAFT_NOT_FOUND";
const FORBIDDEN: &str = "STICKER_DRAFT_FORBIDDEN";
const MAX_GENERATED: usize = 4;
const MAX_CONTEXT_IMAGES: usize = 8;
const DEADLINE_SECONDS: u64 = 180;
const RETENTION_SECONDS: u64 = 1800;

pub(super) struct Drafts {
    pub(super) bot_id: Option<String>,
    items: Vec<Draft>,
}

impl Default for Drafts {
    fn default() -> Self {
        Self {
            bot_id: std::env::var("SOMBRA_STICKER_BOT_ID")
                .ok()
                .filter(|id| !id.is_empty()),
            items: Vec::new(),
        }
    }
}

struct Draft {
    id: String,
    owner: String,
    session: String,
    pack_id: Option<String>,
    name: String,
    prompt: String,
    references: Vec<String>,
    previous: Option<String>,
    created: u64,
    lease: Option<(String, String)>,
    outcome: Outcome,
}

enum Outcome {
    Pending,
    Ready { text: String, images: Vec<String> },
    Applied,
    Failed,
}

impl Draft {
    fn status(&self, at: u64) -> &'static str {
        match self.outcome {
            Outcome::Pending if at >= self.created + DEADLINE_SECONDS => "failed",
            Outcome::Pending if self.lease.is_some() => "running",
            Outcome::Pending => "queued",
            Outcome::Ready { .. } => "ready",
            Outcome::Applied => "applied",
            Outcome::Failed => "failed",
        }
    }

    fn result(&self, at: u64) -> Value {
        let mut data = json!({"id":self.id,"status":self.status(at)});
        if let Outcome::Ready { text, images } = &self.outcome {
            data["text"] = json!(text);
            data["images"] = json!(images);
        }
        data
    }
}

pub(super) fn output_image(data: &str) -> Result<String, String> {
    let encoded = data.strip_prefix("data:image/png;base64,").ok_or(INVALID)?;
    if encoded.len() > 13 * 1024 * 1024 {
        return Err(INVALID.into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| INVALID)?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(2048);
    limits.max_image_height = Some(2048);
    limits.max_alloc = Some(24 * 1024 * 1024);
    reader.limits(limits);
    let image = reader.decode().map_err(|_| INVALID)?;
    let mut has_valid_candidate = false;
    for side in [512, 384, 256] {
        let resized = image.thumbnail(side, side).into_rgba8();
        let has_visible_pixels = resized.pixels().any(|pixel| pixel[3] > 0);
        let has_transparent_background = resized
            .pixels()
            .filter(|pixel| pixel[3] == 0)
            .take(2)
            .count()
            == 2;
        if !has_visible_pixels || !has_transparent_background {
            continue;
        }
        has_valid_candidate = true;
        let mut output = Vec::new();
        WebPEncoder::new_lossless(&mut output)
            .encode(
                resized.as_raw(),
                resized.width(),
                resized.height(),
                ExtendedColorType::Rgba8,
            )
            .map_err(|_| INVALID)?;
        if output.len() <= 256 * 1024 {
            return Ok(format!(
                "data:image/webp;base64,{}",
                STANDARD.encode(output)
            ));
        }
    }
    if has_valid_candidate {
        Err(INVALID.into())
    } else {
        Err(INVALID_TRANSPARENCY.into())
    }
}

impl Backend {
    pub(super) fn sticker_draft_bot(&self, bot: &Value) -> bool {
        bot["enabled"] == true
            && bot["legacy"] != true
            && self
                .sticker_drafts
                .bot_id
                .as_deref()
                .is_some_and(|id| bot["id"] == id)
    }

    pub(super) fn sticker_drafts_supported(&self) -> bool {
        arr(&self.db["bots"])
            .iter()
            .any(|bot| self.sticker_draft_bot(bot))
    }

    fn sticker_draft_pack(&self, owner: &str, pack_id: &str) -> Vec<&Value> {
        self.db["stickers"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| {
                item["owner"] == owner
                    && item["archived"] != true
                    && sticker_catalog::sticker_pack_id(item).as_deref() == Some(pack_id)
            })
            .collect()
    }

    fn sticker_draft_access_current(&self, draft: &Draft, at: u64) -> bool {
        arr(&self.db["sessions"]).iter().any(|session| {
            session["user_id"] == draft.owner
                && session["token_hash"] == draft.session
                && session_active(session, at)
        }) && draft
            .pack_id
            .as_deref()
            .is_none_or(|id| !self.sticker_draft_pack(&draft.owner, id).is_empty())
    }

    fn prune_sticker_drafts(&mut self, at: u64) {
        self.sticker_drafts
            .items
            .retain(|draft| draft.created + RETENTION_SECONDS > at);
        for index in 0..self.sticker_drafts.items.len() {
            let draft = &self.sticker_drafts.items[index];
            if matches!(draft.outcome, Outcome::Pending)
                && (draft.status(at) == "failed" || !self.sticker_draft_access_current(draft, at))
            {
                let draft = &mut self.sticker_drafts.items[index];
                draft.references.clear();
                draft.lease = None;
                draft.outcome = Outcome::Failed;
            }
        }
    }

    pub(super) fn sticker_draft_human(&mut self, request: &Value) -> Result<Value, String> {
        if !s(request, "bot_token").is_empty() {
            return Err("AUTH_REQUIRED".into());
        }
        let user = self.authenticate(s(request, "token"))?;
        let owner = s(&user, "id");
        let at = now();
        if request["op"] == CREATE {
            if !self.sticker_drafts_supported() {
                return Err("STICKER_DRAFT_DISABLED".into());
            }
            let prompt = s(request, "prompt").trim();
            if prompt.is_empty() || prompt.chars().count() > 2000 {
                return Err(INVALID.into());
            }
            let pack_id = match &request["packId"] {
                Value::Null => None,
                Value::String(id) if !id.is_empty() && id.len() <= 64 => Some(id.as_str()),
                _ => return Err(INVALID.into()),
            };
            if direct_sticker_prompt(prompt) == Some("") {
                return Err("Напишите описание после /direct".into());
            }
            let name = match pack_id {
                Some(id) => self
                    .sticker_draft_pack(owner, id)
                    .first()
                    .map(|first| s(first, "pack"))
                    .ok_or(MISSING)?,
                None => {
                    let name = s(request, "name").trim();
                    if name.is_empty()
                        || name.chars().count() > 60
                        || name.chars().any(char::is_control)
                    {
                        return Err(INVALID.into());
                    }
                    if self
                        .personal_pack_id(owner, name)
                        .is_some_and(|id| !self.sticker_draft_pack(owner, &id).is_empty())
                    {
                        return Err("STICKER_DRAFT_PACK_EXISTS".into());
                    }
                    name
                }
            };
            let name = name.to_owned();
            let references = request["references"]
                .as_array()
                .filter(|items| items.len() <= 3)
                .ok_or(INVALID)?
                .iter()
                .map(|item| {
                    let image = item.as_str().ok_or(INVALID)?;
                    validate_sticker(image).map_err(|_| INVALID)?;
                    Ok::<String, &str>(image.to_owned())
                })
                .collect::<Result<Vec<_>, _>>()?;
            self.prune_sticker_drafts(at);
            let items = &mut self.sticker_drafts.items;
            if items.len() >= 48
                || items.iter().filter(|d| d.owner == owner).count() >= 8
                || items
                    .iter()
                    .any(|d| d.owner == owner && matches!(d.status(at), "queued" | "running"))
            {
                return Err("STICKER_DRAFT_BUSY".into());
            }
            let previous = request["previous"].as_str().and_then(|id| {
                items
                    .iter()
                    .find(|d| {
                        d.id == id
                            && d.owner == owner
                            && d.pack_id.as_deref() == pack_id
                            && d.name == name
                    })
                    .filter(|d| matches!(d.outcome, Outcome::Ready { .. }))
                    .map(|d| d.id.clone())
            });
            let draft = Draft {
                id: id(),
                owner: owner.to_owned(),
                session: token_hash(s(request, "token")),
                pack_id: pack_id.map(str::to_owned),
                name,
                prompt: prompt.to_owned(),
                references,
                previous,
                created: at,
                lease: None,
                outcome: Outcome::Pending,
            };
            let data = draft.result(at);
            items.push(draft);
            return Ok(data);
        }

        let position = self
            .sticker_drafts
            .items
            .iter()
            .position(|d| {
                request["id"] == d.id && d.owner == owner && d.created + RETENTION_SECONDS > at
            })
            .ok_or(MISSING)?;
        let draft = &self.sticker_drafts.items[position];
        if request["op"] == GET || matches!(draft.outcome, Outcome::Applied) {
            return Ok(draft.result(at));
        }
        let Outcome::Ready { images, .. } = &draft.outcome else {
            return Err(INVALID.into());
        };
        let name = if let Some(pack_id) = &draft.pack_id {
            self.sticker_draft_pack(owner, pack_id)
                .first()
                .map(|item| s(item, "pack"))
                .ok_or(MISSING)?
        } else {
            if self
                .personal_pack_id(owner, &draft.name)
                .is_some_and(|id| !self.sticker_draft_pack(owner, &id).is_empty())
            {
                return Err("STICKER_DRAFT_PACK_EXISTS".into());
            }
            &draft.name
        };
        let title: String = draft
            .prompt
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .chars()
            .take(36)
            .collect();
        let stickers: Vec<Value> = images.iter().enumerate().map(|(index, image)| {
            json!({"name": if images.len() == 1 { title.clone() } else { format!("{} {}", title, index + 1) },"image":image})
        }).collect();
        let name = name.to_owned();
        self.import_sticker_pack(&json!({"pack":name,"stickers":stickers}), owner)?;
        let draft = &mut self.sticker_drafts.items[position];
        draft.outcome = Outcome::Applied;
        Ok(draft.result(at))
    }

    pub(super) fn sticker_draft_worker(
        &mut self,
        request: &Value,
        bot: &Value,
    ) -> Result<Value, String> {
        if !self.sticker_draft_bot(bot) {
            return Err(FORBIDDEN.into());
        }
        let at = now();
        let bot_hash = s(bot, "token_hash");
        if request["op"] == CLAIM {
            self.prune_sticker_drafts(at);
            // The one configured worker owns only one lease at a time.
            if self
                .sticker_drafts
                .items
                .iter()
                .any(|d| d.status(at) == "running")
            {
                return Ok(json!({"draft":null}));
            }
            let Some(position) = self
                .sticker_drafts
                .items
                .iter()
                .position(|draft| {
                    draft.status(at) == "queued"
                        && (request["supportsDirect"] == true || direct_sticker_prompt(&draft.prompt).is_none())
                })
            else {
                return Ok(json!({"draft":null}));
            };
            let draft = &self.sticker_drafts.items[position];
            if let Some(prompt) = direct_sticker_prompt(&draft.prompt) {
                let lease = id();
                let data = json!({"draft":{
                    "id":draft.id, "owner":draft.owner, "lease":lease, "prompt":draft.prompt,
                    "directPrompt":prompt, "references":draft.references
                }});
                self.sticker_drafts.items[position].lease =
                    Some((token_hash(&lease), bot_hash.to_owned()));
                return Ok(data);
            }
            let mut references = draft.references.clone();
            let previous = draft
                .previous
                .as_ref()
                .and_then(|id| self.sticker_drafts.items.iter().find(|d| &d.id == id));
            let (previous_prompt, previous_answer) = previous.map_or(("", ""), |d| {
                if let Outcome::Ready { text, images } = &d.outcome {
                    if references.is_empty() {
                        references.extend(images.first().cloned());
                    }
                    (&d.prompt, text)
                } else {
                    ("", "")
                }
            });
            let explicit_refs = references.len();
            let mut items = Vec::new();
            let mut name = draft.name.as_str();
            if let Some(pack_id) = &draft.pack_id {
                for item in self.sticker_draft_pack(&draft.owner, pack_id) {
                    name = s(item, "pack");
                    let mut entry = json!({"name":item["name"],"keywords":item["keywords"]});
                    if references.len() < MAX_CONTEXT_IMAGES {
                        if let Ok(image) = self.sticker_image(item) {
                            if validate_sticker(&image).is_ok() {
                                entry["imageIndex"] = json!(references.len());
                                references.push(image);
                            }
                        }
                    }
                    items.push(entry);
                }
            }
            let lease = id();
            let data = json!({"draft":{"id":draft.id,"owner":draft.owner,"lease":lease,"prompt":draft.prompt,
                "references":references,"explicitReferences":explicit_refs,"previousPrompt":previous_prompt,"previousAnswer":previous_answer,
                "pack":{"name":name,"items":items}}});
            self.sticker_drafts.items[position].lease =
                Some((token_hash(&lease), bot_hash.to_owned()));
            return Ok(data);
        }

        let position = self
            .sticker_drafts
            .items
            .iter()
            .position(|draft| {
                request["id"] == draft.id
                    && draft.status(at) == "running"
                    && draft.lease.as_ref().is_some_and(|(hash, worker)| {
                        s(request, "lease").len() == 36
                            && *hash == token_hash(s(request, "lease"))
                            && worker == bot_hash
                    })
                    && self.sticker_draft_access_current(draft, at)
            })
            .ok_or(FORBIDDEN)?;
        if request["op"] == AUTHORIZE {
            return Ok(json!({"ok":true}));
        }
        let outcome = if request["error"] == true {
            Outcome::Failed
        } else {
            let text = s(request, "text");
            if text.trim().is_empty() || text.chars().count() > 2000 {
                return Err(INVALID.into());
            }
            let images = request["images"]
                .as_array()
                .filter(|images| images.len() <= MAX_GENERATED)
                .ok_or(INVALID)?
                .iter()
                .map(|image| output_image(image.as_str().ok_or(INVALID)?))
                .collect::<Result<Vec<_>, _>>()?;
            Outcome::Ready {
                text: text.to_owned(),
                images,
            }
        };
        let draft = &mut self.sticker_drafts.items[position];
        draft.references.clear();
        draft.lease = None;
        draft.outcome = outcome;
        Ok(json!({"status":draft.status(at)}))
    }
}

#[cfg(test)]
mod output_image_tests {
    use super::*;
    use image::{codecs::png::PngEncoder, ImageEncoder, Rgba, RgbaImage};

    fn png(image: &RgbaImage) -> String {
        let mut bytes = Vec::new();
        PngEncoder::new(&mut bytes)
            .write_image(
                image.as_raw(),
                image.width(),
                image.height(),
                ExtendedColorType::Rgba8,
            )
            .unwrap();
        format!("data:image/png;base64,{}", STANDARD.encode(bytes))
    }

    #[test]
    fn sticker_output_rejects_opaque_and_empty_images() {
        for alpha in [0, 255] {
            let image = RgbaImage::from_pixel(32, 32, Rgba([10, 20, 30, alpha]));
            assert_eq!(
                output_image(&png(&image)).unwrap_err(),
                INVALID_TRANSPARENCY
            );
        }
        let mut image = RgbaImage::from_pixel(32, 32, Rgba([10, 20, 30, 255]));
        image.put_pixel(0, 0, Rgba([10, 20, 30, 0]));
        assert_eq!(output_image(&png(&image)).unwrap_err(), INVALID_TRANSPARENCY);
    }

    #[test]
    fn sticker_output_preserves_alpha_after_resizing() {
        let mut image = RgbaImage::from_pixel(640, 640, Rgba([10, 20, 30, 0]));
        for y in 128..512 {
            for x in 128..512 {
                image.put_pixel(x, y, Rgba([10, 20, 30, 255]));
            }
        }
        let result = output_image(&png(&image)).unwrap();
        let data = result.strip_prefix("data:image/webp;base64,").unwrap();
        let image = image::load_from_memory(&STANDARD.decode(data).unwrap())
            .unwrap()
            .into_rgba8();
        assert_eq!(image.dimensions(), (512, 512));
        assert_eq!(image.get_pixel(0, 0)[3], 0);
        assert_eq!(image.get_pixel(256, 256)[3], 255);
    }
}
