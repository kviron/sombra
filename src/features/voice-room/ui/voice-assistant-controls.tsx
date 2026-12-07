import {useRef, useState} from 'react';
import {Button} from '@/shared/ui/button';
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

 return (
  <section
   className="bg-card/70 mx-auto mb-2 flex w-fit max-w-[calc(100%-1rem)] shrink-0 flex-col gap-2 rounded-xl border p-2"
   aria-label="Голосовая Сомбра"
  >
   <div className="flex flex-wrap items-center justify-center gap-2">
    {status && (
     <span role="status">
      {status}
      {hearing && ' · Слышит ваш микрофон'}
      {active &&
       (assistant.listening || voice.assistantTalkHeld) &&
       !hearing &&
       !microphoneOff &&
       ' · Подключает микрофон…'}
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
     <Button
      size="sm"
      variant="outline"
      aria-pressed={assistant.listening}
      disabled={busy || (microphoneOff && !assistant.listening)}
      onClick={() => void run({type: 'listen', enabled: !assistant.listening})}
     >
      Передавать микрофон Сомбре
     </Button>
    )}
    {assistant.canStop && assistant.generation && (
     <Button size="sm" variant="outline" disabled={busy} onClick={() => void run({type: 'stop'})}>
      Отключить Сомбру
     </Button>
    )}
   </div>
   {active && !assistant.listening && !microphoneOff && (
    <small className="text-muted-foreground">
     Удерживайте <kbd>{ASSISTANT_TALK_KEY}</kbd> для разговора с Сомброй
    </small>
   )}
   {active && assistant.listening && microphoneOff && <small role="status">Микрофон выключен</small>}
   {active && (
    <form
     className="flex gap-2"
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
     <Button type="submit" size="sm" disabled={!trimmed || busy}>
      Отправить
     </Button>
    </form>
   )}
   {error && (
    <small className="text-destructive" role="alert">
     {error}
    </small>
   )}
  </section>
 );
}
