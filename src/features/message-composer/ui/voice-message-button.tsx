import {useCallback, useEffect, useRef, useState} from 'react';
import {Mic, Lock, Square, Trash2, ArrowUp} from 'lucide-react';
import {AudioPlayer} from '@/shared/ui/elements-media';
import {Button} from '@/shared/ui/button';
import {RecordingWaveform} from './recording-waveform';
import {recordingGesture} from '../model/recording-gesture';
import {toast} from 'sonner';
import {ComposerSendButton} from '@/shared/ui/elements-composer';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {encodeVoiceWave, VOICE_LIMIT_MS, VOICE_SAMPLE_RATE, voiceMessageName} from '@/shared/lib/voice-message';

type MicrophoneCapture = {stream: MediaStream; close: () => void};

type Recording = {
 trigger: {pointer: number; startY: number} | {key: string};
 gain: number;
 input?: MicrophoneCapture;
 recorder?: MediaRecorder;
 startedAt?: number;
 limit?: number;
 locked?: boolean;
 preview?: {url: string; file: File};
 submitting?: boolean;
 data?: Blob;
 finishing: boolean;
};

function release(recording: Recording) {
 window.clearTimeout(recording.limit);
 if (recording.preview) URL.revokeObjectURL(recording.preview.url);
 const input = recording.input;
 recording.input = undefined;
 input?.close();
}

export function VoiceMessageButton({
 disabled,
 openMicrophone,
 gain,
 onSend
}: {
 disabled: boolean;
 openMicrophone: () => Promise<MicrophoneCapture>;
 gain: number;
 onSend: (file: File) => Promise<void>;
}) {
 const active = useRef<Recording | null>(null);
 const send = useRef(onSend);
 send.current = onSend;
 const [phase, setPhase] = useState<'idle' | 'requesting' | 'recording' | 'preview' | 'finishing' | 'sending'>('idle');
 const [gesture, setGesture] = useState<'hold' | 'lock' | 'cancel' | 'locked'>('hold');
 const [seconds, setSeconds] = useState(0);
 const supported =
  typeof navigator.mediaDevices?.getUserMedia === 'function' &&
  typeof MediaRecorder !== 'undefined' &&
  typeof OfflineAudioContext !== 'undefined';

 const cancel = useCallback(() => {
  const recording = active.current;
  if (!recording) return;
  active.current = null;
  release(recording);
  setGesture('hold');
  setPhase('idle');
 }, []);

 useEffect(() => {
  function escape(event: KeyboardEvent) {
   if (event.key === 'Escape' && active.current && !active.current.submitting) {
    event.preventDefault();
    cancel();
   }
  }
  function blur() {
   if (!active.current?.finishing) cancel();
  }
  function hidden() {
   if (document.hidden) blur();
  }
  window.addEventListener('keydown', escape);
  window.addEventListener('blur', blur);
  document.addEventListener('visibilitychange', hidden);
  return () => {
   window.removeEventListener('keydown', escape);
   window.removeEventListener('blur', blur);
   document.removeEventListener('visibilitychange', hidden);
   const recording = active.current;
   active.current = null;
   if (recording) release(recording);
  };
 }, [cancel]);

 useEffect(() => {
  if (phase !== 'recording') return;
  const timer = window.setInterval(() => {
   const start = active.current?.startedAt;
   if (start !== undefined) setSeconds(Math.floor((performance.now() - start) / 1000));
  }, 200);
  return () => window.clearInterval(timer);
 }, [phase]);

 function finish(recording: Recording) {
  if (active.current !== recording || recording.finishing) return;
  if (recording.startedAt === undefined || performance.now() - recording.startedAt < 250) {
   cancel();
   return;
  }
  if (recording.recorder?.state !== 'recording') {
   cancel();
   return;
  }
  recording.finishing = true;
  setPhase('finishing');
  recording.recorder.stop();
 }

 async function prepare(recording: Recording, blob: Blob) {
  if (active.current !== recording) return;
  try {
   const decoder = new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE);
   const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
   if (active.current !== recording) return;
   if (!audio.length) throw new Error('Запись получилась пустой.');
   const channels = Array.from({length: audio.numberOfChannels}, (_, index) => audio.getChannelData(index));
   const wave = encodeVoiceWave(channels, {requireSignal: true, gain: recording.gain});
   recording.preview = {url: URL.createObjectURL(wave), file: new File([wave], voiceMessageName(), {type: wave.type})};
   setPhase('preview');
  } catch (error) {
   if (active.current === recording)
    toast.error(error instanceof Error && error.message ? error.message : 'Не удалось обработать запись.');
   if (active.current === recording) cancel();
  }
 }

 async function submit() {
  const recording = active.current;
  if (!recording?.preview || recording.submitting || disabled) return;
  recording.submitting = true;
  setPhase('sending');
  try {
   await send.current(recording.preview.file);
   if (active.current === recording) cancel();
  } catch {
   if (active.current === recording) {
    recording.submitting = false;
    setPhase('preview');
    toast.error('Не удалось отправить запись. Попробуйте ещё раз.');
   }
  }
 }
 async function start(trigger: Recording['trigger']) {
  if (active.current || disabled || !supported) return;
  if (gain === 0) {
   toast.error('Громкость микрофона установлена на 0%. Проверьте настройки звука.');
   return;
  }
  const recording: Recording = {trigger, gain, finishing: false};
  active.current = recording;
  setGesture('hold');
  setSeconds(0);
  setPhase('requesting');
  try {
   const input = await openMicrophone();
   if (active.current !== recording) {
    input.close();
    return;
   }
   recording.input = input;
   const recorder = new MediaRecorder(input.stream);
   recording.recorder = recorder;
   recorder.ondataavailable = event => {
    if (event.data.size) recording.data = event.data;
   };
   recorder.onerror = () => {
    if (active.current !== recording) return;
    cancel();
    toast.error('Не удалось записать голосовое сообщение.');
   };
   recorder.onstop = () => {
    release(recording);
    if (active.current !== recording) return;
    if (!recording.data || !recording.finishing) {
     cancel();
     toast.error('Запись прервалась. Попробуйте ещё раз.');
    } else {
     void prepare(recording, recording.data);
    }
   };
   recorder.start();
   recording.startedAt = performance.now();
   recording.limit = window.setTimeout(() => {
    if (active.current !== recording || recorder.state !== 'recording') return;
    finish(recording);
   }, VOICE_LIMIT_MS);
   setPhase('recording');
  } catch (error) {
   if (active.current !== recording) return;
   cancel();
   toast.error(
    error instanceof DOMException && error.name === 'NotAllowedError'
     ? 'Разрешите доступ к микрофону для записи.'
     : error instanceof DOMException && ['NotFoundError', 'OverconstrainedError'].includes(error.name)
       ? 'Выбранный микрофон недоступен. Проверьте устройство в настройках.'
       : error instanceof Error && !(error instanceof DOMException)
         ? error.message
         : 'Не удалось включить микрофон.'
   );
  }
 }

 const current = active.current;
 const locked = gesture === 'locked';
 const preview = phase === 'preview' ? current?.preview : undefined;
 const canceling = gesture === 'cancel';
 const lockTarget = gesture === 'lock';
 const label =
  phase === 'requesting'
   ? 'Подключаем микрофон…'
   : phase === 'finishing'
     ? 'Обрабатываем запись…'
     : phase === 'sending'
       ? 'Отправляем запись…'
       : '';
 function lock(recording: Recording) {
  recording.locked = true;
  setGesture('locked');
 }
 return (
  <>
   {phase !== 'idle' && (
    <div
     className={
      'absolute inset-x-1 bottom-1 z-10 flex min-h-12 items-center gap-2 rounded-xl px-2 text-sm ' +
      (canceling ? 'bg-red-700 text-white' : 'bg-card text-foreground') +
      (locked || preview ? '' : ' pointer-events-none right-12')
     }
    >
     {preview ? (
      <>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Удалить запись" onClick={cancel}>
        <Trash2 />
       </Button>
       <AudioPlayer className="min-w-0 flex-1" src={preview.url} voiceMessage title="Прослушать запись" />
       <Button
        type="button"
        size="icon"
        className="rounded-full"
        disabled={disabled}
        aria-label="Отправить голосовое сообщение"
        onClick={() => void submit()}
       >
        <ArrowUp />
       </Button>
      </>
     ) : phase === 'recording' ? (
      <>
       <span className="size-2 shrink-0 rounded-full bg-red-500" aria-hidden />
       <span className="text-xs tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
       </span>
       {current?.input && <RecordingWaveform stream={current.input.stream} gain={gain} />}
       {locked ? (
        <>
         <Lock size={14} aria-label="Запись закреплена" />
         <Button type="button" size="icon-sm" aria-label="Отменить запись" variant="ghost" onClick={cancel}>
          <Trash2 />
         </Button>
         <Button
          type="button"
          aria-label="Остановить и прослушать"
          size="icon"
          onClick={() => current && finish(current)}
         >
          <Square size={16} fill="currentColor" />
         </Button>
        </>
       ) : (
        <span role="status" className="max-w-[65%] text-right text-xs">
         {canceling ? 'Отпустите для отмены' : lockTarget ? 'Отпустите для закрепления' : '↑ Закрепить · Esc отменить'}
        </span>
       )}
      </>
     ) : (
      <span role="status">{label}</span>
     )}
    </div>
   )}
   <TooltipLabel
    content={
     phase === 'idle'
      ? supported
        ? 'Удерживайте для записи. Потяните вверх, чтобы закрепить.'
        : 'Запись аудио недоступна'
      : undefined
    }
   >
    <ComposerSendButton
     type="button"
     aria-label="Записать голосовое сообщение"
     aria-pressed={phase === 'recording'}
     disabled={!supported || (disabled && phase === 'idle')}
     className={
      'touch-none select-none ' +
      (locked || preview ? 'invisible' : phase === 'recording' ? 'bg-destructive text-white' : '')
     }
     onContextMenu={event => event.preventDefault()}
     onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || active.current) return;
      event.preventDefault();
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
      void start({pointer: event.pointerId, startY: event.clientY});
     }}
     onPointerMove={event => {
      const r = active.current;
      if (!r || r.finishing || r.locked || !('pointer' in r.trigger) || r.trigger.pointer !== event.pointerId) return;
      setGesture(
       recordingGesture(
        event,
        r.trigger.startY,
        (event.currentTarget.form ?? event.currentTarget).getBoundingClientRect()
       )
      );
     }}
     onPointerUp={event => {
      const r = active.current;
      if (!r || r.finishing || r.locked || !('pointer' in r.trigger) || r.trigger.pointer !== event.pointerId) return;
      const action = recordingGesture(
       event,
       r.trigger.startY,
       (event.currentTarget.form ?? event.currentTarget).getBoundingClientRect()
      );
      if (action === 'lock') lock(r);
      else if (action === 'cancel') cancel();
      else finish(r);
     }}
     onLostPointerCapture={() => {
      const r = active.current;
      if (r && !r.finishing && !r.locked && 'pointer' in r.trigger) cancel();
     }}
     onPointerCancel={cancel}
     onKeyDown={event => {
      if (event.key === 'ArrowUp' && current && 'key' in current.trigger) {
       event.preventDefault();
       lock(current);
       return;
      }
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) void start({key: event.key});
     }}
     onKeyUp={event => {
      const r = active.current;
      if (!r || r.locked || !('key' in r.trigger) || r.trigger.key !== event.key) return;
      event.preventDefault();
      finish(r);
     }}
     onBlur={() => {
      const r = active.current;
      if (r && !r.finishing && !r.locked && 'key' in r.trigger) cancel();
     }}
    >
     {lockTarget ? <Lock size={16} /> : canceling ? <Trash2 size={16} /> : <Mic size={16} />}
    </ComposerSendButton>
   </TooltipLabel>
  </>
 );
}
