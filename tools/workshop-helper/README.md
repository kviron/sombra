# Optional protected Workshop helper

This optional companion is a locally built derivative of SteamRE DepotDownloader at
[c553ef4d60c00a4f5fd16c9fe017f569001589ff](https://github.com/SteamRE/DepotDownloader/tree/c553ef4d60c00a4f5fd16c9fe017f569001589ff). The upstream GPL source, license
and reproducible source patch are linked here; no compiled executable is committed.
The supplied copy of LICENSE is upstream's GPL license. A distributor of binaries must
meet the license's corresponding-source requirements.

The Sombra-only mode accepts a single Wallpaper Engine published-file ID, legitimate
Steam Mobile QR authorization, and a fresh staging directory. It only uses the current
account’s allowed access and cannot request a new entitlement. On Windows it remembers only the refresh credential issued to its own Steam Mobile QR login. Windows DPAPI encrypts it for the current Windows user in this Sombra profile. The helper does not read Steam or other applications' credentials, or send its own credential to Sombra's server. If Steam rejects the remembered sign-in, the helper clears it and asks for a fresh QR in the same download. For Workshop content it only writes a bounded selection of direct media
files plus project.json; it does not execute or unpack wallpapers. It validates file
names, destination paths and chunk ranges before the standard download writer. Direct
HTTPS media uses an explicit Steam CDN allowlist, no redirects, and capped streaming.
This is application-level input validation, not a Windows OS sandbox.

From the checkout on Windows x64:

    npm run tauri:dev:workshop

The command builds the pinned helper only when required, validates the result
and starts normal Tauri dev with its verified digest. The first build (or a
rebuild after the helper recipe changes) requires Git and the .NET 10 SDK;
the command does not install either dependency. A cached verified helper
works without checking the SDK. No Steam sign-in is performed by the build.

    npm run tauri:dev:workshop -- --workshop-dry-run

The dry-run prepares and checks the helper but does not open Sombra. Plain
`npm run tauri:dev` never builds a helper; without one it uses the usual Steam
handoff. For non-dev builds use the explicit helper recipe first:

    & .\tools\workshop-helper\build.ps1

Then run the native build from that same PowerShell window so Rust embeds the measured SHA-256. A build without this validated optional resource
keeps the existing Steam handoff. Sombra rejects a bundled helper that does not
match its compile-time digest. Do not copy the stock upstream executable here.
The script does not install or launch the helper and does not sign in to Steam. A distributor must ship the upstream license and the corresponding source for the exact built helper; the build recipe copies the license next to the executable. Use a disposable Windows profile or VM for the first installer-level check, and do not replace the currently installed app.
