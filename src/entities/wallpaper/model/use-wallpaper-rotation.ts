import {useEffect, useRef, useState} from 'react';
import {tauri} from '@/shared/api';
import {shouldPauseWallpaper, type WallpaperPausePreferences} from './playback-policy';
import {appScope, parseSelection} from './selection';
import {eligibleRotation, nextRotation, parseRotation, startRotationTimer, stepRotation} from './rotation-policy';
import {currentRotationConfig, setRotationStatus, takeRotationActivation, useRotationConfig} from './rotation-store';
import {getLocalCatalogRevision, localCatalogIsChanging} from './workshop-catalog-cache';
import {
 currentWallpaperIntent,
 currentWallpaperSelection,
 hasPendingWallpaperSelection,
 lastManualWallpaperChoice,
 commitAutomaticWallpaper,
 stageWallpaperApply
} from './wallpaper';

const rotationStepEvent = 'sombra:wallpaper-rotation-step';
export function requestWallpaperRotationStep(direction: -1 | 1) {
 return !window.dispatchEvent(new CustomEvent(rotationStepEvent, {detail: direction, cancelable: true}));
}

function useRotationPaused(active: boolean, {pauseWhenInactive, pauseWhenHidden}: WallpaperPausePreferences) {
 const [paused, setPaused] = useState(false);
 useEffect(() => {
  if (!active) return;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let stopped = false;
  let minimized = false;
  let focused = document.hasFocus();
  let unlisten: (() => void) | undefined;
  let request = 0;
  const sync = () => {
   if (!stopped)
    setPaused(
     shouldPauseWallpaper(
      {pauseWhenInactive, pauseWhenHidden},
      {focused, hidden: document.hidden || minimized, reducedMotion: motion.matches}
     )
    );
  };
  const refresh = async () => {
   if (!pauseWhenHidden) return;
   const version = ++request;
   const value = await tauri.window.isMinimized();
   if (!stopped && version === request && value !== undefined) {
    minimized = value;
    sync();
   }
  };
  const onFocus = () => {
   focused = document.hasFocus();
   sync();
  };
  const onVisibility = () => {
   sync();
   void refresh().catch(() => {});
  };
  void tauri.window
   .onActivityChanged(value => {
    if (value !== undefined) focused = value;
    onVisibility();
   }, pauseWhenHidden)
   .then(fn => {
    if (stopped) fn();
    else unlisten = fn;
   })
   .catch(() => {});
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onFocus);
  document.addEventListener('visibilitychange', onVisibility);
  motion.addEventListener('change', sync);
  onVisibility();
  return () => {
   stopped = true;
   unlisten?.();
   window.removeEventListener('focus', onFocus);
   window.removeEventListener('blur', onFocus);
   document.removeEventListener('visibilitychange', onVisibility);
   motion.removeEventListener('change', sync);
  };
 }, [active, pauseWhenHidden, pauseWhenInactive]);
 return paused;
}

/** One private Desktop profile rotates only the main app fallback, never a group's choice. */
export function useWallpaperRotation(profile: string | undefined, blocked: boolean, pause: WallpaperPausePreferences) {
 const {raw, config: preferences} = useRotationConfig(profile);
 const [authVersion, setAuthVersion] = useState(0);
 const cursor = useRef<{
  profile: string;
  raw: string | null;
  item?: string;
  displayed?: string;
  selection?: string | null;
 } | null>(null);
 const enabled = !!profile && tauri.isTauri() && !blocked && preferences.enabled && preferences.entries.length > 1;
 const paused = useRotationPaused(enabled, pause);
 useEffect(() => {
  if (!enabled || !profile) return;
  const config = parseRotation(raw);
  if (!config.enabled || config.entries.length < 2) return;
  const interval = config.interval * 60_000;
  let timeout: number | undefined;
  if (cursor.current?.profile !== profile || cursor.current.raw !== raw) cursor.current = {profile, raw};
  const state = cursor.current;
  let activation = paused ? undefined : takeRotationActivation(profile);
  const stop = startRotationTimer(
   interval,
   {
    set: (callback, delay) => {
     timeout = window.setTimeout(callback, delay);
    },
    clear: () => {
     window.clearTimeout(timeout);
    }
   },
   async (signal, direction) => {
    const starting = direction ? undefined : activation;
    activation = undefined;
    const before = currentWallpaperSelection(appScope);
    const intent = currentWallpaperIntent(appScope);
    const revision = getLocalCatalogRevision();
    const stillCurrent = () =>
     !signal.aborted &&
     raw === currentRotationConfig(profile) &&
     before === currentWallpaperSelection(appScope) &&
     intent === currentWallpaperIntent(appScope) &&
     revision === getLocalCatalogRevision() &&
     !localCatalogIsChanging();
    if (
     hasPendingWallpaperSelection(appScope) ||
     (!direction &&
      (starting ? starting.intent !== intent : performance.now() - lastManualWallpaperChoice(appScope) < interval)) ||
     !stillCurrent()
    )
     return;
    if (state.selection !== before) {
     state.item = undefined;
     state.displayed = undefined;
    }
    state.selection = before;
    let asset: Awaited<ReturnType<typeof tauri.commands.wallpapers.importCatalog>> | undefined;
    let stage: ReturnType<typeof stageWallpaperApply> | undefined;
    let committed = false;
    try {
     if (
      starting &&
      shouldPauseWallpaper(pause, {
       focused: document.hasFocus(),
       hidden: document.hidden || (pause.pauseWhenHidden && (await tauri.window.isMinimized()) === true),
       reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches
      })
     )
      return;
     if (!stillCurrent() || hasPendingWallpaperSelection(appScope)) return;
     const snapshot = await tauri.commands.wallpapers.readCatalog();
     if (!stillCurrent() || hasPendingWallpaperSelection(appScope)) return;
     const eligible = eligibleRotation(config.entries, snapshot?.items ?? []);
     const selection = parseSelection(before);
     const selectedAsset = selection?.mode === 'custom' ? selection.asset : undefined;
     const selectedKey = selectedAsset?.rotationKey;
     const exactItem = selectedKey ? eligible.find(item => item.rotationKey === selectedKey) : undefined;
     // A known source key is authoritative even when the same Workshop ID was replaced.
     const currentItem = selectedKey ? exactItem?.id : (selectedAsset?.workshopId ?? state.displayed);
     if (starting && exactItem) return;
     const next = direction
      ? stepRotation(eligible, currentItem, direction)
      : nextRotation(eligible, config.mode, starting ? undefined : state.item, starting ? undefined : currentItem);
     if (!next?.rotationKey) {
      setRotationStatus(profile, 'unavailable');
      return;
     }
     if (!direction) state.item = next.id;
     const copyRequest = next.importKind === 'scene' ? crypto.randomUUID().replaceAll('-', '') : undefined;
     const cancelCopy = () => {
      if (copyRequest) void tauri.commands.wallpapers.cancelSceneCopy(copyRequest).catch(() => {});
     };
     signal.addEventListener('abort', cancelCopy, {once: true});
     try {
      asset = await tauri.commands.wallpapers.importCatalog(next.id, false, {
       expectedRotationKey: next.rotationKey,
       sceneCopyRequest: copyRequest
      });
     } finally {
      signal.removeEventListener('abort', cancelCopy);
     }
     if (!stillCurrent() || hasPendingWallpaperSelection(appScope)) return;
     const snapshotAfter = await tauri.commands.wallpapers.readCatalog();
     if (
      !stillCurrent() ||
      hasPendingWallpaperSelection(appScope) ||
      !eligibleRotation([{id: next.id, key: next.rotationKey}], snapshotAfter?.items ?? []).length
     )
      return;
     const candidate = {mode: 'custom', asset} as const;
     stage = stageWallpaperApply(appScope, candidate, signal);
     await stage.ready;
     if (!stillCurrent()) return;
     const commit = commitAutomaticWallpaper(appScope, candidate, profile);
     if (commit.accepted) {
      committed = true;
      stage.settle(true);
      state.displayed = next.id;
      state.selection = commit.raw;
      setRotationStatus(profile, undefined);
     }
     await commit.cleanup;
    } catch {
     if (stillCurrent()) setRotationStatus(profile, 'failed');
    } finally {
     stage?.settle(committed);
     if (asset && !committed) await tauri.commands.wallpapers.remove(asset.id).catch(() => {});
    }
   },
   activation !== undefined,
   !paused
  );
  const authChanged = () => {
   stop();
   setRotationStatus(profile, undefined);
   setAuthVersion(value => value + 1);
  };
  const step = (event: Event) => {
   const direction: unknown = (event as CustomEvent).detail;
   if (
    event.defaultPrevented ||
    (direction !== -1 && direction !== 1) ||
    raw !== currentRotationConfig(profile) ||
    hasPendingWallpaperSelection(appScope) ||
    localCatalogIsChanging()
   )
    return;
   if (stop.step(direction)) event.preventDefault();
  };
  window.addEventListener(rotationStepEvent, step);
  window.addEventListener('authchange', authChanged);
  return () => {
   stop();
   window.removeEventListener(rotationStepEvent, step);
   window.removeEventListener('authchange', authChanged);
  };
 }, [authVersion, enabled, pause.pauseWhenHidden, pause.pauseWhenInactive, paused, profile, raw]);
}
