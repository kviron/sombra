# Sombra Workshop contracts

These are the review boundaries for Windows direct download plus the shared
catalog. A repository build without a verified optional helper keeps the
explicit Steam handoff. No module grants a new Steam entitlement.

| Module | Owns and may depend on | Public input → output | Must not do |
| --- | --- | --- | --- |
| `backend/steam_workshop.rs` | Steam Web API catalog query, allowlisted public metadata, cursor and size normalization | bounded query + sort/type/cursor → typed public items plus optional primary file bytes | expose Steam URLs outside the preview allowlist, secrets, or guess installed/video byte count |
| `model/workshop-service`, `model/workshop-search` | transport selection and search/filter/page orchestration, bounded result count, prior grid during filter refresh and stale-response suppression | filter interactions → catalog results and paging actions | read/download local media, set a wallpaper, know which button a card renders |
| `ui/workshop-entry-card`, `model/workshop-card-action` | common action policy for Workshop, installed and favorite results; visual preview/status slots; poster is an explicit icon and context item, with details in preview; accessibility | typed local/remote item and busy/transfer state → one primary action, optional buttons and the same context menu; single click on a playable local card delegates explicit Apply | run a helper itself, choose a source path, apply on transfer completion, duplicate action branches by tab or offer deletion for unowned external media |
| `ui/workshop-card`, `ui/workshop-preview` | low-level card chrome, preview and explicit poster affordance | prevalidated media/typed state and callbacks → rendered controls | claim a poster is video, execute Scene/Web files, touch credentials or start jobs |
| `shared/ui/media-transfer-indicator` | presentational centering affordance with a single accessible value/label and optional cancellation control; reused by Workshop and chat | known or unknown percentage and optional callback → accessible progress and cancel UI | calculate byte progress, invoke IPC, manage layout outside its host or control focus |
| `model/workshop-transfer-state` | pure attempt- and phase-scoped transition policy | snapshot + attempt/event → new or unchanged snapshot | invoke IPC, manage session credentials or change the wallpaper |
| `model/workshop-download`, `ui/workshop-download` | one app-lifetime native job, channel, cancel/retry/teardown; centered progress/cancel overlay that cannot grow the card, modal for QR alone | published ID → job snapshots/typed error; state → UI | accept late events from a stale attempt/account, log QR contents, apply after completion, let closing/switching catalog cancel the job |
| `model/pending-workshop-download`, `model/workshop-steam-handoff` | ordinary external Steam handoff watcher with bounded retries; life of the open catalog, not the online tab | opened item + scoped catalog scan → whether a matching local project appeared | auto-subscribe, reuse a native attempt, scan arbitrary paths, apply |
| `model/workshop-catalog-cache` | 30-second bounded memory warm-start keyed to scope/source/filter; auth change clears entries before the consumer remounts | source change or native download invalidates all local scope keys before the completion overlay can be acknowledged; prior good snapshot → visible list while authoritative refresh runs | persist private catalog/credentials, reuse a paging cursor, override current scanned state |
| `ui/workshop-catalog`, `model/workshop-installed` | local scan replacement and immediate completion overlay, tabs, installed entry/foreground refresh and confirmed empty state, explicit apply/share | confirmed copy metadata, ordered by local addition in Installed only (12 rows per page); apply failure is one scoped toast and cannot replace the selection; scan snapshots and matching completion → local item list | let an older read overwrite a newer scan/completion, run authentication or serialize whole large videos |
| `ui/wallpaper-catalog-picker`, shared dialog surface, TitleBar | viewport-bounded catalog height across all states, actual titlebar height, a temporary same-material blur painted behind crisp titlebar controls and exclusion from dismissal/backdrop hit area; native drag only for DOM descendants of the titlebar, never React portal descendants | pointer/focus/escape and app bounds → controlled open/close state | close on native titlebar window actions, block titlebar, keep download work alive itself |
| `src-tauri/src/workshop_download.rs` | native owner/argument validation, project-local resource paths, typed IPC result | main window + valid ID/attempt → helper status/job/cancel | process raw helper text, read a user-provided arbitrary file, grant download privilege or wallpaper apply implicitly |
| `workshop_download/win.rs` | verified executable, process permit, timeout, cancellation and staging lifecycle, then publication call | app-owned roots + verified config + bounded request → recognized local item | use stock helper, send raw stdout/credentials, interpret wallpaper project format itself |
| `workshop_download/protocol.rs` | pure bounded parsing for fixed helper status/event patterns | allowlisted lines → safe enums/QR cells/completion marker | launch anything, send raw log text, persist state |
| `tools/workshop-helper` | pinned upstream build, verification/stamp and bounded file writes; helper-owned Steam QR auth | opt-in developer build → byte-verified local capability; fixed Windows request → bounded staged media | install software from dev launcher, read other Steam credentials, ask for a license |
| `WorkshopSessionStore.cs` (helper patch) | app-owned Windows user-scoped DPAPI store, bounded decode and atomic replacement | own Steam QR refresh credential → encrypted local state; rejected authorization → clear | save passwords, forward credentials, save under media tree, share across Windows users |
| `src-tauri/src/wallpaper_catalog.rs`, `src-tauri/src/wallpapers.rs` | canonical, bounded local project recognition and same-ID precedence; explicit application/cache and cleanup | validated installed ID → poster, playable media or reason not playable | execute any Workshop document/script, overwrite selected wallpaper after download, use an unrestricted filesystem scope |
| `src-tauri/src/workshop_video.rs`, `model/wallpaper-media` | managed-video leases, opened authorized file handle and bounded byte-range transfer; client acquisition and cleanup | restricted native selection or preview → opaque per-process ticket → GET/HEAD with 200/206/416 | accept paths via URL/renderer, allocate the whole movie, widen IPC blob caps, expose a directory |
| `src-tauri/src/workshop_ownership.rs`, `src-tauri/src/workshop_removal.rs` | app-written versioned allowlist at publication; explicit managed-copy removal protected by selection refs and open handles; hidden committed cleanup by receipt, direct files only | confirmed local managed ID → unlink only its owned cached item, or ask user to change the wallpaper/close preview | delete external Steam/library files or arbitrary paths, traverse a reparse point, automatically change or stop an active wallpaper |

Review checklist: direct and Steam handoff; same downloaded item in both tabs;
progress/cancel/auth transition and catalog reopen; stale result vs fresh
completion; installed empty CTA, initial skeleton and stable height through filter/pagination; titlebar render/hit test at minimum height; QR allowed but no
credentials in logs; backend schema absent/old-compatible; no Desktop sign-in
or real Steam QR in automated fixtures. Stable branch/release responsibilities
are outside this feature.

## Catalog cache and Apply method checklist

- `changeLocalCatalog` invalidates at mutation boundaries; `startWorkshopTransfer` invalidates on native publication before advertising completion. Every scope rejects obsolete reads; merely warm rows cannot trigger local operations.
- `local_added_at` uses receipt creation for owned copies and filesystem creation for validated external files/directories. `sortInstalledByAdded` only sorts Installed, after filter and before paging; missing dates use title/ID, never Steam publish time.
- `WorkshopCatalogContent.apply` stages and commits only the latest valid request. `workshopApplyFailureDetail` lets only fixed display-safe reasons reach the existing toast; canceled or superseded intents have no failure UI. Scans keep their own error state.

## Selected owned-copy removal

- `preflight` matches a receipt and the selected private asset's exact original/retry origin. It cannot adopt a legacy copy, unmark other references, or alter the selected background. `commit_prepared` rechecks the directory identity, receipt, competing references and open handles before the atomic hide; the pending ticket is cancelable until atomically consumed under the media gate, then removal is irreversible. It is released or expires even on frontend reload.
- `removeWorkshopCopy` and `suspendWallpaperForRemoval` temporarily switch presentation to default without destroying the stored selection. Persist default only after accepted native removal, while the same user intent still owns its scope. A newer staged choice is also authoritative. Rejection or pre-commit cancellation restores the old layer; after successful native commit, a failed preference write keeps fallback visible and reports partial success without trying to remove again.

- `retirement::begin/hide/blocks/retry` journals only the selected app-owned cache UUID and its validated source generation. Persistence before the rename is not proof of removal; a matching quarantined receipt is. Once the proof is committed, cleanup, a failed newer stage, or restart cannot play the retired private selection. A distinct private UUID is unaffected.

## Two-pass method review

1. On the exact candidate, review every changed function in each affected module
   and its direct callers. Check inputs, return/errors, sequencing, ownership,
   cache or concurrency where relevant, and duplication or extra responsibilities.
   Exercise the claimed behavior through the real UI/native boundary or label the
   simulated boundary in the evidence.
2. Apply the findings or record why not, then give the same reviewers the revised
   exact commit and regression results. The reviewers verify closed findings and
   any new changed functions before moving the review branch.
