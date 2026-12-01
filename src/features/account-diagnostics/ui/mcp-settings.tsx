import {useState} from 'react';
import {Button} from '@/shared/ui/button';
import {Switch} from '@/shared/ui/switch';
import {SettingsField} from '@/shared/ui/settings-field';
import type {McpConnection} from '@/shared/api/tauri';

export type McpSettingsModel = {
 supported: boolean;
 ready: boolean;
 connection: McpConnection | null;
 busy: boolean;
 error: string;
 canAllowCamera: boolean;
 cameraAllowed: boolean;
 setEnabled: (enabled: boolean) => Promise<void>;
 setCameraAllowed: (allowed: boolean) => void;
};

export function McpSettings({model}: {model: McpSettingsModel}) {
 const [feedback, setFeedback] = useState('');
 if (!model.supported) return null;
 const {connection} = model;
 async function copyConnection() {
  if (!connection) return;
  try {
   await navigator.clipboard.writeText(JSON.stringify(connection));
   setFeedback('Адрес и временный токен скопированы.');
  } catch {
   setFeedback('Не удалось скопировать параметры подключения.');
  }
 }
 return (
  <section className="border-border mb-6 space-y-3 border-b pb-5" aria-label="MCP для тестирования">
   <SettingsField
    label="MCP для тестирования"
    htmlFor="mcp-testing"
    description="Локальное подключение к голосу и журналу Sombra."
    control={
     <Switch
      id="mcp-testing"
      checked={!!connection}
      disabled={!model.ready || model.busy}
      onCheckedChange={enabled => {
       setFeedback('');
       void model.setEnabled(enabled);
      }}
     />
    }
   />
   {connection && (
    <div className="space-y-3">
     <div className="flex flex-wrap items-center gap-3">
      <code className="text-sm break-all">{connection.url}</code>
      <Button type="button" variant="outline" size="sm" onClick={() => void copyConnection()}>
       Скопировать подключение
      </Button>
     </div>
     {model.canAllowCamera && (
      <SettingsField
       label="Разрешить MCP включать камеру в этом звонке"
       htmlFor="mcp-camera"
       control={<Switch id="mcp-camera" checked={model.cameraAllowed} onCheckedChange={model.setCameraAllowed} />}
      />
     )}
     {feedback && (
      <p className="text-sm" role="status">
       {feedback}
      </p>
     )}
    </div>
   )}
   {model.error && (
    <p className="text-destructive text-sm" role="alert">
     {model.error}
    </p>
   )}
  </section>
 );
}
