# User and session backend

Run `npm.cmd run build`, `cargo test --offline`, `cargo build --offline`. Start `target/debug/mines-chat.exe` for desktop, or `npx.cmd vite --host 127.0.0.1` for browser (Vite starts/proxies the Rust service). `node check-login.mjs` verifies development/production HTTP proxies. Use one database process at a time.

## State event stream (since 0.1.50)

Servers advertising `state.features.stateEvents:true` support `GET /api/events` as a cookie-authenticated Server-Sent Events stream. Use the same human `mines_session` cookie as `POST /api`; no Bearer/bot credentials or query parameters are accepted (401). Requests with `Sec-Fetch-Site: cross-site` or an Origin naming a different host are rejected (403). There is no CORS grant. Invalid, expired and revoked sessions return 401 on connection; established streams close on revocation or the next authentication heartbeat (at most ten seconds). A connected stream maintains human presence and ordinary session activity.

Each authenticated connection starts with `event: ready` and `data: {}`. Actual changes to that user's visible state produce `event: invalidate` and `data: {}`. Events contain no user, room or message IDs, private content, tokens or durable replay cursor. The client fetches the ordinary authorized `state` snapshot on **every ready and invalidate**, including every reconnection. Duplicate/coalesced invalidations are allowed. Fetch one snapshot at a time and remember a pending invalidation during a fetch. Stop/cancel streams on logout, account/server change or unmount. An unsupported server continues to use the existing polling fallback; normal event-capable operation has no recurring state polling.

The server coalesces mutation generations in a single-slot watch channel. Subscribers compare hashes of their own authorized compact snapshot only on possible mutations or ephemeral lease expiry; unrelated private changes do not emit events. Reads such as `state`, `bot_get_updates` and voice polling do not signal mutations unless they change presence or visible voice status. Online last-seen heartbeat timestamps are excluded from the comparison to avoid an invalidation/snapshot feedback loop; the fetched DTO still contains real timestamps. Typing/activity, presence, voice leases and call cleanup schedule metadata-only expiry checks, without periodic snapshot rebuilding. Keepalive comments arrive at most every ten seconds. Limits are four streams per session, eight per user and 256 total; excess connections return 429. Cancelling the response immediately releases its slot.

Reverse proxies must forward `/api/events` to the same API backend, disable response buffering/cache and permit long-lived responses. The backend sets `X-Accel-Buffering: no` and `Cache-Control: no-store`; an explicit nginx location can use `proxy_buffering off; proxy_cache off; proxy_read_timeout 60s;`. Preserve the existing cookie and forwarding configuration. A backend restart closes streams; clients reconnect and refresh a full snapshot.

## Storage and DTOs

`MINES_DATA_DIR/mines-db.json` (default `data`) is a versioned JSON database for this single-process application. Writes replace the file atomically; failed requests roll back memory. Version 2 adds sessions and migrates existing users without deleting groups or messages; old JWTs deliberately require a new login. Back up the private data directory; never serve it as static files. This is not a distributed production database.

UserRecord: UUID id; display name (2–32 characters); normalized unique email; password hash and unique salt; bio (up to 190 characters); created_at (Unix seconds); legacy version. Passwords use PBKDF2-HMAC-SHA256 with 600,000 iterations and constant-time verification. CredentialsDto validates input types; ProfileDto rejects unknown fields so callers cannot change credentials or IDs through profile editing. UserDto exposes only id, name, bio and created_at; email is available in private account responses and authorized superadmin operations. Password hashes and salts never appear in responses.

Session: UUID id, user_id, SHA-256 token_hash, client device description, created_at, last_seen, expires_at. Token is two random UUIDv4 values; only its hash is stored. Each login creates an independent session, lasting at most 30 days and expiring after 7 days idle. Activity is persisted at most once per minute. Expired records are pruned on login. Revocation takes effect on the next request or stream heartbeat. Device labels are descriptive client metadata, not proof of identity.

Browser sessions use HttpOnly, SameSite=Strict cookies; tokens never reach JavaScript. HTTP ignores tokens in request bodies, rejects cross-site fetches, and marks responses no-store. Set `MINES_SECURE_COOKIE=1` behind HTTPS in deployment; local HTTP development defaults to non-Secure cookies. Desktop Tauri uses the same server session through IPC and keeps its bearer token in the local webview profile. This desktop storage is not an OS credential vault; protect the OS account and profile. No secrets are embedded in the frontend bundle.

All application screens are behind a server session check, except login/registration. Loading and connection errors never reveal chat content. Expired/revoked sessions clear the UI and show login; direct hash navigation cannot bypass the guard.

## API

POST /api JSON `{op,...fields}`; HTTP authentication uses its cookie; Tauri IPC additionally supplies `token`. Responses are `{data}` or `{error}`; HTTP session failures use 401.

- register / login: name (registration), email, password. HTTP returns user and sets cookie; IPC returns user and token.
- me: own UserDto and email. state: own groups/dialogs/messages and public user directory.
- History is paged. `state.messages` carries only the last 50 messages of each channel (insertion order is chronological); `state.historyTruncated` lists channels whose history is longer, so a client knows it can load more. `messages_page {channel,before?,limit?}` returns `{messages,hasMore,nextBefore}`: `before` is the id of the oldest message the client already holds (an id cursor, never a timestamp — two messages can share the same `time`, and ids are not sortable), `limit` defaults to 50 and is clamped to 1–100, `nextBefore` is the id to pass next. The page is ordered oldest → newest so a client can prepend it as is; an unknown `before` (message deleted or no longer visible) fails with `HISTORY_CURSOR_INVALID` instead of silently returning a different page. Unread and mention counts stay computed on the whole history, never on the loaded page, and reply previews still resolve even when the referenced message is outside the page.
- Local group RBAC implementation (not yet deployed): `groups[].roles`, `memberRoles`, `rolesRevision` and requester-specific `permissions`. Twelve management permissions independently gate group name/avatar, channel creation/rename/delete, email invitations, invite rotation, removal, message moderation, sticker packs and bot installations. Role CRUD/assignment is owner-only, membership-scoped and revision-checked; never trust DTO permissions sent back by clients. See `GROUP-ROLES.md` for operations, migration, ordinary-member invariants and local verification.
- `state.chatPreferences`: private account settings `{revision,notifications:{direct,groups},dialogs:{[dialogId]:{pinned,muted}}}`. Defaults: notification categories enabled, no pinned/muted dialogs. Not included in public UserDto.
- `set_notification_preferences {direct?:boolean,groups?:boolean}` and `set_dialog_preferences {dialog,pinned?:boolean,muted?:boolean}` require a human session and at least one strict boolean field. Dialog updates require membership. Both patch existing values, atomically persist them, increment revision and return the whole normalized settings object. Clients must not replace newer settings with a delayed older state snapshot. Bot tokens cannot change these settings.
- update_profile: profile `{name,bio}`.
- `set_profile_birthday {birthday:"YYYY-MM-DD"|null}` saves or clears the signed-in user's private date of birth. Dates must be valid and cannot be in the future. The field is returned at the top level of the owner's `me` and `state` responses, and is excluded from public user records.
- sessions: owned active session DTOs, with current flag; never token hashes.
- revoke_session: session_id, ownership checked.
- logout: current session only. logout_all: all account sessions.
- change_password: current_password, password; verifies old password and revokes all sessions.
- create_group, join_group, create_channel, create_dialog, message: existing membership/ownership checks apply.
- invite_group_member: `group` and either `email` of an existing account or `users`, an array of 1–9 human account IDs. Requires `members.invite`. User IDs are validated before any are added. Repeated invitations succeed without duplicating membership.
- update_group: `group` and at least one of `name` or `avatar`. The owner can set a name of 1–60 characters after trimming and set an avatar using a PNG, JPEG or WebP data URL. An empty avatar removes it. Returns the saved group.
- `delete_channel` takes `group` and `channel`. The owner can remove the channel and its messages and bots. Connected users leave that voice room.
- `update_message {message,text}` changes the text of a message sent by the authenticated author. `delete_message {message,for_everyone?}` hides a message for the current account by default. Only the author can remove it for everyone.
- `import_sticker_pack` accepts a `pack` name, a batch of `stickers` with `name`, `image` and optional `keywords`, and an optional `group`. Names and keywords from the archive manifest are matched against the current draft. Reimporting the same image under the same pack and name updates its keywords. With a group, its owner manages the pack and members can send it in that group. Otherwise it belongs to the authenticated user's library.
- `state {sticker_assets:true}` returns pack entries without image data. Use `sticker_image {sticker}` to load an image from your library or accessible messages. `remove_sticker` and `remove_sticker_pack` remove entries from the library and preserve images already sent.
- `state.features.stickerPackEditing` advertises personal pack editing. `rename_sticker_pack {packId,pack,name}` preserves the pack ID, publication and existing installs. `save_sticker_item {packId,pack,sticker?,name,keywords,image?}` adds an item when `sticker` is omitted and requires an image for new items. Replacing an image gives it a new sticker ID and preserves the previous image for sent messages and existing installs. `remove_sticker_items {packId,pack,stickers}` archives the selected IDs in one operation. To remove every item, use `remove_sticker_pack`. All edits require ownership of the personal pack.
- `state.features.stickerDrafts` enables generation in the personal pack editor when the existing Sombra sticker bot is configured by `SOMBRA_STICKER_BOT_ID`. `create_sticker_draft {packId?,name?,prompt,references,previous?}` accepts an owned pack ID or a new pack name, up to three PNG/WebP references, and an optional previous turn in the same scope. `get_sticker_draft {id}` returns the status, answer and generated WebP previews only to the same account. `apply_sticker_draft {id}` imports the previews into the still-owned pack or creates the named personal pack and is idempotent while the draft is retained. The draft expires after 30 minutes or on server restart.
- `bot_claim_sticker_draft`, `bot_authorize_sticker_draft` and `bot_finish_sticker_draft` are available only to the configured modern bot. The lease is bound to the bot token and the current human session. The worker receives only the chosen pack's names and up to eight total references. Hermes uses its configured image provider and exposes only the scoped pack-list and image-generation tools for these turns. The backend validates and normalizes up to four generated PNGs to WebP up to 512 px and 256 KiB. Only an authenticated user can apply the output to the pack.

- `state.features.botStickerManagement` advertises owner management of bot private stickers. `get_bot_stickers {bot}` returns `{stickers: Sticker[]}` for all nonarchived private stickers owned by that bot, with catalog metadata and without image bytes. Load images/previews through `sticker_image` / `sticker_thumbnail`; the enabled modern bot's active human owner has preview access without adding the stickers to their own library or granting send rights. `manage_bot_stickers {bot,action,...payload}` returns `{ok:true}` and supports only `import_sticker_pack`, `rename_sticker_pack`, `save_sticker_item`, `remove_sticker_items`, `remove_sticker`, and `remove_sticker_pack` with their existing payloads and validation. Mutations act on the bot's library, retain sent/archived image behavior, reject group scope and unknown fields/actions, and require the same human owner session as bot settings (`BOT_SETTINGS_FORBIDDEN` for other owners, `BOT_STICKERS_INVALID` for invalid dispatch).
- `bot_get_stickers {}` requires the enabled modern bot's Bearer token and returns `{stickers:[...]}` for its current private nonarchived library. Rows include `id`, `name`, `keywords`, `pack`, `owner` and catalog metadata, with no `asset` or `image`; identity/group override fields are rejected. `bot_reply` may send only that authenticated bot's own private nonarchived stickers, retaining the existing one-sticker-per-response limit and idempotent delivery. Refresh the runtime catalog to pick up owner edits, replacement IDs and removals.
- When `state.features.stickerThumbnails` is true, `sticker_thumbnail {sticker}` returns `{image}` with a static WebP data URL (up to 128 pixels on the longest side). Access matches `sticker_image`. A source that cannot be decoded returns `STICKER_THUMBNAIL_UNAVAILABLE`. A full processing queue returns HTTP 429 with `STICKER_THUMBNAIL_BUSY`.
- `state {avatar_assets:true}` returns `me`, `users[]` and `groups[]` with `avatar:""` and an `avatarHash` (base64 SHA-256 of the stored data URL) instead of the inline picture, and sets `features.avatarAssets`. Without the flag the snapshot keeps the inline data URL, so an older client is unaffected. A polling client should cache by hash and call `avatar_file {kind:"user"|"group", id, sha}` once per version; the response is `{kind,id,sha,data}` and the hash must still match the current record, otherwise `AVATAR_NOT_FOUND` (HTTP 404). Account avatars are visible to any signed-in session, group avatars only to members. The hash is a cache key, not a capability: the session and membership are checked on every request.

Email verification, password recovery, MFA, encrypted credential vault, multi-process storage and a production abuse-control service remain outside this implementation. Existing login throttling is process-wide.

Discord is a behavior reference, not a claim about its private database: independent device sessions and remote logout, with password changes revoking all sessions. Official reference: https://support.discord.com/hc/en-us/articles/360039213771-QR-Code-Login-FAQ .

Visual lock: picture-1 retains the compact black chat and sidebars; picture-2 retains the voice gradient; picture-3 supplies the account modal, divided profile/security sections and device controls. Authentication intentionally replaces the old public demo screen.

## Temporary calls in direct/group dialogs

`dialog_call_start {dialog,video:boolean}` creates or returns the existing in-memory call for a dialog. It does not create a permanent channel. `dialog_call_decline {call}` dismisses the invitation for the current account only; the call remains available for later joining. `dialog_call_cancel {call}` removes an empty call only for its original caller.

`state.dialogCalls` exposes only calls belonging to dialogs the requester belongs to: `{id,dialog,caller,video,created_at,participants:string[],declined:string[],empty_since?}`. The caller must not show an incoming invitation to themselves. `voice_join`, `voice_poll`, `voice_signal`, `voice_leave` use `room:call.id`, reuse the existing authenticated WebRTC signaling and ICE/TURN credentials, and enforce dialog membership. Dialog calls allow ten peer connections; permanent group voice rooms retain their eight-peer limit.

Presence is leased for 20 seconds. A call is removed 60 seconds after the last live peer leaves (or its lease expires), including never-answered calls after their initial empty timeout. The server runs a one-second cleanup timer independent of requests. Restart discards ephemeral calls and signaling; it does not modify dialogs/messages. Declining never removes other participants. Joining clears the current account's decline and does not require a new invitation.

The client presents audio/video header controls, a central incoming-call dialog, answer-without-camera for video calls and a join-later banner. New-dialog selection uses accepted friends and members of shared groups, with up to nine other people. Multiple selections create a group dialog. Camera and microphone permissions are required before publishing media.

## Message attachments

`message` accepts optional `attachment:{name,data,mime?}`. `data` is raw standard base64; the server ignores the client MIME hint, accepts at most 10 × 1024 × 1024 decoded bytes, and allows attachment-only messages. The HTTP JSON body limit is 15 MiB (including base64 overhead). Access is checked before storing bytes.

Files live privately in `MINES_DATA_DIR/message-attachments/<UUID>` (directory 0700, files 0600 on Linux). Database/history contain only `{id,name,size,mime,expired}` metadata. PNG/JPEG/GIF/WebP signatures permit raster previews; all other files are downloadable binary data, never embedded HTML/SVG. `attachment_file {message}` returns `{data,mime,name}` only for a message visible to the authenticated account, including hidden-message checks. New raster uploads can include display-oriented `width` and `height` in message metadata. Servers advertising `features.attachmentMetadata` include the attachment `id` in file responses requested with `with_attachment_id:true` and support `attachment_file {message,metadata_only:true}` to recheck the visible attachment metadata after a transfer. Downloads use no-store responses. Desktop saves through `save_message_attachment` into Downloads with sanitized unique names and no overwrite or automatic execution.

When `state.features.messageAttachments` is enabled, the composer accepts up to ten files per message through the file picker, paste and drag-and-drop. Drafts belong to their conversation. Files in a batch upload individually through `upload_message_attachment {channel,attachment:{name,data,mime?}}`. Each response contains an `id`. Publish one `message` with the ordered `attachment_ids`, optional caption and usual reply and mention fields. Staged IDs are scoped to the sender and channel and expire after one hour. Retrying publication with the same ordered IDs and payload returns the original acknowledgement. File transfers use a 90-second timeout.

An album in history carries an ordered `attachments` array. Its `attachment` field describes the first file for compatibility with older readers. Read a specific file with `attachment_file {message,attachment_id}`. Omitting `attachment_id` selects the first file. Single-file sends still use `message {attachment}`.

Retention: `deploy/cleanup-attachments.py` removes only regular UUID-named message files older than 30 days, leaving messages, stickers, avatars and the database untouched. The monthly cron runs at 03:17 server time on day 1; a file can therefore remain for up to roughly 60 days. `--dry-run` makes no deletion. Missing files are exposed as expired metadata in history. Tests: `node check-attachments-browser.mjs`, `node --test check-attachment-composer.mjs`, Rust attachment tests and Linux `deploy/check_cleanup_attachments.py`.

## Profile covers (local implementation, not deployed)

All public UserDto paths (me/state/login/register/directory) now include `coverSupported:true` and optional `cover:{id,mime,width,height,crop,animated,bytes}`. Legacy users have no `cover` field; no body, file path or integrity hash is exposed. Clients must disable cover controls when `coverSupported` is absent/false and must not probe legacy servers with new operations. Avatar validation and its existing API remain unchanged.

- `set_profile_cover {cover:{dataUrl,crop:{x,y,width,height}}}` sets only the authenticated human account's cover; `cover:null` deletes it. Returns `{user:UserDto}`. No target-user field is used.
- `profile_cover {user,coverId}` requires a human session and a currently visible active directory user (disabled bots excluded). The ID must match that user's current cover; stale IDs fail. Returns `{id,user,mime,width,height,crop,animated,bytes,data}`, with raw standard base64 `data`. Fetch only when opening a profile; never inline bodies into polling state.

Strict PNG/JPEG/WebP/GIF base64 data URIs only, matching signatures and actual codec decode; no SVG, HTML or remote URLs. Maximum decoded size 2 MiB, dimensions 2048 per side, static 4 million pixels, decoder allocation budget 64 MiB. Before any GIF codec/LZW work, a bounded raw-container preflight checks every image descriptor lies inside the logical canvas, at most 240 frames and 60 million logical-canvas-pixels × frames, and all color tables/subblocks fit the input. Actual validation then sequentially decodes every frame and verifies the frame count agrees. GIFs retain **exact original bytes**, including frame delays/loop instructions, with percentage crop metadata, never a flattened/reencoded canvas. Animated PNG/WebP are rejected. Crop values must be finite percentages, nonnegative origin, positive size, wholly within 100%, and source-pixel crop aspect 3:1 within 0.5%. Square/portrait GIF sources are allowed with an appropriate crop. Frontend static output is 1200×400 with full crop; avatar output remains 256.

Private assets live under `MINES_DATA_DIR/profile-covers/<generated UUID>` (0700/0600 on Unix), never a caller-provided path; symlink/reparse directories/files are refused. SHA-256 and byte counts verify reads. Write new asset, commit database, then remove old asset; failed database save restores memory and removes the new orphan while preserving the old asset. Back up this directory with the database. HTTP responses retain existing no-store policy; diagnostics contain operation names/categories only, no upload body or asset identifiers. No deployment or schema-wide data rewrite is required.

## Voice and video

Voice rooms now use WebRTC audio/video (up to eight participants), with authenticated `voice_join`, `voice_poll`, `voice_signal`, and `voice_leave` operations in the Rust service. Room membership and session ownership are checked; signaling stays in memory and expires after 30 seconds. Presence expires after 20 seconds without polling. Audio/video travel between peers, never through the JSON database. See https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Signaling_and_video_calling .

Open a voice channel and choose Join. Camera starts with its button. Settings → Voice and video offers microphone, speaker and camera selection, volume, echo cancellation, noise suppression and local device tests. Input, output, audio processing and an active camera update during the call. If the camera is off, its selection applies when it next turns on. Closing settings stops test previews. Leaving the call or logging out releases devices. Speaker selection depends on browser support.

`voice_join` and `voice_poll` accept optional `muted` and `deaf` booleans for the caller's connection and return these flags with each peer. Deafen suppresses both incoming audio and the local microphone. The `muted` flag records the separate microphone toggle.

For P2P rooms the server returns `iceTtlSeconds` whenever it issues temporary TURN credentials. The client requests fresh credentials at 80% of that lifetime by adding `refreshIce: true` to its next authenticated `voice_poll`. Ordinary presence polls retain the static ICE list. New connections and ICE restarts use the most recent credentials. A server that omits the TTL keeps the original join-only behavior.

P2P clients advertise `iceVersion: 2` on SDP offers and answers. Each offer carries a fresh `connectionId`; its answer and candidates echo it. After a peer advertises v2, candidates may arrive as an ordered `candidates` array of up to 16 items. Older peers receive individual `candidate` messages. An in-place restart offer includes `restartOf`, the preceding exchange ID. Only the original offerer initiates it. The answering peer can request recovery with `restart` and request a replacement connection with `replace: true` if the restart fails. The API forwards these payloads through the existing signaling mailbox.

`state` includes `voicePresence`, a map from voice channel IDs to live members of each room. Each entry exposes a user ID and mute/deafen flags. Only rooms in groups the requester belongs to are included. Presence expires after 20 seconds without polling.

### Room music

`music_state` and `music_command` return the current track and the upcoming queue. Tracks may include `artist` and `coverUrl` when the provider supplies metadata. Cover URLs use HTTPS on the Yandex artwork hosts.

`music_command` with `action: "shuffle"` permutes the upcoming queue for the room. The current track, playback state and position are preserved. Like the other music commands, it requires an active voice session in the room.

### LiveKit pilot

Create a regular voice channel called `LiveKit` and set `MINES_LIVEKIT_ROOM` to its channel ID on the Sombra server. Set `MINES_LIVEKIT_URL` to the client-facing `wss://` URL and put the matching `MINES_LIVEKIT_KEY` and `MINES_LIVEKIT_SECRET` in the private server environment. Local smoke tests also accept loopback `ws://`. With the room variable absent, ordinary voice signaling applies to every channel.

For the configured room, `voice_join` requires `supportsLiveKit: true` and returns `liveKit: {url, token}` after the usual membership and capacity checks. The signed token expires in two minutes and grants room access and microphone publishing. The client connects directly to LiveKit for audio and signaling and uses `voice_poll` every five seconds for Sombra presence. The pilot supports audio only. Other rooms and dialog calls retain P2P.

For a private Windows pilot over Tailscale, terminate WSS through Tailscale Serve and point it at LiveKit's local HTTP port. Configure LiveKit to advertise the Windows Tailscale IP for ICE and allow its ICE/UDP and ICE/TCP ports through the Windows firewall and tailnet policy. Test clients need access to the tailnet. Check signaling and media from a second device before setting the VPS environment.

Local smoke test: build the Rust server with `cargo build --locked -p sombra-server`, set `SOMBRA_LIVEKIT_BIN` to the local LiveKit server binary, and run `node scripts/check-livekit.mjs`. It creates a temporary group, starts both servers and verifies bidirectional audio using two Chromium clients.

For multiple computers all clients must use the SAME backend/database. Deploy only `mines-server` and the HTTPS API gateway as described in DEPLOY.md; installed clients use a native HTTP cookie jar against that shared `/api`. The deployment does not serve a browser build. Separate desktop instances currently keep independent embedded databases; they do not discover each other. Do not run two writers against the same database.

Configure static ICE servers with `MINES_ICE_SERVERS`, a JSON array of RTCIceServer objects. To issue per-user coturn credentials, set `MINES_TURN_URLS` to a JSON array of TURN URLs and `MINES_TURN_SECRET` to the coturn REST shared secret. An authenticated `voice_join` adds a TURN entry valid for 12 hours to the static ICE servers. The default configuration has no ICE servers. The active deployment is documented in [SOMBRA-SERVER.md](SOMBRA-SERVER.md).

Visual lock: reference/picture-2 owns the purple voice-stage gradient, centered join button and right-side text chat; picture-1 owns the black compact sidebars; picture-3 and attachments/picture-11 own the dark settings modal, device rows and purple volume slider. Existing account controls remain intact.


## Room chat, friends, stickers and bots (schema 3)

The same Rust service now persists per-message per-user emoji reactions, image stickers, friend requests/acceptance/removal, and scoped bot connections. State only exposes messages of joined rooms/dialogs; sticker images are visible to their creator and recipients of accessible messages. Reactions can be toggled by the current user, never on inaccessible messages. Existing databases gain empty collections without replacing accounts/history.

Operations: `reaction {message,emoji}`, `create_sticker {name,image}` (PNG/WebP data URL; custom library capped at 100), `message {channel,text?,sticker?}`, `friend_request {user}`, `friend_accept {id}`, `friend_remove {id}`, `create_bot {channel,name}`, `delete_bot {id}`. Only group owners create bots. Bot token is returned once, stored hashed, and delivered without changing the user's session cookie. Bot HTTP authentication uses Authorization Bearer, never the user session. See BOTS.md and bot-worker.mjs for the external AI adapter contract.

Static PNG and WebP files can be imported individually or as a ZIP pack. Clients normalize newly imported images to the Telegram static sticker dimensions. Personal packs follow the account, group packs are available in their group's channels, and received messages retain their images after removal from a library. Backups of the data directory must include the sibling `sticker-assets` folder.

Validation: 5 Rust tests (including membership rejection, reaction toggle, sticker validation, friendship consent, bot scope/revocation and restart persistence); production build browser test in check-social-browser.mjs (two accounts, HTTP bot token, reactions, sticker send, friends, settings/devices, reload); voice browser regression (two peers, audio/video RTP, mute/leave/cleanup). QA data is isolated in social-qa/data-*; screenshots in social-qa and voice-qa.

Visual comparison: fresh chat, settings, sessions, devices and friends screenshots retain the source three-column geometry, dark palette and compact header; settings use the same matte material. Fresh voice screenshot retains reference/picture-2's purple stage and right-side chat. Hash icons and duplicate room introduction are removed per attachments 13–14; no paid/store/quest sections added.

## Group/dialog integration audit

`create_group` and `join_group` return the saved group; `create_channel` returns the saved channel. The UI selects these IDs directly instead of assuming that the last list item belongs to the current request. Responses are sent only after storage succeeds. Dialogs already return their persisted identity and reuse existing two-person conversations.

Validation: `cargo test --offline` covers group membership, inaccessible messages, repeated invitations, dialog reuse and reopening the database with saved messages. `node check-social-browser.mjs` also exercises group/channel creation through the production UI, two-account group and private messages, reload and screenshots. Test accounts use isolated QA data directories.

The storage remains the existing local JSON database, not PostgreSQL or a deployed Internet service. Different computers must connect to one shared backend as described above; independent embedded desktop databases do not synchronize.

## Message replies and forwards (local, not deployed)

- `state.features.messageReferences` advertises support. `MINES_MESSAGE_REFERENCES=0` disables both writes without removing metadata from existing messages. If the capability is absent or false, clients should not send the new fields or operations.
- `message {channel,text?,attachment?,sticker?,mentions?,replyTo?:messageId}` retains its existing `{ok:true}` response. `replyTo` must identify a visible message in exactly the same channel or dialog. State exposes `replyTo:{id,author,text}` (author is the user ID, text is a live preview of up to 200 Unicode characters and can be empty). A deleted or locally hidden source exposes `{id}` only; no embedded attachments, stickers, reactions, mentions or nested references. Invalid/unavailable IDs return `MESSAGE_REFERENCE_UNAVAILABLE` (404).
- `forward_message {message:messageId,channel:existingChannelOrDialogId,comment?:string}` returns `{messages:[forwardedMessage, optionalCommentMessage]}` under `data`. The human session must see the source and have access to the destination. Missing, inaccessible or locally hidden sources share `MESSAGE_REFERENCE_UNAVAILABLE`; nonexistent/inaccessible targets share `MESSAGE_FORWARD_TARGET_UNAVAILABLE` (404). Comment text is trimmed, optional when blank, and limited to 2000 Unicode characters; invalid input returns `MESSAGE_FORWARD_INVALID` (400).
- Forwarding is text-only: attachment/sticker/GIF or media-only sources return `MESSAGE_FORWARD_MEDIA_UNSUPPORTED` (400) rather than creating a reference to protected bytes. The independent, immutable snapshot is sent by the forwarding account and exposes `forwardedFrom:{author:userId}` without source conversation or message IDs. Copied text does not activate mentions or bots, and metadata from the original message is not copied. The optional separate comment follows normal text processing; it is written immediately after the forward in the same atomic database commit, or neither is written.



## Group conversation metadata and agent details (deployed in 0.1.48)

These additions were deployed on 2 December 2026. Binary verification and rollback details are recorded in `SOMBRA-SERVER.md`.

- Group `Dialog` includes optional `description`. `update_dialog {dialog,revision,name?,avatar?,description?}` is owner-only for human group dialogs with 3–10 members. Names are 1–60 characters, descriptions at most 500 characters. Raster avatar validation and revision conflicts retain the existing contract. The response is the updated dialog, including its incremented revision.
- `invite_dialog_members {dialog,revision,members:string[]}` adds human users to an existing group dialog. Only its owner may invite. Empty selections, missing users, bots, duplicate/existing members, stale revisions and totals above 10 members are rejected atomically. The response is the updated dialog. UI candidates come from the already-visible user catalogue.
- Private `ChatPreferences.aiAgentDetails` accepts `none`, `brief` or `detailed` through `set_ai_agent_preferences {mode}`. Missing values mean `none` for existing and new accounts. The default is omitted from normalized preferences. Updates preserve notification and dialog preferences and increment the shared preference revision.
- Invocation-authorized `bot_trace_event {update_id,event}` records tool call IDs/names/status/arguments/results or SDK-exposed reasoning text. `ChatMessage.botTrace` is updated when a tool finishes after the first response has already been sent. Limits are 64 events, 64 KiB per event and 128 KiB per invocation. Hermes redacts credential fields, complete authentication/cookie header lines, recognizable token strings and binary data before transmission. Oversized records carry a visible shortening marker.
- Trace display preferences control the client presentation. The server continues retaining shared message trace data. They do not constitute a permission boundary between members of the conversation. Older clients need an update to apply the new default-hidden presentation.

Frontend regression check: `node scripts/check-conversation-details.mjs` uses real Sombra components in Chrome with a substituted API. It covers nested settings/invitations, emoji/avatar selection, file and clipboard cropping, focus restoration, member navigation/search/loading skeletons and the three trace modes with internal scrolling.


## KLIPY clips and memes (deployed in 0.1.48)

`gif_search {query,kind?:"gif"|"clip"|"meme"}` now normalizes all three media kinds through the existing authenticated service. An absent kind preserves the GIF route. `gif_resolve {link}` infers kind from strict KLIPY publication paths (`gifs`, `clips`, `static-memes`). The key stays server-side. GIFs retain the existing v2 search route, clips and memes use v1 search/trending/items.

`state.gifProvider` advertises optional `kinds` and `linkPrefixes`. Clients only expose new media tabs when the server advertises them. Items retain existing fields and add `kind`, optional `image`, and `previewType` (`image` or `video`). A meme has an empty `video` plus its image URL. CDN URLs and their parameters are passed through unchanged after host validation. Search attribution suffixes are preserved in publication links when the items endpoint returns a canonical slug.

KLIPY stickers use `gif_search {query,kind:"sticker"}` and resolve through the same endpoint at publication paths under `https://klipy.com/stickers/`. A sticker has a transparent-capable image in `image`, a thumbnail in `preview`, and an empty `video`. The client shows the KLIPY source inside the sticker picker when `state.gifProvider.kinds` includes `sticker`.

Messages still contain only the public link. Media bytes load directly from the provider CDN. Clip messages require a user gesture to play and start muted; native controls allow sound. Still memes render as images. The overlay forwards the selected media kind through its existing scoped bridge. Existing installed clients continue handling GIFs.

The ignored Rust test `live_clips_and_memes_search_and_restore_from_publication` can be run with a configured server-side API key to verify real search and items responses. No key or media bytes are stored in the repository.

## Superadmin account operations

The server permits these operations only for the human account identified by `SOMBRA_SUPERADMIN_ID`. Missing sessions return 401 and other accounts receive 403.

- `admin_list_users {query?,offset?}` searches names and email addresses. It returns up to 25 human accounts with `previousOffset` and `nextOffset`.
- `admin_user_details {user_id}` returns the account card and active session metadata. Account cards include email and birthday for the superadmin. Password material and session tokens are excluded.
- `admin_update_user {user_id,profile}` accepts a nonempty patch of `name`, `email`, `bio` and `birthday`. A null birthday clears it. Email changes are normalized and must be unique.
- `admin_set_user_blocked {user_id,blocked}` removes all existing sessions when blocking. The account cannot sign in until unblocked and must then start a new session. The superadmin cannot block their own account.
- `admin_revoke_user_session {user_id,session_id}` ends one session of the selected account. Session revocation also terminates its SSE connection.
- `admin_request_password_reset {user_id}` requests delivery of a password reset email. The operation returns 503 when delivery is unavailable.

Successful administrative mutations are recorded in the private database audit log with the actor ID, action, target ID and timestamp. The log retains the latest 500 entries.

### Серверные интеграции для суперадмина

- `state.features.serverAdministration` выдаётся для текущей пользовательской сессии. Права определяет серверное окружение, а не поля запроса.
- `admin_integrations` возвращает статусы ключей, публичные идентификаторы моделей управляемых провайдеров и последние 50 записей журнала. `admin_save_integration` принимает `integration` (`klipy`, `yandex`, `hermes`) и новый `credential` или `useDefaultCredential: true`. Для Hermes также передаются `providerId`, `models`, `defaultModel`, `reasoning` и `active`. Возвращается обновлённый перечень. Значения ключей не возвращаются.
- `admin_check_integration` проверяет уже сохранённое подключение. Ответ — `status` (`connected`, `failed`, `unavailable`) и Unix-время `checkedAt`. Операции требуют cookie суперадмина. Без сессии — 401, без прав — 403.
- `admin_server_metrics` доступен по cookie действующей сессии суперадмина. Возвращает общую нагрузку CPU в процентах, использование памяти и тома каталога данных в байтах. У каждого замера есть `checkedAt` в Unix-секундах. При сбое замера сохраняется последнее значение, а отсутствующие данные представлены `null`. Клиент показывает замер как устаревший через `staleAfterSeconds` или при потере связи с API. Linux-замеры берутся из `/proc` и `df` и кешируются на 10 секунд.
- Состояние API подтверждает ответ на запрос метрик. В ответе присутствует последний HTTP 5xx, который зафиксировал текущий процесс. Состояние Hermes основано на времени последнего запроса бота `SOMBRA_HERMES_ADMIN_BOT_ID` или `SOMBRA_STICKER_BOT_ID`. Если запросов не было, статус — `missing`. При истечении времени присутствия статус становится `unavailable`, а время последнего обнаруженного сбоя сохраняется до перезапуска сервера.
- `bot_get_admin_hermes_runtime` предназначен серверному плагину Sombra. Для него нужны отдельный секрет `link` и Bearer-токен только того бота, который назначен в окружении. Ответ с маршрутом и его ключом доступен исключительно этому серверному соединению.

См. [развёртывание раздела «Сервер»](DEPLOY.md#раздел-сервер).
