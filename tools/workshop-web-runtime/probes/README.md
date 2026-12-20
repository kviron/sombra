# Experimental no-PNG Windows presenter probe

This is an opt-in developer test only. Sombra, Tauri launch scripts, installation, and release builds do not call it. Run from a supported x64 Visual Studio Native Tools prompt with Windows SDK 10.0.26100 or newer, the helper's pinned .NET SDK, Evergreen WebView2, and Node.js:

```powershell
node tools/workshop-web-runtime/probes/synthetic-wgc.mjs --run-synthetic
```

The runner rebuilds a temporary copy of the isolated helper using the locked dependencies. The temporary changes add only an offscreen Form marker and its worker PID diagnostic; they are not shipped. The test generates its own animation, checks one normal PNG to establish startup and existing attestation, and then uses no PNG for the test stream. A native probe selects only the helper's exact PID and fixed synthetic HWND marker; it creates its own offscreen, nonactivating output window. The trusted process copies BGRA textures from Windows.Graphics.Capture into its DirectComposition swap chain. A second capture of only that test output reads one pixel per frame as instrumentation; it emits counts, not screenshots. It doesn't select a display or unrelated window, disable capture indicators, grant capabilities, or create a buffer or handle accessible to the wallpaper page. It does not open Sombra, consume Workshop packages, or touch wallpaper settings.

On one Windows Full HD run over four nominal seconds, the AppContainer supplied 201 varying input frames, the native test output showed 186 varying frames and 185 distinct sampled colors were also seen at the source. This is native prototype throughput, not the Sombra app FPS. A 3840×2160 source request on that machine realized a 3840×1100 HWND; WGC reflected the actual client extent. Full 4K native composition isn't validated.

The shipped path remains unchanged. The main WebView's wallpaper is currently drawn within its DOM; CSS backdrop filters work on pixels within that render tree, so pushing a texture behind the WebView does not establish parity with today's glass. A product candidate needs a trusted same-WebView pixel/compositor bridge or independently implemented equivalent glass, and native coverage for exact size/DPI, sizing policy, tint/blur, crossfade, focus, no hit-testing and pause. See [WGC CreateForWindow](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) and [CSS backdrop root definition](https://www.w3.org/TR/filter-effects-2/#BackdropRoot).

## Experimental trusted canvas with existing CSS glass

```powershell
node tools/workshop-web-runtime/probes/synthetic-wgc.mjs --run-synthetic-canvas
```

This opt-in variant uses a second disposable WebView2 host with a fresh profile and no Sombra setup. It captures the same synthetic-only AppContainer window, reads one bounded staging surface back to trusted CPU memory and reuses a single read-only SharedBuffer exposed only to the exact trusted local document. The document releases it before acknowledging a frame. Four glass on/off/off/on arms use changing pixels at Full HD. One startup PNG establishes existing helper validation; one unsaved scalar-pixel sample from the trusted output after each timed arm verifies blur. PNG is not in the timed pipeline. No actual background, user WebView2 profile, capture capability, sandbox permission or installed app is touched.

On one Windows archival-runner validation (four arms of 72 frames), canvas acknowledgement sustained 50.08/50.33 FPS with glass on and 49.60/50.08 off, each with 72 distinct synthetic marker values, p95 34.68–35.11 ms. Synchronous data includes capture wait, GPU readback, BGRA→RGBA copy, shared write, and canvas acknowledgement; it is not display latency. The screenshot probe confirmed backdrop blur changes the expected pixel while leaving the reference area unchanged. Integration into Tauri's production renderer, owning-process authentication for HWND, navigation/selection generation, pause, resize, and visual fidelity on real assets remain product prerequisites. The scratch PID/title selector is deliberately not a production authority.
