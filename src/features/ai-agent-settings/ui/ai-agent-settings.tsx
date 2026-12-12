import {SettingsField} from '@/shared/ui/settings-field';
import type {AgentDetailMode, ChatPreferences} from '@/shared/types';
import {OptionsSelect} from '@/shared/ui/select';
import {useAiAgentSettings} from '../model/use-ai-agent-settings';

export function AiAgentSettings({
 preferences,
 onSaved
}: {
 preferences?: ChatPreferences;
 onSaved: (preferences: ChatPreferences) => void;
}) {
 const mode = preferences?.aiAgentDetails ?? 'none';
 const {busy, error, change} = useAiAgentSettings(onSaved);
 return (
  <section className="grid gap-3" aria-label="Настройки ИИ-агента" aria-busy={busy}>
   <SettingsField
    label="Действия агента в чате"
    htmlFor="ai-agent-details"
    description="Выберите, что показывать рядом с ответом агента."
    control={
     <OptionsSelect
      id="ai-agent-details"
      label="Действия агента в чате"
      value={mode}
      options={[
       {value: 'none', label: 'Только ответ'},
       {value: 'brief', label: 'Кратко'},
       {value: 'detailed', label: 'Детально'}
      ]}
      onValueChange={value => void change(value as AgentDetailMode)}
      disabled={busy}
     />
    }
   />
   <div className="mt-2 grid gap-2 text-sm">
    <h3 className="font-medium">Пример ответа</h3>
    <div className="bg-card grid gap-2 rounded-xl border p-4">
     <strong className="text-primary">Сомбра</strong>
     {mode !== 'none' && (
      <div className="border-primary/50 text-muted-foreground grid gap-1 border-l-2 pl-3">
       <span>Ищу нужный файл в переписке</span>
       {mode === 'brief' ? (
        <span>Поиск файлов</span>
       ) : (
        <details>
         <summary className="cursor-pointer">Поиск файлов</summary>
         <p>Запрос · расписание</p>
         <p>Найдено · 1 файл</p>
        </details>
       )}
      </div>
     )}
     <p>Нашла расписание на пятницу в файле «Встречи.pdf».</p>
    </div>
    <p className="text-muted-foreground">
     {mode === 'none'
      ? 'Шаги скрыты. В чате остаётся ответ.'
      : mode === 'brief'
        ? 'Видны пояснения и названия инструментов.'
        : 'Раскройте шаг, чтобы увидеть параметры запроса и результат.'}
    </p>
   </div>
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </section>
 );
}
