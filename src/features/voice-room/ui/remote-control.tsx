import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {RemoteControlBar} from './remote-control-bar';
import {tauri} from '@/shared/api/tauri';
import {desktopPresentation} from '../model/services/desktop-presentation';
import type {Voice} from '../model/use-voice';
import {remoteChannel, remoteSession, videoPoint, type RemotePhase} from '../model/remote-session';

export function useRemoteControl(voice: Voice, room: string, selected: string | undefined, name: string) {
 const [state, setState] = useState<{phase: RemotePhase; error?: string}>({phase: 'idle'});
 const session = useRef<ReturnType<typeof remoteSession>>(undefined);
 const [visibility, setVisibility] = useState({visible: !document.hidden, generation: 0});
 useEffect(() => {
  const changed = () => setVisibility(previous => ({visible: !document.hidden, generation: previous.generation + 1}));
  document.addEventListener('visibilitychange', changed);
  window.addEventListener('pageshow', changed);
  return () => {
   document.removeEventListener('visibilitychange', changed);
   window.removeEventListener('pageshow', changed);
  };
 }, []);
 const remote = voice.remote;
 const channel = remoteChannel(voice, room);
 const localTrack = voice.presenting && tauri.isTauri() ? voice.local?.getVideoTracks()[0] : undefined;
 const captureId = localTrack ? desktopPresentation.captureIdFor(localTrack) : undefined;
 const source = captureId && voice.monitor?.startsWith('monitor:') ? voice.monitor : undefined;
 const track = source ? localTrack : undefined;
 const focused = !!remote && selected === remote.id;
 useEffect(() => {
  if (!visibility.visible || !channel || channel.readyState !== 'open' || (source && track?.readyState !== 'live'))
   return;
  const native = tauri.commands.sombraRemote;
  const validChannel = () => remoteChannel(voice.store.getState(), room) === channel && channel.readyState === 'open';
  const validHost = () => {
   const live = voice.store.getState();
   return (
    !!source &&
    !!captureId &&
    !!track &&
    live.presenting &&
    live.monitor === source &&
    track.readyState === 'live' &&
    !track.muted &&
    live.local?.getVideoTracks().includes(track) &&
    desktopPresentation.captureIdFor(track) === captureId &&
    validChannel()
   );
  };
  if (source && !validHost()) return;
  const control = remoteSession(
   channel,
   source,
   {
    ...native,
    async allow() {
     if (!source || !captureId || !validHost()) throw new Error('Presentation no longer available');
     const token = await native.allow(source, captureId);
     if (!validHost()) {
      await native.stop(token);
      throw new Error('Presentation no longer available');
     }
     return token;
    },
    async input(token, action) {
     if (!validHost()) throw new Error('Presentation no longer available');
     await native.input(token, action);
    }
   },
   (phase, error) => setState({phase, error})
  );
  session.current = control;
  const close = () => {
   control.close();
   if (session.current === control) {
    session.current = undefined;
    setState({phase: 'idle'});
   }
  };
  const changed = () => {
   if (!validChannel() || (source && !validHost())) close();
  };
  const unsubscribe = voice.store.subscribe(changed);
  const revoke = (event: KeyboardEvent) => {
   if (event.key === 'Escape' || event.key === 'F8') {
    control.stop();
   }
  };
  const hidden = () => {
   if (document.hidden) close();
  };
  window.addEventListener('keydown', revoke, true);
  window.addEventListener('pagehide', close);
  document.addEventListener('visibilitychange', hidden);
  track?.addEventListener('ended', close);
  track?.addEventListener('mute', close);
  return () => {
   unsubscribe();
   window.removeEventListener('keydown', revoke, true);
   window.removeEventListener('pagehide', close);
   document.removeEventListener('visibilitychange', hidden);
   track?.removeEventListener('ended', close);
   track?.removeEventListener('mute', close);
   close();
  };
 }, [channel, source, track, captureId, voice.store, room, visibility]);
 const {phase, error} = state;
 useEffect(() => {
  if (!focused && (phase === 'control' || phase === 'waiting')) session.current?.stop();
 }, [focused, phase]);
 const stop = () => session.current?.stop();
 const move = useRef(0);
 function pointer(e: MouseEvent<HTMLDivElement>, button: 'move' | 'left' | 'right' | 'up' | 'down') {
  if (button !== 'up' && button !== 'down') e.preventDefault();
  if (button === 'move' && performance.now() - move.current < 33) return;
  move.current = performance.now();
  const element = e.currentTarget;
  const video = element.parentElement?.querySelector('video');
  if (!video || !video.dataset.receiving) return;
  const rect = element.getBoundingClientRect();
  const position = videoPoint(
   rect.width,
   rect.height,
   video.videoWidth,
   video.videoHeight,
   e.clientX - rect.left,
   e.clientY - rect.top
  );
  if (!position) return;
  if (button !== 'move') element.focus();
  session.current?.input({type: 'pointer', button, ...position});
 }
 const pad = channel && focused && phase === 'control' && (
  <div
   className="absolute inset-0 cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-inset"
   tabIndex={0}
   role="application"
   aria-label="Управление экраном. Escape завершает сеанс."
   onMouseMove={e => pointer(e, 'move')}
   onWheel={e => {
    if (e.deltaY) pointer(e, e.deltaY < 0 ? 'up' : 'down');
   }}
   onClick={e => pointer(e, 'left')}
   onContextMenu={e => pointer(e, 'right')}
   onKeyDown={e => {
    if (e.key === 'Tab') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') {
     stop();
     return;
    }
    if (e.metaKey || e.altKey || e.ctrlKey || e.nativeEvent.isComposing) return;
    if (e.key.length === 1 || ['Enter', 'Backspace', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key))
     session.current?.input({type: 'key', key: e.key});
   }}
  />
 );
 const viewOnly = voice.presenting && !source;
 const visible =
  viewOnly || (channel && (error || phase === 'hosting' || phase === 'request' || (focused && phase !== 'idle')));
 const bar = visible && (
  <RemoteControlBar
   phase={phase}
   error={error}
   name={name}
   viewOnly={viewOnly}
   onRequest={() => session.current?.request()}
   onAllow={() => void session.current?.allow()}
   onStop={stop}
  />
 );
 return {bar, pad};
}
