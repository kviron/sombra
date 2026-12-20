# Live Workshop Scene playback

Sombra recognizes a manifest-declared direct, unencrypted Wallpaper Engine package
up to 16 MiB, containing scene.json and at most 1,024 bounded package entries.
The renderer is WebWallGL 3.3.0, used by Deep Sea Harvest and now pinned here.
Sources and bundled licenses: [renderer notices](../public/notices/workshop-scene-source.txt).
Vite resolves the dependency through its exported package manifest and embeds its declared standalone script as inert text for the opaque render frame. The app does not fetch files out of a raw `node_modules` path. After pulling an updated dependency lock, run `npm ci` before starting dev.

Supported: packaged visual scenes that WebWallGL can render with package-local
resources and built-in assets. SceneScript, host filesystem/network, Steam asset
directories and executable wallpapers are not enabled. Some advanced effects,
package variants, script-dependent behavior or oversize scenes will be incomplete
or unsupported. Existing poster-only downloads do not acquire a scene magically;
the bounded helper accepts the standard direct scene.pkg in new downloads.
The package cap is not a bound on total decoded textures or GPU memory. The persisted wallpaper stays untouched until the actual staged background presents its first frame. A failure before that point keeps the previous background; a later failure after the transition is handled by the normal layer fallback. Initial pause is queued until the renderer has produced its real first frame.

## Calls and boundaries

| Function / caller | Inputs, result and boundary |
| --- | --- |
| workshop_file::open (video, scene probe/read) | Caller-authorized canonical path; opened regular handle with final Windows path, no reparse/shared rewrite and one link. Returns error, does not pick media or determine ownership. |
| workshop_scene::probe → read_project | Direct package filename, bounded size and magic; candidate only, not a decoded/confirmed scene. |
| workshop_scene::read → check_layout/u32_at → import_wallpaper_catalog | Bounds file and entry names/ranges/scene JSON before handing bytes onward; no extraction or nested filesystem open. |
| save_scene → save_typed_bytes → read_wallpaper | Named internal MIME and UUID asset under the normal private wallpaper cache/quota. Does not expand general import MIME detection. |
| WorkshopCatalog.apply → stageWallpaperApply → actual WallpaperScene layer | Only deliberate Apply stages one in-memory candidate per scope. The actual displayed layer accepts only a painted first frame; failure, scope/account transition or a newer selection removes the uncommitted candidate. |
| mountWorkshopScene → frameMarkup / runtime | Transfers the package ArrayBuffer to one opaque, tightly CSP-scoped frame; source and origin checked on completion, timeout and cleanup. No host paths, access tokens, storage bridge or event forwarding. |
| WallpaperCrossfade / retainableWallpaperSource | At most the current/pending/briefly fading layers; holds Blob/open-video lease until replacement is usable. Reduced motion skips the animation; failure before first usable frame does not commit. |
| WallpaperScene → mountWorkshopScene | Only an app-created blob URL, bounded bytes, app or local group layer. Motion/lifecycle controls own pause and dispose; no application/network writes. |

Regression proof: scripts/fixtures/workshop-scene-apply-smoke.mjs uses the real
catalog/apply and wallpaper-layer UI with mocked Tauri file commands and a
synthetic particle scene (not a poster). Check changing pixels, old background
on failure, and iframe isolation. Native unit tests separately cover package
bounds and trusted open behavior. No paid Workshop asset or Steam login is needed.
