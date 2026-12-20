# Local Workshop Web wallpapers

Web playback supports offline HTML and CSS, including animation and direct passive raster resources. It does not execute project JavaScript, WebGL pages, media, navigation, external styles, fonts or other fetches. Steam may label both supported and unsupported projects as Web. Use the existing explicit poster action when playback is unavailable.

The native packager opens only the project-authorized local files and builds a typed bounded envelope. Its header probe is not a validation decision; the frontend checks the envelope, parses markup as inert data with pinned parse5, and builds only fresh allowed nodes and CSS, preserving safe HTML/body classes and styles. Missing local CSS or a project with no supported content is rejected before changing the selected wallpaper.

The renderer is a sandbox iframe with an opaque origin, restrictive offline CSP, and neither app IPC nor credential/storage access. The only generated script has a fresh CSP nonce and reads one boolean playback message from its parent to pause the existing CSS animations. It never evaluates Project JavaScript or sends events back. The default motion policy, reduced motion and activity/pause controls are applied without restarting a running document.

Dependency licenses: [parse5 MIT](../public/notices/parse5-MIT.txt), [entities BSD-2-Clause](../public/notices/parse5-entities-BSD-2-Clause.txt).
