import {useRef, useState} from 'react';
import {Button} from '@/shared/ui/button';
import {Mic, MicOff, Send, X} from 'lucide-react';
import {SombraMark} from '@/shared/ui/sombra-mark';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {Input} from '@/shared/ui/input';
import type {VoiceAssistant} from '@/shared/types';
import {ASSISTANT_TALK_KEY, type Voice} from '../model/use-voice';

const statuses: Record<VoiceAssistant['state'], string> = {
 idle: '',
 starting: 'Сомбра подключается…',
 active: 'Сомбра на связи',
 stopping: 'Сомбра отключается…',
 failed: 'Сомбра недоступна'
};

export function VoiceAssistantControls({voice, assistant}: {voice: Voice; assistant: VoiceAssistant}) {
 const [text, setText] = useState('');
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const retry = useRef<{key: string; id: string} | null>(null);
 const active = assistant.state === 'active' && Boolean(assistant.generation);
 const microphoneOff = voice.muted || voice.deaf;
 const listening = assistant.listening || (voice.assistantTalkHeld && assistant.pushToTalk);
 const hearing = active && listening && assistant.listeningApplied && !microphoneOff;
 const trimmed = text.trim();
 const status =
  assistant.reason === 'session_timeout'
   ? 'Время разговора с Сомброй закончилось'
   : statuses[assistant.state] || (!assistant.canStart ? 'Приглашение Сомбры недоступно' : '');

 function requestId(key: string) {
  if (retry.current?.key !== key) retry.current = {key, id: crypto.randomUUID()};
  return retry.current.id;
 }

 async function run(command: Parameters<Voice['controlAssistant']>[0]) {
  if (busy) return;
  setBusy(true);
  setError('');
  try {
   await voice.controlAssistant(command, assistant.generation);
   if (command.type === 'input') setText('');
   if (command.type === 'input' || command.type === 'start') retry.current = null;
  } catch (failure) {
   setError(failure instanceof Error ? failure.message : 'Не удалось выполнить действие.');
  } finally {
   setBusy(false);
  }
 }

 const micLabel = assistant.listening ? 'Перестать передавать микрофон Сомбре' : 'Передавать микрофон Сомбре';
 const hint = microphoneOff
  ? 'Микрофон выключен'
  : hearing
    ? 'Слышит ваш микрофон'
    : listening
      ? 'Подключает микрофон…'
      : 'Удерживайте ' + ASSISTANT_TALK_KEY;
 return (
  <section
   className="bg-card/80 mx-auto mb-2 flex w-fit max-w-[calc(100%-1rem)] shrink-0 flex-col gap-1 rounded-xl border p-1.5"
   aria-label="Голосовая Сомбра"
  >
   <div className="flex flex-wrap items-center justify-center gap-1">
    <SombraMark className="mx-1 size-6" />
    {status && (
     <span role="status" className="mr-auto min-w-0 flex-1 pr-2 text-xs font-medium">
      {status}
      {active && (
       <small className={hearing ? 'text-primary block text-xs' : 'text-muted-foreground block text-xs'}>{hint}</small>
      )}
     </span>
    )}
    {(assistant.state === 'idle' || assistant.state === 'failed') && (
     <Button
      size="sm"
      disabled={busy || !assistant.canStart}
      onClick={() => void run({type: 'start', requestId: requestId('start')})}
     >
      Позвать Сомбру
     </Button>
    )}
    {active && (
     <TooltipLabel content={micLabel}>
      <Button
       size="icon-sm"
       variant={assistant.listening ? 'default' : 'ghost'}
       aria-label={micLabel}
       aria-pressed={assistant.listening}
       disabled={busy || (microphoneOff && !assistant.listening)}
       onClick={() => void run({type: 'listen', enabled: !assistant.listening})}
      >
       {assistant.listening ? <Mic /> : <MicOff />}
      </Button>
     </TooltipLabel>
    )}
    {assistant.canStop && assistant.generation && (
     <TooltipLabel content="Отключить Сомбру">
      <Button
       size="icon-sm"
       variant="ghost"
       aria-label="Отключить Сомбру"
       disabled={busy}
       onClick={() => void run({type: 'stop'})}
      >
       <X />
      </Button>
     </TooltipLabel>
    )}
   </div>
   {active && (
    <form
     className="flex gap-1"
     onSubmit={event => {
      event.preventDefault();
      if (trimmed && !busy) void run({type: 'input', requestId: requestId(trimmed), text: trimmed});
     }}
    >
     <Input
      className="min-w-0"
      value={text}
      disabled={busy}
      onChange={event => setText(event.target.value)}
      maxLength={500}
      placeholder="Спросить Сомбру"
      aria-label="Спросить Сомбру"
     />
     <Button type="submit" size="icon-sm" aria-label="Отправить Сомбре" disabled={!trimmed || busy}>
      <Send />
     </Button>
    </form>
   )}
   {error && (
    <small className="text-destructive max-w-xs break-words" role="alert">
     {error}
    </small>
   )}
  </section>
 );
}
