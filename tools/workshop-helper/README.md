# Optional protected Workshop helper

This optional companion is a locally built derivative of SteamRE DepotDownloader at
[c553ef4d60c00a4f5fd16c9fe017f569001589ff](https://github.com/SteamRE/DepotDownloader/tree/c553ef4d60c00a4f5fd16c9fe017f569001589ff). The upstream GPL source, license
and reproducible source patch are linked here; no compiled executable is committed.
The supplied copy of LICENSE is upstream's GPL license. A distributor of binaries must
meet the license's corresponding-source requirements.

The Sombra-only mode accepts a single Wallpaper Engine published-file ID, legitimate
Steam Mobile QR authorization, and a fresh staging directory. It only uses the current
account’s allowed access and cannot request a new entitlement. Its login store is in-memory. For Workshop content it only writes a bounded selection of direct media
files plus project.json; it does not execute or unpack wallpapers. It validates file
names, destination paths and chunk ranges before the standard download writer. Direct
HTTPS media uses an explicit Steam CDN allowlist, no redirects, and capped streaming.
This is application-level input validation, not a Windows OS sandbox.

From the checkout on Windows x64, with Git and the .NET 10 LTS SDK installed:

    & .\tools\workshop-helper\build.ps1

Then run the normal native Windows Sombra build from that same PowerShell session so
Rust embeds the measured SHA-256. A build without this validated optional resource
keeps the existing Steam handoff. Sombra rejects a bundled helper that does not
match its compile-time digest. Do not copy the stock upstream executable here.
The script does not install or launch the helper and does not sign in to Steam. A distributor must ship the upstream license and the corresponding source for the exact built helper; the build recipe copies the license next to the executable. Use a disposable Windows profile or VM for the first installer-level check, and do not replace the currently installed app.
