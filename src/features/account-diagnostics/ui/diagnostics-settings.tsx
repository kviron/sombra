import {Tabs, TabsList, TabsTrigger, TabsContent} from '@/shared/ui/tabs';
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
  <Tabs defaultValue="log">
   <TabsList variant="line" className="mb-5 h-auto max-w-full flex-wrap" aria-label="Разделы диагностики">
    {sections.map(({id, label}) => (
     <TabsTrigger key={id} value={id}>
      {label}
     </TabsTrigger>
    ))}
   </TabsList>
   <TabsContent value="log">
    <DiagnosticJournal />
   </TabsContent>
   <TabsContent value="mcp">
    {mcp.supported ? (
     <McpSettings model={mcp} />
    ) : (
     <p className="text-muted-foreground">Подключение MCP доступно в настольной Sombra.</p>
    )}
   </TabsContent>
   <TabsContent value="settings" className="space-y-5">
    {voice && <VoiceDiagnosticSettings model={voice} inCall={inCall} />}
    <section aria-labelledby="network-retention-heading" className="space-y-1">
     <h2 id="network-retention-heading" className="font-semibold">
      Хранение журнала
     </h2>
     <p className="text-muted-foreground">
      События хранятся до 48 часов. Последние 200 запросов доступны до закрытия приложения.
     </p>
    </section>
   </TabsContent>
  </Tabs>
 );
}
