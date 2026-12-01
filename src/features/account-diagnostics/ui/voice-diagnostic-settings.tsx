import {useId, useState} from 'react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {SettingsField} from '@/shared/ui/settings-field';
import type {VoiceDiagnosticModel} from '../model/use-voice-diagnostic';

const statusText = {
 joining: 'Подключение к сеансу…',
 waiting: 'Замер начнётся при входе в звонок в течение 30 секунд.',
 running: 'Идёт замер звонка. Данные отправятся после завершения.',
 sending: 'Отправляем замер…',
 retry: 'Не удалось отправить замер. Его можно отправить снова.',
 done: 'Замер отправлен. Отчёт появится у инициатора сеанса в личке с ботом.',
 stopped: 'Замер остановлен.',
 error: 'Не удалось завершить замер.'
};

function active(model: VoiceDiagnosticModel) {
 return (
  model.phase === 'joining' ||
  model.phase === 'waiting' ||
  model.phase === 'running' ||
  model.phase === 'sending' ||
  model.phase === 'retry'
 );
}

function VoiceDiagnosticStatus({model}: {model: VoiceDiagnosticModel}) {
 if (!model.phase) return null;
 return (
  <div className="space-y-2">
   <p className="text-muted-foreground text-sm" role="status">
    {model.message || statusText[model.phase]}
   </p>
   {active(model) && (
    <div className="flex flex-wrap gap-2">
     {model.phase === 'running' && (
      <>
       <Button type="button" size="sm" variant="outline" onClick={() => model.mark('speech_started')}>
        Говорю
       </Button>
       <Button type="button" size="sm" variant="outline" onClick={() => model.mark('heard')}>
        Слышно
       </Button>
       <Button type="button" size="sm" variant="outline" onClick={() => model.mark('not_heard')}>
        Не слышно
       </Button>
      </>
     )}
     {model.phase === 'retry' && (
      <Button type="button" size="sm" variant="outline" onClick={model.retry}>
       Повторить отправку
      </Button>
     )}
     {model.phase !== 'sending' && model.phase !== 'retry' && (
      <Button type="button" size="sm" variant="ghost" onClick={model.stop}>
       Остановить замер
      </Button>
     )}
    </div>
   )}
  </div>
 );
}

export function VoiceDiagnosticSettings({model, inCall}: {model: VoiceDiagnosticModel; inCall: boolean}) {
 const [code, setCode] = useState('');
 const codeId = useId();
 const hintId = useId();
 const normalizedCode = code.trim().toLowerCase();
 const valid = /^[a-f0-9]{12}$/.test(normalizedCode);
 return (
  <section className="border-border mb-6 space-y-3 border-b pb-5" aria-label="Диагностика звонка">
   <h2 className="font-semibold">Диагностика звонка</h2>
   <p id={hintId} className="text-muted-foreground text-sm">
    Возьмите код из лички с ботом после команды /diag. При запуске вы разрешаете передать технические данные одного
    звонка. Бот отправит общий отчёт инициатору сеанса в личку. Замер длится 90 секунд и не записывает голос.
   </p>
   {!active(model) && (
    <SettingsField
     label="Код сеанса"
     htmlFor={codeId}
     control={
      <Input
       id={codeId}
       value={code}
       autoComplete="off"
       autoCapitalize="none"
       spellCheck={false}
       aria-describedby={hintId}
       onChange={event => setCode(event.target.value)}
      />
     }
     footer={
      <div className="flex flex-wrap items-center gap-2">
       {inCall && (
        <Button
         type="button"
         size="sm"
         disabled={!valid}
         onClick={() => void model.start(normalizedCode, 'active_call')}
        >
         Проверить текущий звонок
        </Button>
       )}
       <Button
        type="button"
        size="sm"
        variant={inCall ? 'outline' : 'default'}
        disabled={!valid}
        onClick={() => void model.start(normalizedCode, 'next_join')}
       >
        Проверить следующий звонок
       </Button>
      </div>
     }
    />
   )}
   <VoiceDiagnosticStatus model={model} />
  </section>
 );
}

export function VoiceDiagnosticIndicator({model}: {model: VoiceDiagnosticModel}) {
 if (!active(model)) return null;
 return (
  <aside
   className="border-border bg-popover/95 text-popover-foreground absolute inset-x-3 top-14 z-20 mx-auto w-fit max-w-[calc(100%_-_1.5rem)] rounded-lg border p-3 shadow-sm backdrop-blur-sm"
   aria-label="Диагностика звонка"
  >
   <VoiceDiagnosticStatus model={model} />
  </aside>
 );
}
