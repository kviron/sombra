mod capture;
mod catalog;
mod cursor;
mod detector;
pub(crate) mod ipc;
mod keyboard;
mod mouse;
mod steam;
mod window;

#[cfg(test)]
mod tests;

use self::{
    catalog::{Candidate, Game, Settings},
    detector::{Bounds, WindowKey},
};
use serde::Serialize;
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::HWND;

pub(crate) const LABEL: &str = "game-overlay";
const MAIN: &str = "main";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Mode {
    #[default]
    Hidden,
    Passive,
    Interactive,
}

impl Mode {
    fn for_focus(
        self,
        enabled: bool,
        authorized: bool,
        game_focus: bool,
        same_session_focus: bool,
    ) -> Self {
        let keep_open = self == Self::Interactive && same_session_focus;
        match (enabled && authorized, game_focus, keep_open) {
            (true, _, true) => Self::Interactive,
            (true, true, false) => Self::Passive,
            _ => Self::Hidden,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Activity {
    #[serde(flatten)]
    game: Game,
    platform: &'static str,
    window_mode: &'static str,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct Status {
    #[serde(skip_serializing_if = "Option::is_none")]
    game: Option<Activity>,
    enabled: bool,
    mode: Mode,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Target {
    key: WindowKey,
    creation: u64,
}

struct ActiveGame {
    target: Target,
    game: Game,
    bounds: Bounds,
}

struct ForegroundProcess {
    key: WindowKey,
    process: detector::Process,
    game: Option<Game>,
}

struct Session {
    path: Option<PathBuf>,
    settings: Settings,
    active: Option<ActiveGame>,
    last_game: Option<(WindowKey, Activity)>,
    observed: Option<ForegroundProcess>,
    candidate: Option<Candidate>,
    mode: Mode,
    last_status: Option<Status>,
    snapshot: Value,
    ready: bool,
    hit_region: Option<window::HitRegion>,
    revision: u64,
}

impl Default for Session {
    fn default() -> Self {
        Self {
            path: None,
            settings: Settings::default(),
            active: None,
            last_game: None,
            observed: None,
            candidate: None,
            mode: Mode::Hidden,
            last_status: None,
            snapshot: Value::Null,
            ready: false,
            hit_region: None,
            revision: 0,
        }
    }
}

impl Session {
    fn status(&self) -> Status {
        Status {
            game: self.last_game.as_ref().map(|(_, game)| game.clone()),
            enabled: self.settings.enabled,
            mode: self.mode,
        }
    }

    fn update_activity(&mut self, still_open: impl FnOnce(WindowKey) -> bool) {
        if let Some(active) = &self.active {
            let key = active.target.key;
            self.last_game = Some((
                key,
                Activity {
                    game: active.game.clone(),
                    platform: "windows",
                    window_mode: detector::window_mode(key, active.bounds),
                },
            ));
        } else {
            // A minimized or background window is no longer an overlay target.
            self.last_game = self.last_game.take().filter(|(key, _)| still_open(*key));
        }
    }

    fn save_settings(&mut self, settings: Settings) -> Result<(), String> {
        settings.save(
            self.path
                .as_deref()
                .ok_or("Недоступны настройки игрового оверлея")?,
        )?;
        self.settings = settings;
        Ok(())
    }

    fn update_active(&mut self, foreground: HWND, overlay: HWND, main: Option<HWND>) {
        let previous = self.active.as_ref().map(|game| game.target);
        if (self.mode == Mode::Interactive && (foreground == overlay || foreground.is_invalid()))
            || main == Some(foreground)
        {
            if let Some(active) = &mut self.active {
                if let Some(bounds) = detector::client_area(active.target.key) {
                    active.bounds = bounds;
                } else {
                    self.active = None;
                }
            }
        } else {
            self.active = detector::candidate(foreground).and_then(|key| {
                if self.observed.as_ref().is_none_or(|entry| entry.key != key) {
                    self.observed = detector::process(key).map(|process| {
                        let game = self.settings.identify(&process.image);
                        ForegroundProcess { key, process, game }
                    });
                }
                let entry = self.observed.as_ref()?;
                let game = entry.game.clone();
                self.candidate = game.is_none().then(|| Candidate {
                    image: entry.process.image.clone(),
                    observed: Instant::now(),
                });
                Some(ActiveGame {
                    target: Target {
                        key,
                        creation: entry.process.creation,
                    },
                    game: game?,
                    bounds: detector::client_area(key)?,
                })
            });
        }
        if self.active.as_ref().map(|game| game.target) != previous {
            self.revision = self.revision.wrapping_add(1);
        }
    }

    fn refresh(&mut self, foreground: HWND, overlay: HWND, main: Option<HWND>) {
        let previous = self.active.as_ref().map(|game| game.target);
        self.update_active(foreground, overlay, main);
        self.update_activity(WindowKey::is_current);
        let old_mode = self.mode;
        let game_focus = self.has_game_focus(foreground);
        let same_session_focus = previous.is_some()
            && self.active.as_ref().map(|game| game.target) == previous
            && (game_focus || foreground == overlay || foreground.is_invalid());
        self.mode = old_mode.for_focus(
            self.settings.enabled,
            self.ready && !self.snapshot.is_null(),
            game_focus,
            same_session_focus,
        );
        if self.mode == Mode::Hidden && old_mode != Mode::Hidden {
            self.revision = self.revision.wrapping_add(1);
            self.hit_region = None;
        }
    }

    fn has_game_focus(&self, foreground: HWND) -> bool {
        self.active
            .as_ref()
            .is_some_and(|game| game.target.key.hwnd() == foreground)
    }
}

#[derive(Default)]
pub(crate) struct Overlay(Mutex<Session>);

impl Overlay {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Session>, String> {
        self.0
            .lock()
            .map_err(|_| "Игровой оверлей недоступен".into())
    }
}

pub(crate) fn setup(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let path = app.path().app_local_data_dir()?.join("game-overlay.json");
    let state = app.state::<Overlay>();
    let mut session = state.lock()?;
    session.settings = Settings::load(&path);
    session.path = Some(path);
    drop(session);
    window::setup(app)?;
    Ok(())
}

pub(crate) fn toggle_enabled(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<Overlay>();
    let enabled = !state.lock()?.settings.enabled;
    ipc::set_enabled(app, enabled)
}

fn emit_status(app: &AppHandle, status: Status) {
    for label in [MAIN, LABEL] {
        let _ = ipc::emit(app, label, "game-overlay-status", &status);
    }
}

fn main_hwnd(app: &AppHandle) -> Option<HWND> {
    app.get_webview_window(MAIN)
        .and_then(|window| window.hwnd().ok())
}

fn refresh(app: &AppHandle) -> Result<(), String> {
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let hwnd = overlay.hwnd().map_err(|error| error.to_string())?;
        window::refresh(app, hwnd);
    }
    Ok(())
}

fn clear_ready(app: &AppHandle) {
    let state = app.state::<Overlay>();
    if let Ok(mut session) = state.lock() {
        session.ready = false;
        session.hit_region = None;
    };
}

fn register_current(app: &AppHandle, name: String) -> Result<(), String> {
    let state = app.state::<Overlay>();
    let mut session = state.lock()?;
    let candidate = session
        .candidate
        .as_ref()
        .filter(|candidate| candidate.observed.elapsed() <= Duration::from_secs(30))
        .ok_or("Переключитесь в игру, затем вернитесь в Sombra и добавьте её")?;
    let mut settings = session.settings.clone();
    settings.register(candidate, name)?;
    session.save_settings(settings)?;
    session.candidate = None;
    session.observed = None;
    drop(session);
    refresh(app)
}
