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
  <section className="space-y-4" aria-label="Настройки ИИ-агента" aria-busy={busy}>
   <h2 className="text-xl font-semibold">ИИ-агент</h2>
   <div className="space-y-2">
    <label htmlFor="ai-agent-details" className="text-sm font-medium">
     Показывать детали
    </label>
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
    <p className="text-muted-foreground text-sm">
     Кратко — названия инструментов и текст размышления. Детально — раскрываемые аргументы и ответы инструментов и
     полный доступный текст размышления.
    </p>
    <p className="text-muted-foreground text-sm">По умолчанию блок действий скрыт.</p>
   </div>
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </section>
 );
}
