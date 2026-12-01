import {useCallback, useEffect, useId, useRef, useState, useSyncExternalStore} from 'react';
import {CLIPS_MUTED_KEY, createClipPlayback} from './clip-playback-state';

function optionalStorage() {
 try {
  return typeof window !== 'undefined' ? window.localStorage : undefined;
 } catch {
  return undefined;
 }
}
const playback = createClipPlayback(optionalStorage());

export function useClipPlayback() {
 const id = useId();
 const video = useRef<HTMLVideoElement>(null);
 const epoch = useRef(0);
 const [blocked, setBlocked] = useState(false);
 const state = useSyncExternalStore(playback.subscribe, playback.getSnapshot, playback.getSnapshot);
 const playing = state.active === id;
 const invalidate = useCallback(() => {
  epoch.current++;
 }, []);
 const attempt = useCallback(() => {
  const element = video.current;
  if (!element) return;
  const generation = ++epoch.current;
  element.muted = playback.getSnapshot().muted;
  void element
   .play()
   .then(() => {
    if (epoch.current === generation && playback.getSnapshot().active === id) setBlocked(false);
   })
   .catch(() => {
    if (epoch.current === generation && playback.getSnapshot().active === id) setBlocked(true);
   });
 }, [id]);

 useEffect(() => {
  const element = video.current;
  if (playing) attempt();
  else {
   invalidate();
   element?.pause();
  }
  return () => {
   invalidate();
   element?.pause();
  };
 }, [playing, attempt, invalidate]);
 useEffect(() => {
  if (video.current) video.current.muted = state.muted;
 }, [state.muted]);
 useEffect(() => {
  playback.refreshMuted();
  const stop = () => playback.deactivate(id);
  const hidden = () => {
   if (document.hidden) stop();
  };
  const storage = (event: StorageEvent) => {
   if (event.key === CLIPS_MUTED_KEY || event.key === null)
    playback.syncMuted(event.key === null ? null : event.newValue);
  };
  window.addEventListener('blur', stop);
  window.addEventListener('storage', storage);
  document.addEventListener('visibilitychange', hidden);
  return () => {
   window.removeEventListener('blur', stop);
   window.removeEventListener('storage', storage);
   document.removeEventListener('visibilitychange', hidden);
   stop();
  };
 }, [id]);
 const start = () => {
  playback.activate(id);
  attempt();
 };
 return {
  video,
  muted: state.muted,
  playing,
  blocked,
  activate: () => playback.activate(id),
  stop: () => playback.deactivate(id),
  start,
  toggleSound: () => {
   playback.toggleMuted();
   start();
  }
 };
}
