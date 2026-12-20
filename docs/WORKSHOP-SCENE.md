# Live Workshop Scene playback

Sombra recognizes a manifest-declared direct, unencrypted Wallpaper Engine package
containing scene.json and at most 1,024 bounded package entries. A direct scene.pkg is also recognized when the manifest names scene.json.
The renderer is WebWallGL 3.3.0, used by Deep Sea Harvest and now pinned here.
Sources and bundled licenses: [renderer notices](../public/notices/workshop-scene-source.txt).
Vite resolves the dependency through its exported package manifest and embeds its declared standalone script as inert text for the opaque render frame. The app does not fetch files out of a raw `node_modules` path. After pulling an updated dependency lock, run `npm ci` before starting dev.

Supported: packaged visual scenes that WebWallGL can render with package-local
resources and built-in assets. SceneScript, host filesystem/network, Steam asset
directories and executable wallpapers are not enabled. Some advanced effects,
package variants, script-dependent behavior or assets beyond the resource budgets will be incomplete
or unsupported. Existing poster-only downloads do not acquire a scene magically;
the bounded helper accepts the standard direct scene.pkg in new downloads.
The renderer has no fixed object-count or total-archive size cutoff; it validates the bounded JSON document and actual resource reads, not the number of scene objects. Workshop downloads keep the full regular file/directory tree as inert local data; file extensions do not decide what is stored. Paths that cannot be represented safely on the local filesystem, aliases, links and inconsistent manifests are refused rather than partly published. A small app-owned receipt and a streamed identity index live outside the original tree. Playback sees only supported project resources through its existing restricted interfaces; an executable is not a wallpaper renderer input. On Windows compatible offline Web projects can resolve nested script, stylesheet and image addresses within their archive. The audio-listener compatibility shim supplies silence, not microphone or system audio. An earlier partial Web copy can be refreshed explicitly without modifying the previous files. Workshop downloads reserve against available space on the app-owned staging volume, not a fixed item size. Checked manifest totals or HTTP Content-Length produce an exact reservation; an HTTP response without a length can use only the currently unreserved space. Downloads share accounting with private scene copies; the existing scene-copy headroom applies to copies only. A cancellation, exhausted grant, or OS write failure leaves the previous wallpaper and previously published Workshop copy untouched. Apply copies only the validated archive extent to app-owned disk storage in cancellable bounded chunks, then keeps only its index and open descriptor. Concurrent copies reserve actual available disk space and leave free headroom; unrelated bytes after the indexed contents are not copied. The opaque frame requests exact indexed entry names over its one-shot scoped MessagePort, neither paths nor native commands. WebWallGL's loose Source reads those entries on demand; the package-byte method is unavailable. At most one resource is read at once, with bounded pending count, entry allocation, request count and transfer totals; these budgets are not a guarantee of decoder/GPU capacity. Two original 60/200 MiB fixture archives render an actual 3072×1728 texture while reading only the active 21 MB resource and its small scene definitions. The persisted wallpaper stays untouched until the actual staged background presents its first frame. A failure before that point keeps the previous background; a later failure after the transition is handled by the normal layer fallback. Initial pause is queued until the renderer has produced its real first frame.

## Calls and boundaries

| Function / caller | Inputs, result and boundary |
| --- | --- |
| workshop_file::open / open_cached_asset | Caller-authorized canonical path, pinned regular handle with final Windows path and single-link checks. Only managed UUID cache playback permits unlink while an old fade still has the handle. Does not select media. |
| workshop_scene::project_package / probe | Manifest-declared plain package or canonical scene.pkg for scene.json manifests. Magic only; not a decoded/confirmed scene. |
| DiskScene::open / check_layout / valid_name | Read and validate only the bounded index and scene.json. One held file as authority; no extraction or nested filesystem open. |
| save_scene / DiskScene::copy_into | On explicit Apply, copy the indexed package to a new private UUID cache entry incrementally, then atomically publish there; normal disk-full is an error. Cancellation before commit prunes the unselected asset. |
| open_wallpaper_scene / read_wallpaper_scene_entry / release_wallpaper_scene | Typed main-window IPC, UUID cache asset to short-lived opaque ticket; requested names match one file's index and byte budgets. No general file/path access. |
| WorkshopCatalog.apply → stageWallpaperApply → actual WallpaperScene layer | Only deliberate Apply stages one in-memory candidate per scope. The actual displayed layer accepts only a painted first frame; failure, scope/account transition or a newer selection removes the uncommitted candidate. |
| mountWorkshopScene / useEntryPort / indexedSceneSource | One opaque offline frame and its MessagePort; only named indexed scene-resource reads through a serial bounded queue. No host paths, connection credentials or storage. A frame's callbacks are checked against its own source/origin. Playback renews its short native lease while mounted, including paused layers; abandoned tickets expire. |
| WallpaperCrossfade / retainableWallpaperSource | At most the current/pending/briefly fading layers; holds Blob/open-video lease until replacement is usable. Reduced motion skips the animation; failure before first usable frame does not commit. |
| WallpaperScene → mountWorkshopScene | Only an app-created blob URL, bounded bytes, app or local group layer. Motion/lifecycle controls own pause and dispose; no application/network writes. |

Regression proof: scripts/fixtures/workshop-scene-apply-smoke.mjs uses the real
catalog/apply and wallpaper-layer UI with mocked Tauri file commands and a
synthetic 271-object particle scene (not a poster). Check changing pixels, old background
on failure, and iframe isolation. Native unit tests separately cover package
bounds and trusted open behavior. No paid Workshop asset or Steam login is needed.
