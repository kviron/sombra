import {useEffect, useRef, useState, type MouseEvent} from 'react';
import {Switch} from '@/shared/ui/switch';
import {Button} from '@/shared/ui/button';
import {tauri} from '@/shared/api/tauri';
import type {Voice} from '../model/use-voice';
import {remoteChannel, remoteSession, videoPoint, type RemotePhase} from '../model/remote-session';

export function useRemoteControl(voice: Voice, room: string, selected: string | undefined, name: string) {
 const [state, setState] = useState<{phase: RemotePhase; error?: string}>({phase: 'idle'});
 const session = useRef<ReturnType<typeof remoteSession>>(undefined);
 const remote = voice.remote;
 const channel = remoteChannel(voice, room);
 const source = voice.presenting && tauri.isTauri() ? voice.monitor : undefined;
 const track = source ? voice.local?.getVideoTracks()[0] : undefined;
 const focused = !!remote && selected === remote.id;
 useEffect(() => {
  if (!channel || channel.readyState !== 'open' || (source && track?.readyState !== 'live')) return;
  const native = tauri.commands.sombraRemote;
  const control = remoteSession(
   channel,
   source,
   {
    ...native,
    async input(token, action) {
     const live = voice.store.getState();
     if (
      !live.presenting ||
      live.monitor !== source ||
      track?.readyState !== 'live' ||
      track.muted ||
      !live.local?.getVideoTracks().includes(track) ||
      remoteChannel(live, room) !== channel ||
      channel.readyState !== 'open'
     )
      throw new Error('Показ экрана или звонок завершён');
     await native.input(token, action);
    }
   },
   (phase, error) => setState({phase, error})
  );
  session.current = control;
  const close = () => {
   control.close();
   session.current = undefined;
   setState({phase: 'idle'});
  };
  track?.addEventListener('ended', close);
  track?.addEventListener('mute', close);
  return () => {
   track?.removeEventListener('ended', close);
   track?.removeEventListener('mute', close);
   close();
  };
 }, [channel, source, track, voice.store, room]);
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
 const visible = channel && (error || phase === 'hosting' || phase === 'request' || (focused && phase !== 'idle'));
 const bar = visible && (
  <div
   className="bg-card flex shrink-0 flex-wrap items-center justify-center gap-2 rounded-xl border p-2 text-sm"
   role="status"
  >
   <strong>Sombra Remote</strong>
   {error && <span role="alert">{error}</span>}
   {phase === 'available' && (
    <Button size="sm" onClick={() => session.current?.request()}>
     Запросить управление
    </Button>
   )}
   {(phase === 'request' || phase === 'hosting') && (
    <>
     <span>
      {phase === 'hosting'
       ? `${name} управляет компьютером. F8 — отключить.`
       : `${name} запрашивает доступ к мыши и клавиатуре на 10 минут.`}
     </span>
     <label className="flex items-center gap-2 font-medium">
      Управление
      <Switch
       checked={phase === 'hosting'}
       onCheckedChange={enabled => {
        if (enabled) void session.current?.allow();
        else stop();
       }}
      />
     </label>
     {phase === 'request' && (
      <Button variant="outline" size="sm" onClick={stop}>
       Отклонить
      </Button>
     )}
    </>
   )}
   {phase === 'waiting' && (
    <>
     <span>Ждём разрешения</span>
     <Button size="sm" onClick={stop}>
      Отменить
     </Button>
    </>
   )}
   {phase === 'control' && (
    <>
     <span>Управление включено. Нажмите на видео для ввода.</span>
     <Button variant="destructive" size="sm" onClick={stop}>
      Завершить управление
     </Button>
    </>
   )}
  </div>
 );
 return {bar, pad};
}
