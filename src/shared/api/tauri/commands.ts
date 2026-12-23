import type {
 CatalogItem,
 WallpaperAsset,
 WallpaperCatalog,
 WorkshopDownloadEvent,
 WorkshopDownloaderStatus
} from '@/shared/types';
import {invoke, Channel} from '@tauri-apps/api/core';
import type {RemoteInput, DesktopPresentationSource, PresentationCaptureQuality} from '@/shared/types/presentation';

import type {StateStreamEvent} from '@/shared/types/state-events';
import type {DesktopAccounts} from '@/shared/types/desktop-accounts';

import {gameOverlay} from './game-overlay';

export {Channel};

export type UpdateInfo = {version: string; body?: string};
export type DiagnosticEntryRecord = {
 time: number;
 source: string;
 operation: string;
 category: string;
 status: number | null;
};
export type NetworkEntry = {
 id: number;
 time: number;
 operation: string;
 status: number | null;
 durationMs: number | null;
 outcome: 'pending' | 'success' | 'failed' | 'cancelled';
};
export type AudioDeviceContext = {
 remoteSession: boolean;
 inputs: number;
 outputs: number;
 defaultInput: boolean;
 defaultOutput: boolean;
};
export type DownloadProgress = {received: number; total?: number};
export type ImageTransferEvent = {kind: 'started'} | ({kind: 'progress'} & DownloadProgress);
export type McpConnection = {url: string; token: string};
export type McpRequest = {id: number; instance: string; name: string; arguments: Record<string, unknown>};
export type McpReply = {kind: 'success'; data: unknown} | {kind: 'failure'; code: string};

/**
 * Все команды Rust-оболочки одним объектом: компоненты не вызывают invoke напрямую,
 * поэтому набор команд и их аргументы видно в одном месте.
 */
export const commands = {
 gameOverlay,
 wallpapers: {
  pickCatalog: (library = false) => invoke<WallpaperCatalog | null>('pick_wallpaper_catalog', {library}),
  openLibrary: () => invoke<void>('open_wallpaper_library'),
  readCatalog: (library = false) => invoke<WallpaperCatalog | null>('read_wallpaper_catalog', {library}),
  readBundled: (still: boolean) => invoke<ArrayBuffer>('read_bundled_wallpaper', {still}),
  forgetCatalog: (library = false) => invoke<void>('forget_wallpaper_catalog', {library}),
  previewCatalog: (id: string, library = false, live = false, expectedRotationKey?: string) =>
   invoke<ArrayBuffer>('preview_wallpaper_catalog', {id, library, live, expectedRotationKey}),
  importCatalog: (
   id: string,
   library = false,
   options?: {sceneCopyRequest?: string; poster?: boolean; expectedRotationKey?: string}
  ) => invoke<WallpaperAsset>('import_wallpaper_catalog', {id, library, ...options}),
  cancelSceneCopy: (request: string) => invoke<void>('cancel_wallpaper_scene_copy', {request}),
  namespace: () => invoke<string>('wallpaper_server_namespace'),
  importFile: () => invoke<{id: string; mime: string; source: 'desktop'} | null>('import_wallpaper'),
  cacheShared: (bytes: ArrayBuffer) => invoke<WallpaperAsset>('cache_shared_wallpaper', bytes),
  importWorkshop: () => invoke<{id: string; mime: string; source: 'desktop'} | null>('import_workshop_wallpaper'),
  prune: (keep: string[]) => invoke<number>('prune_wallpapers', {keep}),
  read: (id: string) => invoke<ArrayBuffer>('read_wallpaper', {id}),
  setWebAudio: (token: string, raw: boolean, enabled: boolean, revision: number) =>
   invoke<void>('set_web_wallpaper_audio', {token, raw, enabled, revision}),
  setWebMedia: (token: string, raw: boolean, enabled: boolean, revision: number) =>
   invoke<void>('set_workshop_web_media', {token, raw, enabled, revision}),
  startWebWgc: (id: string, frameRate?: number) => invoke<string | null>('start_web_wallpaper_wgc', {id, frameRate}),
  readWebWgc: (
   token: string,
   seq: number,
   pointer?: {x: number; y: number; click?: boolean},
   measure = false,
   frameRate?: number
  ) =>
   invoke<
    | {
       pointerUs: number;
       captureUs: number;
       postUs: number;
       alphaUs: number;
       dispatchUs: number;
       copyUs: number;
       scriptPostUs: number;
       producer?: {epoch: number; sequence: number; receivedUs: number; readbackUs: number};
      }
    | {idle: true}
    | null
   >('read_web_wallpaper_wgc', {
    token,
    seq,
    pointer,
    measure,
    frameRate
   }),
  ackWebWgc: (token: string, seq: number) => invoke<void>('ack_web_wallpaper_wgc', {token, seq}),
  pauseWebWgc: (token: string, paused: boolean) => invoke<void>('pause_web_wallpaper_wgc', {token, paused}),
  stopWebWgc: (token: string) => invoke<void>('stop_web_wallpaper_wgc', {token}),
  startWebRuntime: (id: string) => invoke<string>('start_web_wallpaper_runtime', {id}),
  readWebFrame: (token: string, pointer?: {x: number; y: number; click?: boolean}) =>
   invoke<ArrayBuffer>('read_web_wallpaper_frame', {token, pointer}),
  pauseWebRuntime: (token: string, paused: boolean) => invoke<void>('pause_web_wallpaper_runtime', {token, paused}),
  stopWebRuntime: (token: string) => invoke<void>('stop_web_wallpaper_runtime', {token}),
  openScene: (id: string) => invoke<string>('open_wallpaper_scene', {id}),
  readSceneEntry: (token: string, name: string) => invoke<ArrayBuffer>('read_wallpaper_scene_entry', {token, name}),
  keepScene: (token: string) => invoke<void>('keep_wallpaper_scene', {token}),
  releaseScene: (token: string) => invoke<void>('release_wallpaper_scene', {token}),
  videoUrl: (id: string) => invoke<{url: string; token: string}>('wallpaper_video_url', {id}),
  catalogVideoUrl: (id: string) => invoke<{url: string; token: string}>('workshop_catalog_video_url', {id}),
  releaseVideo: (token: string) => invoke<void>('release_wallpaper_video', {token}),
  remove: (id: string) => invoke<void>('remove_wallpaper', {id}),
  prepareWorkshopRemoval: (id: string, asset: string) => invoke<string>('prepare_workshop_removal', {id, asset}),
  commitWorkshopRemoval: (ticket: string) => invoke<'removed' | 'cleanupPending'>('commit_workshop_removal', {ticket}),
  releaseWorkshopRemoval: (ticket: string) => invoke<void>('release_workshop_removal', {ticket}),
  workshopOrigin: (id: string) => invoke<string | null>('wallpaper_workshop_origin', {id}),
  removeManagedWorkshopItem: (id: string) => invoke<'removed' | 'cleanupPending'>('remove_managed_workshop_item', {id}),
  openSteamWorkshopItem: (id: string) => invoke<void>('open_steam_workshop_item', {id}),
  workshopDownloaderStatus: () => invoke<WorkshopDownloaderStatus>('workshop_downloader_status'),
  downloadWorkshopItem: (id: string, attempt: string, updates: Channel<WorkshopDownloadEvent>, retry = false) =>
   invoke<CatalogItem>('download_workshop_item', {id, attempt, updates, retry}),
  cancelWorkshopDownload: (attempt: string) => invoke<void>('cancel_workshop_download', {attempt}),
  steamSignIn: (attempt: string) => invoke<string>('wallpaper_steam_sign_in', {attempt}),
  steamCancel: (attempt: string) => invoke<void>('wallpaper_steam_cancel', {attempt})
 },
 desktopAccounts: {
  list: () => invoke<DesktopAccounts>('desktop_accounts'),
  select: (accountId: string) => invoke<DesktopAccounts>('desktop_select_account', {accountId})
 },
 stateEvents: {
  start: (id: string, channel: Channel<StateStreamEvent>) => invoke<void>('start_state_events', {id, channel}),
  stop: (id: string) => invoke<void>('stop_state_events', {id})
 },
 mcp: {
  subscribe: (id: string, channel: Channel<McpRequest>) => invoke<void>('mcp_subscribe', {id, channel}),
  unsubscribe: (id: string) => invoke<void>('mcp_unsubscribe', {id}),
  status: () => invoke<McpConnection | null>('mcp_status'),
  setEnabled: (enabled: boolean) => invoke<McpConnection | null>('mcp_set_enabled', {enabled}),
  claim: ({id, instance}: McpRequest) => invoke<boolean>('mcp_claim', {id, instance}),
  reply: ({id, instance}: McpRequest, reply: McpReply) => invoke<void>('mcp_reply', {id, instance, reply})
 },
 sombraRemote: {
  allow: (source: string, captureId: string) => invoke<string>('remote_allow', {source, captureId}),
  stop: (token: string) => invoke<void>('remote_stop', {token}),
  waitStop: (token: string) => invoke<void>('remote_wait_stop', {token}),
  input: (token: string, action: RemoteInput) => invoke<void>('remote_input', {token, action})
 },
 presentation: {
  sources: () => invoke<DesktopPresentationSource[]>('presentation_sources'),
  preview: (sourceId: string) => invoke<ArrayBuffer>('presentation_preview', {sourceId}),
  start: (sourceId: string, quality: PresentationCaptureQuality) =>
   invoke<string>('start_presentation_capture', {sourceId, quality}),
  frame: (id: string) => invoke<ArrayBuffer>('read_presentation_frame', {id}),
  startAudio: (id: string) => invoke<void>('start_presentation_audio', {id}),
  readAudio: (id: string) => invoke<ArrayBuffer>('read_presentation_audio', {id}),
  stopAudio: (id: string) => invoke<void>('stop_presentation_audio', {id}),
  stop: (id: string) => invoke<void>('stop_presentation_capture', {id})
 },
 /** Единственный канал к серверу: остальное — вспомогательные команды оболочки. */
 remote: <T>(request: {op: string; token: string} & Record<string, unknown>) => invoke<T>('remote_api', {request}),
 imageAttachment: {
  start: <T>(
   request: {message: string; attachmentId: string; thumbnail: boolean},
   id: string,
   progress: Channel<ImageTransferEvent>
  ) => invoke<T>('start_attachment_preview', {...request, id, progress}),
  cancel: (id: string) => invoke<void>('cancel_attachment_preview', {id})
 },

 diagnostics: {
  record: (operation: string, category: string) => invoke<void>('record_desktop_diagnostic', {operation, category}),
  read: <T>() => invoke<T[]>('read_local_diagnostics'),
  clear: () => invoke<void>('clear_local_diagnostics'),
  readNetwork: () => invoke<NetworkEntry[]>('read_network_journal'),
  clearNetwork: () => invoke<void>('clear_network_journal')
 },

 cache: {
  info: <T>() => invoke<T>('attachment_cache_info'),
  setLimit: <T>(limitMiB: number) => invoke<T>('set_attachment_cache_limit', {limitMiB}),
  clear: <T>() => invoke<T>('clear_attachment_cache'),
  chooseDirectory: <T>() => invoke<T | null>('choose_attachment_cache_directory'),
  resetDirectory: <T>() => invoke<T>('reset_attachment_cache_directory')
 },

 updates: {
  check: (preview: boolean, version?: string) => invoke<UpdateInfo | null>('check_update', {preview, version}),
  download: (progress: Channel<DownloadProgress>, version: string) =>
   invoke<void>('download_update', {progress, version}),
  install: (version: string) => invoke<void>('install_update', {version}),
  restart: () => invoke<void>('restart_app'),
  configured: () => invoke<boolean>('updater_configured').catch(() => false)
 },

 notifications: {
  takeTarget: <T>() => invoke<T>('take_notification_target'),
  notify: (payload: Record<string, unknown>) => invoke<void>('notify_direct_message', payload),
  activate: (target: Record<string, unknown>) => invoke<void>('activate_message_notification', {target}),
  resizePopup: (height: number) => invoke<void>('resize_notification_popup', {height}),
  popupReady: () => invoke<void>('notification_popup_ready')
 },

 files: {
  saveAttachment: <T = void>(payload: {message: string; attachmentId?: string}) =>
   invoke<T>('save_message_attachment', payload),
  openSavedAttachment: (path: string, reveal: boolean) => invoke<void>('open_saved_attachment', {path, reveal}),
  saveStickerDownload: (name: string, data: string) => invoke<string>('save_sticker_download', {name, data})
 },

 audio: {
  deviceContext: () => invoke<AudioDeviceContext>('audio_device_context')
 }
};
