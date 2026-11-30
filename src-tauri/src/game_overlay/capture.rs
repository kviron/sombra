use super::{detector, Mode, Overlay, Target};
use tauri::{ipc::Response, Manager, WebviewWindow};

#[derive(Clone, Copy, PartialEq, Eq)]
struct Ticket {
    target: Target,
    revision: u64,
}

fn ticket(window: &WebviewWindow) -> Result<Ticket, String> {
    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    let state = window.state::<Overlay>();
    let session = state.lock()?;
    let foreground = detector::foreground();
    if session.mode != Mode::Interactive
        || (foreground != hwnd && !session.has_game_focus(foreground))
    {
        return Err("Откройте игровой оверлей для снимка".into());
    }
    let active = session.active.as_ref().ok_or("Игровое окно недоступно")?;
    Ok(Ticket {
        target: active.target,
        revision: session.revision,
    })
}

fn validate(target: Target) -> Result<(), String> {
    if detector::client_area(target.key).is_some()
        && detector::process(target.key).is_some_and(|process| process.creation == target.creation)
    {
        Ok(())
    } else {
        Err("Игровое окно закрыто или недоступно".into())
    }
}

pub(super) async fn capture(window: WebviewWindow) -> Result<Response, String> {
    let current = ticket(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        validate(current.target)?;
        let bytes = crate::presentation_capture::capture_game_window(current.target.key.hwnd())?;
        validate(current.target)?;
        if ticket(&window)? != current {
            return Err("Игровое окно изменилось во время снимка".into());
        }
        Ok(Response::new(bytes))
    })
    .await
    .map_err(|error| error.to_string())?
}
