# GIF Provider Implementation Plan

1. Add authenticated GIF search and link resolution to the HTTP API. The common module normalizes inputs and selects the provider. The KLIPY adapter owns credentials, API paths and response mapping. Verify exact URL allowlists, provider responses, anonymous requests and configuration without a key.
2. Extend the existing expression picker with a GIF tab, popular GIFs, text and emoji search. Send the selected publication link as a separate message through the existing message service. Use the same picker in the overlay through scoped IPC. Preserve the active composer draft.
3. Render standalone supported links through the shared message renderer. Resolve them on visibility and load muted media directly from the provider. Keep a working link when the animation cannot load. Verify the client build, Russian and emoji search, and rendering in both chat surfaces.

## Verification

- The local HTTP server authenticated against a temporary Sombra database and used the configured KLIPY test key. Russian and emoji searches returned results, a publication link resolved to an MP4 on KLIPY's CDN, and anonymous and unsupported requests were rejected.
- Chromium used the production build to send a GIF, preserve the draft, decode the CDN video, and confirm the message stored a reference without an attachment.
- The production overlay was tested with simulated native IPC for search, send, draft preservation, and opening an unavailable GIF's source through the main window.
