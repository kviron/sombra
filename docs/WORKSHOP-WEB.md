# Local Workshop Web wallpapers

Web playback has two paths. Offline HTML/CSS and supported local raster resources run in the app’s opaque CSS-only frame, without project JavaScript. On Windows x64, compatible scripted or WebGL projects can instead run in the separately packaged, isolated WebView2 helper. Steam labels projects of both kinds as Web; a static poster does not establish that the live project is compatible. Use the explicit poster action when live playback is unavailable.

| Workshop type | Live Sombra path | Main compatibility gap |
| --- | --- | --- |
| Video | Native video playback from the validated managed asset | Codec support follows the platform; the format label alone is insufficient. |
| Scene | Pinned WebWallGL in the opaque frame, with indexed local resource reads | SceneScript and host access are disabled; advanced effects can be incomplete. |
| Web, CSS only | Sanitized local HTML/CSS in the opaque frame | No project JavaScript, media, network fetch, fonts or navigation. |
| Web, scripted | Windows x64 offline WebView2 helper | Supported bundled styles/scripts/rasters only. No workers, external fetch or real audio. |
| Application | No live path | Sombra never runs a Workshop executable. |

By default in release builds, the scripted Web helper carries only validated PNG frames out of the separately isolated renderer. A frame crosses the helper and Tauri boundary and is decoded in the app before the next request. This is not the direct browser composition used in [DeepSeek Harness Wallpaper Engine](https://github.com/elysia395/dsh-wallpaper-engine/blob/main/docs/HOW-IT-WORKS.md). A direct composition change must preserve the separate trust boundary, not run Workshop scripts in the main Tauri webview. A WE audio-listener callback currently receives silence. Successful live load does not imply audio reactivity.

Apply retains the previous wallpaper until the new selection renders its first usable frame. Offline bundle, raster, renderer start, frame receipt, timeout and decode failures expose fixed descriptions rather than raw paths or untrusted project strings.

Downloading a Workshop project and activating it as live wallpaper are separate. A verified download is saved as a local tree even if its contents cannot form a playable Web package; no project script runs during publication. Workshop manifest readers project the relevant metadata without a whole-document byte cutoff; a safety bound applies to each JSON string token.

Live Web packages use the ordinary 32 MiB native asset envelope, including Base64 overhead, rather than a separate 2 MiB per-image or 8 MiB aggregate raster file limit. Raster MIME, canonical ownership, header dimensions (up to 4096 per side), and the aggregate pixel budget are checked separately without resizing image files. The CSS-only generated document has a smaller output bound. This does not add arbitrary local media, networking, workers or audio capture to the renderer.

The native packager opens only the project-authorized local files and builds a typed bounded envelope. Its header probe is not a validation decision; the frontend checks the envelope, parses markup as inert data with pinned parse5, and builds only fresh allowed nodes and CSS, preserving safe HTML/body classes and styles. Missing local CSS or a project with no supported content is rejected before changing the selected wallpaper.

The CSS-only renderer is a sandbox iframe with an opaque origin, restrictive offline CSP, and neither app IPC nor credential/storage access. The only generated script has a fresh CSP nonce and reads one boolean playback message from its parent to pause the existing CSS animations. It never evaluates Project JavaScript or sends events back. The default motion policy, reduced motion and activity/pause controls are applied without restarting a running document.

Dependency licenses: [parse5 MIT](../public/notices/parse5-MIT.txt), [entities BSD-2-Clause](../public/notices/parse5-entities-BSD-2-Clause.txt).


## Measuring scripted Web playback

In a development build only, enter `sessionStorage.setItem('sombra.workshop.webTiming', '1')` in the Sombra DevTools console, then reapply the Web background. The debug console logs an aggregate every 120 decoded frames: decoded frames per second, average helper request-to-response time (includes capture and IPC), and average Blob-to-decoded-image time. This is not a GPU or paint FPS measure. The measurement carries no filenames, IDs, pointer positions or project content and resets on pause. To turn it off, remove the session key and reapply.

## Experimental in-app WGC transport (Windows development builds)

Windows x64 development builds try WGC automatically with the normal `npm run tauri:dev` or `tauri dev` launch. Cargo prepares the verified local Web renderer using the pinned .NET SDK, if already available, without installing anything or enabling the optional Steam downloader. Release builds still use the isolated PNG renderer. Set `SOMBRA_DEV_WGC_WEB=0` and restart the development build to compare against PNG.

The verified helper attests its own AppContainer render window. The application opens only that window, checks the live process incarnation and matching physical extent, and uses one bounded latest-frame slot and one acknowledged, read-only WebView2 buffer. The receiving canvas is in the existing trusted wallpaper layer, behind the existing CSS glass. Wallpaper HTML remains inside the isolated helper and never sees the buffer, native WebView, or app IPC. Ordinary focus, pause and pointer policies still apply; supported mouse movement crosses a separate bounded control message instead of doing a PNG transfer.

Only one experimental stream may be active. Unsupported WGC, transparency that is not yet verified by this path, incompatible native dimensions, frame failure and window-size changes use PNG. The app does not crop, scale down or silently substitute another capture source. No 4K or displayed FPS is implied by the experimental mode or synthetic canvas metrics.

A Windows smoke using the existing Sombra WallpaperCrossfade components and an isolated synthetic profile verified live WGC at 960×720 under the existing CSS glass, then a live PNG fallback at 864×540 after resizing that test window. The Chromium fixture covers separate inactive/minimized policy and fallback with mocked native IPC. These checks do not certify rendered 4K, physical hit-testing, full Windows activity behavior, or installed-release support.
