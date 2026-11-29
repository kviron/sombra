import {useCallback, useEffect, useRef, useState} from 'react';
import {Mic} from 'lucide-react';
import {toast} from 'sonner';
import {ComposerSendButton} from '@/shared/ui/elements-composer';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {encodeVoiceWave, VOICE_LIMIT_MS, VOICE_SAMPLE_RATE, voiceMessageName} from '@/shared/lib/voice-message';

type MicrophoneCapture = {stream: MediaStream; close: () => void};

type Recording = {
 trigger: {pointer: number} | {key: string};
 gain: number;
 input?: MicrophoneCapture;
 recorder?: MediaRecorder;
 startedAt?: number;
 limit?: number;
 capped?: boolean;
 submitting?: boolean;
 data?: Blob;
 finishing: boolean;
};

function release(recording: Recording) {
 window.clearTimeout(recording.limit);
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
 const [phase, setPhase] = useState<'idle' | 'requesting' | 'recording' | 'limit' | 'finishing'>('idle');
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
  setPhase('idle');
 }, []);

 useEffect(() => {
  function escape(event: KeyboardEvent) {
   if (event.key === 'Escape' && active.current) {
    event.preventDefault();
    cancel();
   }
  }
  function hidden() {
   if (document.hidden) cancel();
  }
  window.addEventListener('keydown', escape);
  window.addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', hidden);
  return () => {
   window.removeEventListener('keydown', escape);
   window.removeEventListener('blur', cancel);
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
  if (!recording.capped && recording.recorder?.state !== 'recording') {
   cancel();
   return;
  }
  recording.finishing = true;
  setPhase('finishing');
  if (recording.data) void submit(recording, recording.data);
  else if (!recording.capped) recording.recorder?.stop();
 }

 async function submit(recording: Recording, blob: Blob) {
  if (active.current !== recording || recording.submitting) return;
  recording.submitting = true;
  try {
   const decoder = new OfflineAudioContext(1, 1, VOICE_SAMPLE_RATE);
   const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
   if (active.current !== recording) return;
   if (!audio.length) throw new Error('Запись получилась пустой.');
   const channels = Array.from({length: audio.numberOfChannels}, (_, index) => audio.getChannelData(index));
   const wave = encodeVoiceWave(channels, {requireSignal: true, gain: recording.gain});
   await send.current(new File([wave], voiceMessageName(), {type: wave.type}));
  } catch (error) {
   if (active.current === recording)
    toast.error(error instanceof Error && error.message ? error.message : 'Не удалось отправить голосовое сообщение.');
  } finally {
   if (active.current === recording) cancel();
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
    if (!recording.data || (!recording.finishing && !recording.capped)) {
     cancel();
     toast.error('Запись прервалась. Попробуйте ещё раз.');
    } else if (recording.finishing) {
     void submit(recording, recording.data);
    }
   };
   recorder.start();
   recording.startedAt = performance.now();
   recording.limit = window.setTimeout(() => {
    if (active.current !== recording || recorder.state !== 'recording') return;
    recording.capped = true;
    recorder.stop();
    setPhase('limit');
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

 const stateLabel =
  phase === 'requesting'
   ? 'Подключаем микрофон…'
   : phase === 'finishing'
     ? 'Отправляем запись…'
     : phase === 'limit'
       ? '2:00 · отпустите, чтобы отправить'
       : 'Запись';
 return (
  <>
   {phase !== 'idle' && (
    <div className="bg-background pointer-events-none absolute inset-x-2 right-12 bottom-2 z-10 flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm">
     <span role="status" className="truncate">
      {stateLabel}
     </span>
     {phase === 'recording' && (
      <>
       <span aria-hidden="true" className="bg-destructive order-first size-2 shrink-0 rounded-full" />
       <span aria-hidden="true" className="text-muted-foreground tabular-nums">
        {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
       </span>
       <span className="text-muted-foreground ml-auto hidden truncate text-xs sm:inline">Escape — отменить</span>
      </>
     )}
    </div>
   )}
   <TooltipLabel content={supported ? 'Удерживайте, чтобы записать голосовое сообщение' : 'Запись аудио недоступна'}>
    <ComposerSendButton
     type="button"
     aria-label="Записать голосовое сообщение"
     aria-pressed={phase === 'recording'}
     disabled={!supported || (disabled && phase === 'idle')}
     className={phase === 'recording' ? 'bg-destructive touch-none text-white select-none' : 'touch-none select-none'}
     onContextMenu={event => event.preventDefault()}
     onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0 || active.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      void start({pointer: event.pointerId});
     }}
     onPointerUp={event => {
      const recording = active.current;
      if (!recording || !('pointer' in recording.trigger) || recording.trigger.pointer !== event.pointerId) return;
      const bounds =
       event.currentTarget.closest('form')?.getBoundingClientRect() ?? event.currentTarget.getBoundingClientRect();
      if (
       event.clientX < bounds.left ||
       event.clientX > bounds.right ||
       event.clientY < bounds.top ||
       event.clientY > bounds.bottom
      )
       cancel();
      else finish(recording);
     }}
     onLostPointerCapture={() => {
      const recording = active.current;
      if (recording && !recording.finishing && 'pointer' in recording.trigger) cancel();
     }}
     onPointerCancel={cancel}
     onKeyDown={event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) void start({key: event.key});
     }}
     onKeyUp={event => {
      const recording = active.current;
      if (!recording || !('key' in recording.trigger) || recording.trigger.key !== event.key) return;
      event.preventDefault();
      finish(recording);
     }}
     onBlur={() => {
      const recording = active.current;
      if (recording && !recording.finishing && 'key' in recording.trigger) cancel();
     }}
    >
     <Mic size={16} aria-hidden="true" />
    </ComposerSendButton>
   </TooltipLabel>
  </>
 );
}
