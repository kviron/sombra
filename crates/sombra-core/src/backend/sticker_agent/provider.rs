use super::{s, Tools};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{io::Cursor, time::Duration};

const SKILL: &str = include_str!("skill.md");
const MAX_DRAFTS: usize = 20;
const MAX_INSPECTED_REFERENCES: usize = 30;

#[derive(Clone)]
pub(in crate::backend) enum Provider {
    #[cfg(debug_assertions)]
    Fixture,
    OpenAi {
        client: reqwest::Client,
        key: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Draft {
    name: String,
    keywords: Vec<String>,
    prompt: String,
    #[serde(default)]
    references: Vec<String>,
    target_id: Option<String>,
}

impl Provider {
    pub(in crate::backend) fn configured() -> Result<Option<Self>, String> {
        #[cfg(debug_assertions)]
        if std::env::var("SOMBRA_STICKER_AGENT_FIXTURE").as_deref() == Ok("1") {
            return Ok(Some(Self::Fixture));
        }
        let Ok(key) = std::env::var("SOMBRA_STICKER_OPENAI_API_KEY") else {
            return Ok(None);
        };
        if key.trim().is_empty() {
            return Ok(None);
        }
        let _ = rustls::crypto::ring::default_provider().install_default();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(180))
            .build()
            .map_err(|_| "Не удалось настроить генератор стикеров")?;
        Ok(Some(Self::OpenAi { client, key }))
    }

    async fn response(&self, tools: &Tools, mut body: Value) -> Result<Value, String> {
        tools.authorize_request()?;
        let (client, key) = match self {
            Self::OpenAi { client, key } => (client, key),
            #[cfg(debug_assertions)]
            Self::Fixture => unreachable!(),
        };
        body["safety_identifier"] =
            json!(super::token_hash(&format!("sticker-agent:{}", tools.user)));
        body["store"] = json!(false);
        let response = client
            .post("https://api.openai.com/v1/responses")
            .bearer_auth(key)
            .json(&body)
            .send()
            .await
            .map_err(|_| "Генератор стикеров временно недоступен")?;
        if !response.status().is_success() {
            return Err(format!(
                "Генератор стикеров вернул HTTP {}",
                response.status().as_u16()
            ));
        }
        response
            .json()
            .await
            .map_err(|_| "Некорректный ответ генератора".into())
    }

    pub(super) async fn run(
        &self,
        tools: &Tools,
        mut history: Vec<Value>,
        references: Vec<String>,
    ) -> Result<(String, Vec<Value>), String> {
        #[cfg(debug_assertions)]
        if matches!(self, Self::Fixture) {
            return self.fixture(tools, &history).await;
        }
        let definitions = json!([
            {"type":"function", "name":"tool_search", "description":"Найти доступные инструменты редактора",
             "parameters":{"type":"object","properties":{},"additionalProperties":false}},
            {"type":"function", "name":"tool_call", "description":"Вызвать найденный инструмент редактора",
             "strict":false, "parameters":{"type":"object","required":["name","arguments"],
             "properties":{"name":{"type":"string"},"arguments":{"type":"object","additionalProperties":true}},"additionalProperties":false}}
        ]);
        let latest = history.pop().ok_or("Пустой запрос")?;
        let mut input = Vec::new();
        for turn in history {
            input.push(json!({"role":"user","content":turn["prompt"]}));
            if let Some(reply) = turn["reply"].as_str().filter(|text| !text.is_empty()) {
                input.push(json!({"role":"assistant","content":reply}));
            }
        }
        let mut user_content = vec![json!({"type":"input_text","text":latest["prompt"]})];
        user_content.extend(
            references
                .iter()
                .map(|image| json!({"type":"input_image", "image_url":image, "detail":"low"})),
        );
        input.push(json!({"role":"user","content":user_content}));
        let mut inspected = 0;
        let mut drafts = vec![];
        let mut failures: Vec<String> = vec![];
        for _ in 0..28 {
            let result = self
                .response(
                    tools,
                    json!({
                        "model":"gpt-4.1-mini", "instructions":SKILL, "input":input,
                        "tools":definitions, "max_output_tokens":4000
                    }),
                )
                .await?;
            let outputs = result["output"]
                .as_array()
                .ok_or("Некорректный ответ агента")?;
            input.extend(outputs.iter().cloned());
            let calls = outputs
                .iter()
                .filter(|output| output["type"] == "function_call")
                .collect::<Vec<_>>();
            if calls.is_empty() {
                let reply = outputs
                    .iter()
                    .flat_map(|output| output["content"].as_array().into_iter().flatten())
                    .filter_map(|content| content["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n");
                if drafts.is_empty() {
                    if let Some(error) = failures.first() {
                        return Err(error.clone());
                    }
                    return Ok((
                        if reply.is_empty() {
                            "Агент не вернул ответ.".into()
                        } else {
                            reply
                        },
                        drafts,
                    ));
                }
                let warning = if failures.is_empty() {
                    String::new()
                } else {
                    format!(" Не удалось подготовить вариантов: {}.", failures.len())
                };
                return Ok((
                    format!("Посмотрите варианты. Сохранить их в набор?{warning}"),
                    drafts,
                ));
            }
            for call in calls {
                let args: Value = serde_json::from_str(s(call, "arguments")).unwrap_or(Value::Null);
                let tool = if call["name"] == "tool_search" {
                    "tool_search"
                } else {
                    s(&args, "name")
                };
                let label = match tool {
                    "tool_search" => "tool_search",
                    "read_sticker_pack" => "tool_call · read_sticker_pack",
                    "inspect_stickers" => "tool_call · inspect_stickers",
                    "draft_stickers" => "tool_call · draft_stickers",
                    _ => "tool_call",
                };
                tools.step(label, "running")?;
                let result = match tool {
                    "tool_search" => Ok(json!({
                        "read_sticker_pack":{"cursor":"необязательный курсор из nextCursor"},
                        "inspect_stickers":{"references":["до трёх значений image из read_sticker_pack"]},
                        "draft_stickers":{"stickers":[{"name":"название","keywords":["ключевое слово"],"prompt":"что нарисовать","references":["image из read_sticker_pack"],"targetId":"ID при правке, иначе null"}]}
                    })),
                    "read_sticker_pack" => {
                        tools.page(args["arguments"]["cursor"].as_u64().unwrap_or(0) as usize)
                    }
                    "inspect_stickers" => {
                        let refs = args["arguments"]["references"].as_array();
                        match refs.filter(|refs| {
                            (1..=3).contains(&refs.len())
                                && inspected + refs.len() <= MAX_INSPECTED_REFERENCES
                        }) {
                            Some(refs) => inspect_stickers(tools, refs).map(|images| {
                                inspected += refs.len();
                                images
                            }),
                            None => {
                                Err("Передайте от 1 до 3 ссылок, до 30 изображений за запрос"
                                    .into())
                            }
                        }
                    }
                    "draft_stickers" => {
                        match serde_json::from_value::<Vec<Draft>>(
                            args["arguments"]["stickers"].clone(),
                        ) {
                            Ok(batch)
                                if (1..=10).contains(&batch.len())
                                    && drafts.len() + failures.len() + batch.len()
                                        <= MAX_DRAFTS =>
                            {
                                let mut results = Vec::new();
                                for draft in batch {
                                    let name = draft.name.clone();
                                    match self.render(tools, draft, &references).await {
                                        Ok(sticker) => {
                                            drafts.push(sticker);
                                            results.push(json!({"name":name,"status":"preview"}));
                                        }
                                        Err(error) => {
                                            results.push(json!({"name":name,"error":error}));
                                            failures.push(error);
                                        }
                                    }
                                }
                                Ok(json!(results))
                            }
                            _ => {
                                Err("Передайте от 1 до 10 черновиков за вызов, до 20 за запрос"
                                    .into())
                            }
                        }
                    }
                    _ => Err("Неизвестный инструмент редактора".into()),
                };
                tools.step(label, if result.is_ok() { "done" } else { "error" })?;
                let output = match result {
                    Ok(images) if tool == "inspect_stickers" => images,
                    Ok(value) => json!(value.to_string()),
                    Err(error) => json!(json!({"error":error}).to_string()),
                };
                input.push(json!({"type":"function_call_output","call_id":call["call_id"],"output":output}));
            }
        }
        if drafts.is_empty() {
            return Err("Агент не закончил подготовку стикеров".into());
        }
        Ok((
            "Посмотрите готовые варианты. Сохранить их в набор?".into(),
            drafts,
        ))
    }

    async fn render(
        &self,
        tools: &Tools,
        draft: Draft,
        references: &[String],
    ) -> Result<Value, String> {
        let target = draft
            .target_id
            .as_deref()
            .map(|id| tools.reference(id))
            .transpose()?;
        let mut content = vec![json!({"type":"input_text","text":format!(
            "Создай один стикер с прозрачным фоном. Сохрани внешность персонажа и стиль приложенных референсов. {}",
            draft.prompt
        )})];
        if let Some((_, image)) = &target {
            content.push(json!({"type":"input_image","image_url":image,"detail":"auto"}));
        }
        content.extend(
            references
                .iter()
                .map(|image| json!({"type":"input_image", "image_url":image, "detail":"auto"})),
        );
        for reference in draft.references.iter().take(3) {
            let (_, image) = tools.reference(reference)?;
            content.push(json!({"type":"input_image","image_url":image,"detail":"auto"}));
        }
        if draft.name.trim().is_empty()
            || draft.name.chars().count() > 40
            || draft.keywords.is_empty()
        {
            return Err("Некорректные метаданные стикера".into());
        }
        super::super::parse_sticker_keywords(&json!(draft.keywords))?;
        tools.step("Генерация изображения", "running")?;
        let generate = async {
            let response = self
                .response(
                    tools,
                    json!({
                        "model":"gpt-6.2-astra",
                        "tools":[{"type":"image_generation","model":"gpt-image-2.5-sunburst"}],
                        "tool_choice":{"type":"image_generation"},
                        "input":[{"role":"user","content":content}]
                    }),
                )
                .await?;
            let image = response["output"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|item| item["type"] == "image_generation_call")
                .and_then(|item| item["result"].as_str())
                .ok_or("Генератор не вернул изображение")?;
            let image = STANDARD
                .decode(image)
                .map_err(|_| "Некорректное изображение")?;
            tokio::task::spawn_blocking(move || sticker_webp(&image))
                .await
                .map_err(|_| "Не удалось подготовить изображение")?
        }
        .await;
        tools.step(
            "Генерация изображения",
            if generate.is_ok() { "done" } else { "error" },
        )?;
        let target_name = target.as_ref().and_then(|(item, _)| item["name"].as_str());
        let target_id = target.as_ref().and_then(|(item, _)| item["id"].as_str());
        Ok(
            json!({"name":draft.name, "keywords":draft.keywords, "image":generate?,
            "targetId":target_id, "targetName":target_name}),
        )
    }

    #[cfg(debug_assertions)]
    async fn fixture(
        &self,
        tools: &Tools,
        history: &[Value],
    ) -> Result<(String, Vec<Value>), String> {
        tools.step("tool_search", "done")?;
        tools.step("tool_call · read_sticker_pack", "running")?;
        let pack = tools.page(0)?;
        tools.step("tool_call · read_sticker_pack", "done")?;
        tools.step("Генерация изображения (тестовый режим)", "running")?;
        tokio::time::sleep(Duration::from_millis(850)).await;
        let prompt = history
            .last()
            .and_then(|turn| turn["prompt"].as_str())
            .unwrap_or_default();
        let target = pack["stickers"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|row| {
                prompt.to_lowercase().contains("измени")
                    && !s(row, "name").is_empty()
                    && prompt
                        .to_lowercase()
                        .contains(&s(row, "name").to_lowercase())
            });
        let images = [
            (
                "Сильная злость",
                "злость",
                include_bytes!("../sombra-stickers/stickers/20-angry.webp").as_slice(),
            ),
            (
                "Раздражение",
                "раздражение",
                include_bytes!("../sombra-stickers/stickers/19-annoyed.webp").as_slice(),
            ),
        ];
        let drafts = images.iter().take(if target.is_some() {1} else {2}).map(|(name, keyword, image)| {
            json!({"name":target.map_or(*name, |row| s(row,"name")), "keywords":[keyword],
                "targetId":target.map(|row| &row["id"]), "targetName":target.map(|row| &row["name"]),
                "image":format!("data:image/webp;base64,{}", STANDARD.encode(image))})
        }).collect();
        tools.step("Генерация изображения (тестовый режим)", "done")?;
        Ok((
            "Тестовые варианты готовы. Сохранить их в набор?".into(),
            drafts,
        ))
    }
}

pub(super) fn inspect_stickers(tools: &Tools, refs: &[Value]) -> Result<Value, String> {
    let mut content = Vec::new();
    for reference in refs {
        let reference = reference.as_str().ok_or("Некорректная ссылка на стикер")?;
        let (sticker, image) = tools.reference(reference)?;
        let metadata =
            json!({"image":reference, "name":sticker["name"], "keywords":sticker["keywords"]});
        content.push(json!({"type":"input_text","text":metadata.to_string()}));
        content.push(json!({"type":"input_image","image_url":image,"detail":"low"}));
    }
    Ok(json!(content))
}

fn sticker_webp(bytes: &[u8]) -> Result<String, String> {
    let image = image::load_from_memory(bytes).map_err(|_| "Не удалось открыть стикер")?;
    for size in [512, 384, 256, 192] {
        let mut output = Cursor::new(Vec::new());
        image
            .thumbnail(size, size)
            .write_to(&mut output, image::ImageFormat::WebP)
            .map_err(|_| "Не удалось подготовить стикер")?;
        let data = format!(
            "data:image/webp;base64,{}",
            STANDARD.encode(output.into_inner())
        );
        if super::validate_sticker(&data).is_ok() {
            return Ok(data);
        }
    }
    Err("Размер стикера превышает 256 КБ".into())
}
