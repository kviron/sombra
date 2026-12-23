# Hosted-only synthetic Sombra Remote QA

This temporary fixture is for a disposable GitHub-hosted Windows runner only.
It must not be started on roman or any user/self-hosted computer. Do not copy it
into the product or released assets. The two QA binaries additionally enforce
GITHUB_ACTIONS=true, RUNNER_ENVIRONMENT=github-hosted, RUNNER_OS=Windows and
SOMBRA_REMOTE_QA=isolated-synthetic-only, normal D:\a workspace/executable
location, visible WinSta0, and a matching visible Default input desktop.
No desktop switching, elevation, focus bypass, or remote network service.

## Required hosted job

Stage these files in a dedicated temporary QA branch directory inside checkout.
Use `windows-latest` GitHub-hosted runner (not self-hosted). Run
`pwsh -NoProfile -File ./qa/native-remote/run-hosted.ps1`
with `SOMBRA_REMOTE_QA=isolated-synthetic-only` set in that job. Exit 77 means
BLOCKED, not PASS; report this clearly and do not bypass the guard.

The script first runs pure parser and native Gate tests (no window creation).
Then two sibling processes in the same runner session:
- `qa_target` creates a single purpose-specific Win32 window that counts only
  Unicode "x" and reports the count via its private synthetic query message.
  It automatically exits after 30 seconds; no networking or user-file access.
- `qa_driver` checks exact target class, title, process identity, visible
  foreground HWND and the production process-tree target guard. Focus is
  requested using ordinary SetForegroundWindow only; if denied, QA blocks.
  It opens the **actual production Status** indicator, checks that the latter
  did not steal foreground and that its own process is denied. With a fixed
  literal Unicode x and foreground check immediately before SendInput, it sends
  one predeclared key pair solely to the fixture window and observes count 1.
  Then BM_CLICK is sent only to the actual local indicator's native button
  (programmatic targeted button click, NOT physical mouse), verifies native
  status revocation, attempts the same gated path (must reject), and verifies
  count remains 1 and status window is gone.

The QA driver references copied **exact production** remote_status.rs and source
excerpts for allowed_target, input_blocked, key_pair, rate limiter, capture-ID
matching and parser. It is not a full Tauri WebView session or WGC capture;
the capture matcher is tested as a pure helper with synthetic values. It cannot
certify end-to-end remote access, real user hardware, exclusive full screen,
or that a previously dispatched OS event can be recalled. Status exclusion
from capture is not asserted here. If no interactive input desktop or foreground
cannot be established, the correct result is BLOCKED.

Source is from dirty original Sombra working checkout at preparation; compare
exact excerpts/current release if release changes after preparation.
