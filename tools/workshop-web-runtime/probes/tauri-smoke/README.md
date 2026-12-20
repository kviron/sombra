# Disposable Tauri SharedBuffer smoke test

This is a separate, developer-only test crate. It does not open Sombra, load its data or activate any product capability. Under an x64 Visual Studio Native Tools prompt with the current project's Rust/Tauri dependencies already cached and Evergreen WebView2 available:

```powershell
node tools/workshop-web-runtime/probes/tauri-smoke/run.mjs --run-synthetic
```

The runner copies the test and standard app icon into a temporary directory, builds with Cargo offline, runs the test in its own nonfocused offscreen window with a temporary WebView2 profile, and removes the scratch build. It never uses the production app configuration, updater, account, cache, window, wallpaper process or screen capture APIs.

The test uses the same WebView2 COM interfaces as the current Tauri platform window. Only one exact local test page can navigate, the channel is read-only and main-frame only, and the same bounded RGBA buffer is not reused until the current document acknowledges release. The scratch crate was independently rebuilt and run with the pinned product core versions (Tauri 2.12.7 / Wry 0.57.3 / webview2-com 0.39.1). This confirms the shared bindings and host architecture, not the Sombra executable.

It verifies two synthetic canvas pixel values and that CSS backdrop-filter is configured. It does not verify compositor pixels in Tauri, timings, WGC, 4K or user-visible UI integration. The separate synthetic-wgc canvas path verifies CSS pixel output with WGC in its own host.

A production bridge still needs the supervisor-authenticated worker-window incarnation (not a title or a renderer-supplied PID), bounded capture transport and fallback, foreground pointer and pause semantics, exact DPI/size and resize behavior, and cancellation on document/selection/config changes. The test introduces none of these runtime paths.
