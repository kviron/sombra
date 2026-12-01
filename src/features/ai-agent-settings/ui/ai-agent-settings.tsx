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
 const {busy, error, change} = useAiAgentSettings(onSaved);
 return (
  <section className="grid gap-3" aria-label="Настройки ИИ-агента" aria-busy={busy}>
   <h2 className="text-sm font-semibold">ИИ-агент</h2>
   <SettingsField
    label="Показывать детали"
    htmlFor="ai-agent-details"
    descriptionMode="tooltip"
    descriptionLabel="О деталях действий ИИ-агента"
    description={
     <div className="space-y-2">
      <p>Нет — блок действий скрыт. Этот режим используется по умолчанию.</p>
      <p>Кратко — названия инструментов и текст размышления.</p>
      <p>Детально — раскрываемые аргументы и ответы инструментов и полный доступный текст размышления.</p>
     </div>
    }
    control={
     <OptionsSelect
      id="ai-agent-details"
      label="Показывать детали"
      value={preferences?.aiAgentDetails ?? 'none'}
      options={[
       {value: 'none', label: 'Нет'},
       {value: 'brief', label: 'Кратко'},
       {value: 'detailed', label: 'Детально'}
      ]}
      onValueChange={value => void change(value as AgentDetailMode)}
      disabled={busy}
     />
    }
   />
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </section>
 );
}
