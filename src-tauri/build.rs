fn validate_optional_workshop_helper() {
    use std::{fs, io::Read, path::Path};
    const HELPER: &str = "resources/workshop-helper/DepotDownloader.exe";
    const SHA_ENV: &str = "SOMBRA_WORKSHOP_HELPER_SHA256";
    // Watch the directory, not a missing file, so an ordinary build without the
    // helper stays incremental and adding/removing it always changes the inputs.
    println!("cargo:rerun-if-changed=resources/workshop-helper");
    println!("cargo:rerun-if-env-changed={SHA_ENV}");
    let expected = std::env::var(SHA_ENV).ok();
    let path = Path::new(HELPER);
    match (expected, path.exists()) {
        (None, false) => {}
        (Some(expected), true) => {
            assert_eq!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("windows"));
            assert_eq!(std::env::var("CARGO_CFG_TARGET_ARCH").as_deref(), Ok("x86_64"));
            let file = fs::File::open(path).expect("open optional Workshop helper");
            let size = file.metadata().expect("stat optional Workshop helper").len();
            assert!(size > 0 && size <= 128 * 1024 * 1024, "Unexpected Workshop helper size");
            let mut reader = file.take(size + 1);
            let mut sha = ring::digest::Context::new(&ring::digest::SHA256);
            let mut buffer = [0; 65536];
            loop {
                let read = reader.read(&mut buffer).expect("hash optional Workshop helper");
                if read == 0 { break; }
                sha.update(&buffer[..read]);
            }
            let actual: String = sha.finish().as_ref().iter().map(|b| format!("{b:02x}")).collect();
            assert_eq!(actual, expected.to_ascii_lowercase(), "Workshop helper digest mismatch");
        }
        _ => panic!("Workshop helper file and build digest must be supplied together"),
    }
}

fn main() {
    validate_optional_workshop_helper();
    validate_optional_web_runtime();
    // Windows cannot replace a running executable: close the previous dev build first.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let status = std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                "-File", "prepare-build.ps1",
            ])
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .status()
            .expect("Could not run the preview cleanup");
        assert!(status.success(), "Could not close the previous Sombra preview");

        // Linking changes this file, so a rebuild checks for a running preview even
        // when no Rust source changed since the last successful build.
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let profile_dir = out.ancestors().nth(3).expect("Cargo profile directory");
        println!("cargo:rerun-if-changed={}", profile_dir.join("sombra.exe").display());
        println!("cargo:rerun-if-changed=prepare-build.ps1");
    }
    tauri_build::build()
}

fn validate_optional_web_runtime() {
    use std::{fs, io::Read, path::Path};
    const HELPER: &str = "resources/workshop-web-runtime/SombraWorkshopWeb.exe";
    const SHA_ENV: &str = "SOMBRA_WORKSHOP_WEB_SHA256";
    println!("cargo:rerun-if-changed=resources/workshop-web-runtime");
    println!("cargo:rerun-if-env-changed={SHA_ENV}");
    let supplied = std::env::var(SHA_ENV).ok();
    let prepare_debug = supplied.is_none()
        && std::env::var("PROFILE").as_deref() == Ok("debug")
        && std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64")
        && cfg!(windows);
    let expected = if prepare_debug {
        prepare_debug_web_runtime()
    } else {
        supplied
    };
    let path = Path::new(HELPER);
    match (expected, path.exists()) {
        (None, false) => {}
        (Some(expected), true) => {
            assert_eq!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("windows"));
            assert_eq!(std::env::var("CARGO_CFG_TARGET_ARCH").as_deref(), Ok("x86_64"));
            let file = fs::File::open(path).expect("open optional Web renderer");
            const MAX_EXE: u64 = 128 * 1024 * 1024;
            let size = file.metadata().expect("stat optional Web renderer").len();
            assert!(size > 0 && size <= MAX_EXE, "Unexpected Web renderer size");
            let mut file = file.take(size + 1);
            let mut digest = ring::digest::Context::new(&ring::digest::SHA256);
            let mut block = [0; 65_536];
            loop {
                let n = file.read(&mut block).expect("hash optional Web renderer");
                if n == 0 { break; }
                digest.update(&block[..n]);
            }
            let actual: String = digest.finish().as_ref().iter().map(|n| format!("{n:02x}")).collect();
            assert_eq!(actual, expected.to_ascii_lowercase(), "Web renderer digest mismatch");
            println!("cargo:rustc-env={SHA_ENV}={actual}");
        }
        (None, true) if prepare_debug => {
            // An unverified cached binary is never enabled in the app.
        }
        _ => panic!("Web renderer executable and build digest must be supplied together"),
    }
}

fn prepare_debug_web_runtime() -> Option<String> {
    const SCRIPT: &str = "../scripts/workshop-web-runtime-dev.mjs";
    println!("cargo:rerun-if-changed={SCRIPT}");
    println!("cargo:rerun-if-changed=../scripts/workshop-helper-dev.mjs");
    for file in [
        "build.ps1",
        "SombraWorkshopWeb.csproj",
        "release.packages.lock.json",
        "global.json",
        "Frame.cs",
        "Isolation.cs",
        "Package.cs",
        "Program.cs",
        "Renderer.cs",
        "AudioLoopback.cs",
        "AudioSpectrum.cs",
        "AudioSupervisor.cs",
        "RendererAudio.cs",
        "UserPropertyDefaults.cs",
        "MediaSource.cs",
        "MediaSupervisor.cs",
        "RendererMedia.cs",
    ] {
        println!("cargo:rerun-if-changed=../tools/workshop-web-runtime/{file}");
    }
    let output = std::process::Command::new("node.exe").arg(SCRIPT).output();
    if let Ok(ref output) = output {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            if let Some(sha) = text
                .lines()
                .filter_map(|line| line.strip_prefix("SOMBRA_VERIFIED_WEB_RUNTIME="))
                .last()
                .filter(|sha| sha.len() == 64 && sha.bytes().all(|byte| byte.is_ascii_hexdigit()))
            {
                return Some(sha.to_owned());
            }
        }
        for line in String::from_utf8_lossy(&output.stderr).lines() {
            println!("cargo:warning=Web helper: {line}");
        }
    }
    println!("cargo:warning=Verified Web helper unavailable for this Windows dev build.");
    None
}
