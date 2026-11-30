import {invoke} from '@tauri-apps/api/core';
import type {
 GameOverlayAction,
 GameOverlayReply,
 GameOverlaySnapshot,
 GameOverlayStatus,
 OverlayNotice
} from '@/shared/types/game-overlay';

export const gameOverlay = {
 status: () => invoke<GameOverlayStatus>('game_overlay_status'),
 setEnabled: (enabled: boolean) => invoke<void>('game_overlay_set_enabled', {enabled}),
 registerCurrent: (name: string) => invoke<void>('game_overlay_register_current', {name}),
 publish: (snapshot: GameOverlaySnapshot | null) => invoke<void>('game_overlay_publish', {snapshot}),
 read: () => invoke<GameOverlaySnapshot | null>('game_overlay_read'),
 action: (action: GameOverlayAction) => invoke<void>('game_overlay_action', {action}),
 reply: (reply: GameOverlayReply) => invoke<void>('game_overlay_reply', {reply}),
 close: () => invoke<void>('game_overlay_close'),
 open: () => invoke<void>('game_overlay_open'),
 ready: () => invoke<void>('game_overlay_ready'),
 capture: () => invoke<ArrayBuffer>('game_overlay_capture'),
 notice: (payload: OverlayNotice) => invoke<boolean>('game_overlay_notice', {payload}),
 hitRegion: (region: {x: number; y: number; width: number; height: number} | null) =>
  invoke<void>('game_overlay_hit_region', {region})
};
