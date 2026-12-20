# Workshop Web renderer (Windows x64)

This optional helper hosts **offline** Workshop HTML/CSS/JavaScript/WebGL outside the Sombra application WebView. Sombra must only invoke an explicitly trusted helper executable and must give it a snapshot path created by its own validated import pipeline, not an arbitrary user-supplied path. Production uses the self-contained single-file binary, not the Debug multi-file build.

## Process and resource boundary

- The supervisor validates the bounded package and copies only that snapshot into a newly generated zero-capability Windows AppContainer. A fresh WebView2 profile, temporary files, and .NET bundle extraction stay under that container's transient directory. The worker receives only the explicit visual-control, spectrum, and media pipe handles (never ambient stdio, files, OS audio/media handles or caller environment), and clears their inheritance before WebView2 starts. The supervisor never opens worker-writable paths after launch; only the constrained command/control protocol, validated PNG data, and the optional bounded audio spectrum or media snapshot cross the process boundary. Process tokens must have exactly zero AppContainer capabilities.
- The worker is launched suspended into a private kill-on-close Job. Before navigating, the supervisor checks the browser's real PID, all observed PIDs and every process in the job against the expected AppContainer SID and denied network/authentication capabilities; it repeats the job/token checks before emitting every frame. Failed attestation results in no output.
- There is no Sombra host object, page-to-host message listener, Tauri IPC or reused browser profile. Navigation allows the first exact document only; frame navigation, new windows, downloads, permission requests, browser auth and external schemes are not allowed. The document has an opaque CSP sandbox. All WebView2 resource origins/contexts are filtered; only explicitly bundled files on the synthetic virtual origin can receive responses. There is no listening server.
- PNG capture uses the requested native window dimensions without an arbitrary resolution cutoff. It uses only this WebView2 compositor, not a desktop/screen capture. The worker never streams page-provided arbitrary message data; the supervisor checks protocol length, format and exact requested PNG dimensions before forwarding. Only a foreground, presented wallpaper receives coarse mouse movement, inside the Sombra backdrop bounds, one latest sample per frame. It is mapped to synthetic DOM movement in the private view. No drag, touch, wheel, screen position or ambient OS input goes to the renderer. Pause suspends the view and returns the last rendered frame; complete the first frame before pausing. Teardown from stop or EOF kills the job and asks Windows to delete its disposable profile. A hard crash kills the job through the Windows kernel; graceful profile cleanup cannot be promised after abrupt supervisor termination.

The browser sandbox, Windows token isolation and WebView2 itself are security dependencies. This is intentionally not an emulator for binary plugins, external web sites or wallpaper-engine-specific privileged APIs. It does not introduce a user permission to execute outside the sandbox.

The worker prefers WebView2's fixed Page.captureScreenshot call with lossless PNG and Chromium's fast encoder. Only the trusted worker can call it; the document cannot choose the method or parameters and gains no bridge. The worker bounds the response, decodes and validates the expected exact PNG surface, and switches back to the original WebView2 capture for an unsupported call or invalid geometry. The supervisor still attests the same process roster and validates the same PNG protocol before forwarding. Timeouts still fail closed.

A Windows A/B of the native helper (synthetic animation, request → validated PNG pipe, not Tauri IPC or browser decode) measured 7.04 → 9.39 FPS at 720p, 4.55 → 6.81 at 1080p, and 1.60 → 2.47 at 4K. Capture tail latency p95 was 164 → 128 ms, 276 → 167 ms, and 723 → 496 ms, respectively. The faster encoder produces larger PNGs; these numbers do not imply the same gain after IPC and decode or on other projects. This is not direct GPU composition.

## Protocol

`SombraWorkshopWeb.exe --supervise <validated-envelope-path> <width> <height>`
accepts `frame\n`, `pause\n`, `resume\n`, `stop\n` on stdin. The UTF-8 envelope is the existing validated `SOMBRA-WEB/1\n` format with optional scripts; a known incomplete script bundle is rejected. Frames are requested sequentially, with one unsigned 32-bit little-endian length and one PNG byte string per `frame` request. Ordinary control commands do not produce stdout. Failure closes stdout with no fallback to another context. The expected viewport dimensions come from Sombra and cap the frame surface only, not the source wallpaper package dimensions.

## Optional system audio visualization

On Windows x64, **Реакция веб-обоев на звук Windows** is on for fresh preferences; previously saved choices are preserved. Only the visible,
presented Web wallpaper may use it, and only after the page registers the documented
Wallpaper Engine audio callback. The trusted supervisor then briefly opens shared
WASAPI loopback on the default Windows *render* endpoint (never a microphone); it
refreshes the endpoint on a device change. The local mix can include any audio played
on that output, including calls. No audio is played, stored or uploaded by this helper.

The supervisor uses a short expiring owner lease and an in-memory sample window.
Only 128 normalized stereo magnitudes (64 per channel; low to high; roughly 30 Hz)
go to the AppContainer over a separate pipe. A one-byte listener reply, one sample
in flight, and an expiring packet bound the audio side channel; there is no
WebMessage listener, host object, PCM, device or network access in the wallpaper.
Disabling the setting, hiding or pausing the layer, switching wallpapers or
stopping the helper revokes or expires capture; stale/absent audio becomes silence.
The visual frame/ACK protocol is unchanged.

## Optional Windows media information
The separate **Данные о музыке в веб-обоях** setting is off by default.
Only the presented, visible Web wallpaper can use it, and only if it registers
[the Wallpaper Engine media listeners](https://docs.wallpaperengine.io/en/web/audio/media.html).
On compatible Windows versions, the trusted supervisor reads only the current
Windows media session's title, artist, album and play/pause state. If requested
by the wallpaper, a bounded local PNG preview can be returned as album art.
The adapter supplies neutral colors and does not provide playback controls or
timeline updates. No history, source application identity, URLs, network
access or shared browser state are exposed. Metadata stays in memory, isn't
logged, and expires when the visible owner changes or permission is revoked.
Legacy Spotify/API integrations are still blocked by the same offline policy.

## Wallpaper Engine author defaults

On import, Sombra reads scalar author defaults from the project's
`project.json` and sends them once through
[`wallpaperPropertyListener.applyUserProperties`](https://docs.wallpaperengine.io/en/web/customization/properties.html#reading-property-values).
This covers checkboxes, sliders, choices, text, and RGB color triplets. It
does not request access to a file or directory, recreate the Wallpaper Engine
settings UI, use host storage, or add network access. Existing installed
snapshots can be rebuilt with **Install** from their already downloaded Workshop
package; the download itself does not need to be repeated.

## Local verification and release

- `dotnet build --source https://api.nuget.org/v3/index.json`, then `node synthetic.mjs` for the Debug staging path.
- `./build.ps1`, then `node synthetic.mjs dist/SombraWorkshopWeb.exe` for the self-contained Release staging path.
- The synthetic test starts an ordinary loopback positive control, checks local JavaScript rendering changing real WebGL pixels, pause/resume, exact PNG geometry, stop and EOF, denial of foreground fetch/WebSocket/image/new view to the probe, and no new frame from an incomplete envelope.
- The Windows release workflow signs the standalone renderer with the Tauri update key, verifies it against the client public key and pins its SHA-256 in the signed installer. For separate Authenticode distribution, follow the procedure below.
- A build does not authorize distribution. Use the approved release signing pipeline, then `./build.ps1 -ExpectedSignerThumbprint <approved thumbprint>` to verify the existing signed binary and print its digest for the trusted bundle manifest. Do not generate a production allowlist from the unsigned synthetic-test executable.

## Local Sombra development
On Windows x64, the usual `npm run tauri:dev` starts the local Web helper build; `npm run tauri:dev:workshop` additionally prepares the Steam Workshop loader. The launcher
uses the already-installed SDK pinned in `global.json` and restores packages from
NuGet against the checked-in lockfile. It never installs development tools or
downloads a ready-made renderer. In subsequent runs, it reuses the local executable
only if both the checked-in recipe and executable digest still match. The verified
digest is handed to Cargo; the native launcher checks the executable again before
starting it. A failed check does not enable the renderer or execute its code.
Without a verified Web helper,
interactive Workshop Web projects fail closed; supported CSS projects keep their
existing offline playback. Signing and packaging for public installers are separate.

The operating-system boundary protects the app and user's data/network access;
it is not a CPU/GPU or memory quota. An expensive project can still burden the
computer. Native timeouts, pause, and process-tree teardown are lifecycle guards,
not a guarantee against resource exhaustion.
