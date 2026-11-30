use serde::{Deserialize, Serialize};
use std::{
    path::{Path, PathBuf},
    time::Instant,
};

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub(super) struct Game {
    pub id: String,
    pub name: String,
}

pub(super) fn builtin(exe: &str) -> Option<Game> {
    const GAMES: &[(&str, &str, &[&str])] = &[(
        "medieval-dynasty",
        "Medieval Dynasty",
        &[
            "Medieval_Dynasty.exe",
            "Medieval_Dynasty-Win64-Shipping.exe",
        ],
    )];
    GAMES.iter().find_map(|(id, name, executables)| {
        executables
            .iter()
            .any(|entry| entry.eq_ignore_ascii_case(exe))
            .then(|| Game {
                id: (*id).into(),
                name: (*name).into(),
            })
    })
}

pub(super) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.chars().count() <= 80
        && !name.chars().any(|character| {
            character.is_control() || matches!(character, '/' | '\\' | '\u{2028}' | '\u{2029}')
        })
}

#[derive(Clone, Deserialize, Serialize)]
struct LocalGame {
    image: PathBuf,
    game: Game,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default)]
pub(super) struct Settings {
    pub enabled: bool,
    games: Vec<LocalGame>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: true,
            games: Vec::new(),
        }
    }
}

impl Settings {
    pub fn load(path: &Path) -> Self {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let parent = path.parent().ok_or("Недоступен каталог настроек оверлея")?;
        let temporary = path.with_extension("tmp");
        let bytes = serde_json::to_vec_pretty(self).map_err(|error| error.to_string())?;
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        std::fs::write(&temporary, bytes).map_err(|error| error.to_string())?;
        std::fs::rename(temporary, path).map_err(|error| error.to_string())
    }

    fn local(&self, image: &Path) -> Option<&LocalGame> {
        self.games.iter().find(|entry| entry.image == image)
    }

    pub fn identify(&self, image: &Path) -> Option<Game> {
        image
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(builtin)
            .or_else(|| self.local(image).map(|entry| entry.game.clone()))
            .or_else(|| super::steam::identify(image))
    }

    pub fn register(&mut self, candidate: &Candidate, name: String) -> Result<(), String> {
        if self.identify(&candidate.image).is_some() {
            return Err("Эта игра уже в каталоге".into());
        }
        let name = name.trim();
        if !valid_name(name) {
            return Err("Введите название игры длиной до 80 символов".into());
        }
        self.games.push(LocalGame {
            image: candidate.image.clone(),
            game: Game {
                id: format!("local-{}", uuid::Uuid::new_v4()),
                name: name.into(),
            },
        });
        Ok(())
    }
}

pub(super) struct Candidate {
    pub image: PathBuf,
    pub observed: Instant,
}
