import {Tabs} from 'radix-ui';
import {DiagnosticJournal} from './diagnostic-journal';
import {McpSettings, type McpSettingsModel} from './mcp-settings';
import type {VoiceDiagnosticModel} from '../model/use-voice-diagnostic';
import {VoiceDiagnosticSettings} from './voice-diagnostic-settings';

const sections = [
 {id: 'log', label: 'Журнал логирования'},
 {id: 'mcp', label: 'MCP'},
 {id: 'settings', label: 'Настройки'}
] as const;

export function DiagnosticsSettings({
 mcp,
 voice,
 inCall
}: {
 mcp: McpSettingsModel;
 voice?: VoiceDiagnosticModel;
 inCall: boolean;
}) {
 return (
  <Tabs.Root defaultValue="log">
   <Tabs.List className="border-border mb-5 flex flex-wrap gap-x-4 border-b" aria-label="Разделы диагностики">
    {sections.map(({id, label}) => (
     <Tabs.Trigger
      key={id}
      value={id}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring data-[state=active]:border-primary data-[state=active]:text-foreground -mb-px border-b-2 border-transparent px-1 py-2 text-sm font-medium outline-none focus-visible:ring-2"
     >
      {label}
     </Tabs.Trigger>
    ))}
   </Tabs.List>
   <Tabs.Content value="log">
    <DiagnosticJournal />
   </Tabs.Content>
   <Tabs.Content value="mcp">
    {mcp.supported ? (
     <McpSettings model={mcp} />
    ) : (
     <p className="text-muted-foreground">Подключение MCP доступно в настольной Sombra.</p>
    )}
   </Tabs.Content>
   <Tabs.Content value="settings" className="space-y-5">
    {voice && <VoiceDiagnosticSettings model={voice} inCall={inCall} />}
    <section aria-labelledby="network-retention-heading" className="space-y-1">
     <h2 id="network-retention-heading" className="font-semibold">
      Хранение журнала
     </h2>
     <p className="text-muted-foreground">
      События хранятся до 48 часов. Последние 200 запросов доступны до закрытия приложения.
     </p>
    </section>
   </Tabs.Content>
  </Tabs.Root>
 );
}
