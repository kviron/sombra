# Authenticated WGC to trusted Tauri canvas (developer test only)

From an x64 Visual Studio Native Tools prompt with Windows SDK, Evergreen WebView2, Node.js, the pinned helper .NET SDK, and the project's cached Windows Rust dependencies:

```powershell
node tools/workshop-web-runtime/probes/tauri-smoke/run.mjs --run-authenticated-wgc
```

This opt-in path builds a fresh supervisor from locked source and writes a fixed generated animation in a scratch directory. The host checks the helper's digest with the binary locked until launch. It requests the separate attested HWND/PID/creation record from its own private helper pipe, holds a query handle to the exact process incarnation, verifies the window and actual client size, and targets only that HWND with WGC. It uses no title search, screen picker, external site, user's wallpaper, or ordinary Sombra profile. The destination is a separate, non-focused, offscreen Tauri application that embeds only the exact trusted local fixture. No wallpaper script can call its Rust commands or see its SharedBuffer.

The host captures actual 1920×1080 RGBA with the current product's windows-capture crate. It keeps only the latest bounded frame and one read-only SharedBuffer, which the main frame releases before acknowledging its sequence. The test verifies an actual changing marker in the painted canvas and its computed CSS glass state, in two 72-frame arms. It doesn't record images. The wrapper cleans up its own scratch state.

Independently verified on Windows with ac8e55e helper and pinned product Tauri/Wry/WebView2 bindings: 45.11 canvas acknowledgements/s glass on, 59.89 off; p95 25.0/24.6 ms, 72 distinct marker values in each arm. These are one sequential A/B, not displayed FPS or proof of a generally causal glass penalty. A wrong helper digest exits before the source worker or trusted WebView is launched. The earlier separate WGC canvas test measured CSS compositor pixels; this Tauri variant verifies canvas pixels and computed CSS, not compositor pixels.

Normal Sombra still uses its existing renderer and fallback. The probe does not test 4K, normal Sombra layout, focus/minimize/pointer, resize/DPI, navigation cancellation or real user backgrounds.
