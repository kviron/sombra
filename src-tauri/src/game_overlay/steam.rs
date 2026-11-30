use super::catalog::{valid_name, Game};
use std::{fs, path::Path};

const MANIFEST_LIMIT: u64 = 256 * 1024;

fn label(path: &Path) -> Option<&str> {
    path.file_name()?.to_str()
}

fn installed_game(image: &Path) -> Option<(&Path, &str)> {
    image.ancestors().skip(1).find_map(|folder| {
        let common = folder.parent()?;
        let library = common.parent()?;
        if label(common)?.eq_ignore_ascii_case("common")
            && label(library)?.eq_ignore_ascii_case("steamapps")
        {
            return Some((library, label(folder)?));
        }
        None
    })
}

fn read_manifest(text: &str, expected_id: &str, folder: &str) -> Option<Game> {
    let mut depth = 0usize;
    let (mut id, mut name, mut install_dir) = (None, None, None);
    for line in text.lines().map(str::trim) {
        match line {
            "{" => depth += 1,
            "}" => depth = depth.saturating_sub(1),
            _ if depth == 1 => {
                let Some((key, raw)) = line.strip_prefix('"').and_then(|line| line.split_once('"'))
                else {
                    continue;
                };
                let Some(value) = raw
                    .trim()
                    .strip_prefix('"')
                    .and_then(|value| value.strip_suffix('"'))
                else {
                    continue;
                };
                match key {
                    "appid" => id = Some(value),
                    "name" => name = Some(value),
                    "installdir" => install_dir = Some(value),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    let id = id?;
    if id != expected_id || !install_dir?.eq_ignore_ascii_case(folder) {
        return None;
    }
    let name = name?.replace("\\\"", "\"");
    valid_name(&name).then(|| Game {
        id: format!("steam-{id}"),
        name,
    })
}

pub(super) fn identify(image: &Path) -> Option<Game> {
    let (library, folder) = installed_game(image)?;
    fs::read_dir(library)
        .ok()?
        .flatten()
        .take(512)
        .find_map(|entry| {
            let file_name = entry.file_name();
            let id = file_name
                .to_str()?
                .strip_prefix("appmanifest_")?
                .strip_suffix(".acf")?;
            if id.is_empty() || id.len() > 10 || !id.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            if !metadata.is_file() || metadata.len() > MANIFEST_LIMIT {
                return None;
            }
            read_manifest(&fs::read_to_string(entry.path()).ok()?, id, folder)
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::Path};

    #[test]
    fn recognized_game_comes_from_its_own_library_manifest() {
        let root = std::env::temp_dir().join(format!("sombra-steam-{}", uuid::Uuid::new_v4()));
        let library = root.join("steamapps");
        let game = library.join("common").join("Local Game");
        fs::create_dir_all(&game).unwrap();
        fs::write(
            library.join("appmanifest_71.acf"),
            r#"
"AppState"
{
 "appid" "71"
 "name" "Unrelated Game"
 "installdir" "Other Game"
}
"#,
        )
        .unwrap();
        fs::write(
            library.join("appmanifest_72.acf"),
            r#"
"AppState"
{
 "appid" "72"
 "name" "Локальная игра"
 "installdir" "Local Game"
 "InstalledDepots"
 {
  "name" "Wrong name"
 }
}
"#,
        )
        .unwrap();

        let detected = identify(&game.join("Binaries/game.exe")).unwrap();
        assert_eq!(detected.id, "steam-72");
        assert_eq!(detected.name, "Локальная игра");
        assert!(identify(Path::new("C:/ordinary/common/Local Game/game.exe")).is_none());
        fs::remove_file(library.join("appmanifest_71.acf")).unwrap();
        fs::remove_file(library.join("appmanifest_72.acf")).unwrap();
        fs::remove_dir(game).unwrap();
        fs::remove_dir(library.join("common")).unwrap();
        fs::remove_dir(library).unwrap();
        fs::remove_dir(root).unwrap();
    }
}
