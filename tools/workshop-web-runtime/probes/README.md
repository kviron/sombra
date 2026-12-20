# Experimental no-PNG Windows presenter probe

This is an opt-in developer test only. Sombra, Tauri launch scripts, installation, and release builds do not call it. Run from a supported x64 Visual Studio Native Tools prompt with Windows SDK 10.0.26100 or newer, the helper's pinned .NET SDK, Evergreen WebView2, and Node.js:

```powershell
node tools/workshop-web-runtime/probes/synthetic-wgc.mjs --run-synthetic
```

The runner rebuilds a temporary copy of the isolated helper using the locked dependencies. The temporary changes add only an offscreen Form marker and its worker PID diagnostic; they are not shipped. The test generates its own animation, checks one normal PNG to establish startup and existing attestation, and then uses no PNG for the test stream. A native probe selects only the helper's exact PID and fixed synthetic HWND marker; it creates its own offscreen, nonactivating output window. The trusted process copies BGRA textures from Windows.Graphics.Capture into its DirectComposition swap chain. A second capture of only that test output reads one pixel per frame as instrumentation; it emits counts, not screenshots. It doesn't select a display or unrelated window, disable capture indicators, grant capabilities, or create a buffer or handle accessible to the wallpaper page. It does not open Sombra, consume Workshop packages, or touch wallpaper settings.

On one Windows Full HD run over four nominal seconds, the AppContainer supplied 201 varying input frames, the native test output showed 186 varying frames and 185 distinct sampled colors were also seen at the source. This is native prototype throughput, not the Sombra app FPS. A 3840×2160 source request on that machine realized a 3840×1100 HWND; WGC reflected the actual client extent. Full 4K native composition isn't validated.

The shipped path remains unchanged. The main WebView's wallpaper is currently drawn within its DOM; CSS backdrop filters work on pixels within that render tree, so pushing a texture behind the WebView does not establish parity with today's glass. A product candidate needs a trusted same-WebView pixel/compositor bridge or independently implemented equivalent glass, and native coverage for exact size/DPI, sizing policy, tint/blur, crossfade, focus, no hit-testing and pause. See [WGC CreateForWindow](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow) and [CSS backdrop root definition](https://www.w3.org/TR/filter-effects-2/#BackdropRoot).
