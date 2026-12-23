import {useEffect, useState, useSyncExternalStore} from 'react';
import {tauri, Channel} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {Switch} from '@/shared/ui/switch';
import {Badge} from '@/shared/ui/badge';
import {Check, RefreshCw, X} from 'lucide-react';
import {createUpdater} from '../model/update-controller';
import {UpdateReleaseHistory} from './release-history';

import './updates.css';

const previewKey = 'sombra.updates.preview';
function previewEnabled() {
 try {
  return localStorage.getItem(previewKey) === 'true';
 } catch {
  return false;
 }
}
const updater = createUpdater({
 preview: previewEnabled(),
 savePreview: value => localStorage.setItem(previewKey, String(value)),
 async check(preview, version) {
  const info = await tauri.commands.updates.check(preview, version);
  return info
   ? {
      ...info,
      download: async cb => {
       const progress = new Channel<{received: number; total?: number}>();
       let last = 0,
        started = false;
       progress.onmessage = event => {
        if (!started) {
         cb({event: 'Started', data: {contentLength: event.total}});
         started = true;
        }
        cb({event: 'Progress', data: {chunkLength: event.received - last}});
        last = event.received;
       };
       await tauri.commands.updates.download(progress, info.version);
      },
      install: () => tauri.commands.updates.install(info.version),
      close: async () => {}
     }
   : null;
 },
 relaunch: () => tauri.commands.updates.restart()
});
const useUpdate = () => useSyncExternalStore(updater.subscribe, updater.snapshot);
let availability: Promise<boolean> | undefined;
function configured() {
 return (availability ??= tauri.isTauri() ? tauri.commands.updates.configured() : Promise.resolve(false));
}
export async function checkForUpdates() {
 window.dispatchEvent(new Event('sombra:open-updates'));
 if (await configured().catch(() => false)) await updater.check();
}
export function UpdateNotice() {
 const state = useUpdate();
 const [dismissed, setDismissed] = useState<string>();
 useEffect(() => {
  let active = true;
  const poll = () => {
   void configured().then(ok => {
    if (active && ok) void updater.check();
   });
  };
  const first = setTimeout(poll, 10000),
   timer = setInterval(poll, 4 * 60 * 60 * 1000);
  window.addEventListener('online', poll);
  return () => {
   active = false;
   clearTimeout(first);
   clearInterval(timer);
   window.removeEventListener('online', poll);
  };
 }, []);
 if (state.manual || dismissed === state.version || state.phase !== 'available') return null;
 return (
  <aside
   className="update-notice bg-card/80 text-card-foreground shadow-lg backdrop-blur-md"
   aria-label="Обновление Sombra"
  >
   <span role="status">Доступна Sombra {state.version}.</span>
   <Button
    variant="secondary"
    size="sm"
    onClick={() => {
     window.dispatchEvent(new Event('sombra:open-updates'));
     void updater.download();
    }}
   >
    Обновить
   </Button>
   <Button
    variant="ghost"
    size="icon-sm"
    aria-label="Скрыть уведомление об обновлении"
    onClick={() => setDismissed(state.version)}
   >
    <X />
   </Button>
  </aside>
 );
}
function message(state: ReturnType<typeof updater.snapshot>) {
 switch (state.phase) {
  case 'idle':
   return 'Проверяем автоматически при запуске и каждые 4 часа.';
  case 'checking':
   return 'Проверяем обновления…';
  case 'current':
   return 'У вас последняя версия Sombra.';
  case 'available':
   return 'Доступна Sombra ' + state.version;
  case 'downloading':
   return 'Загружаем обновление' + (state.percent === undefined ? '…' : ': ' + state.percent + '%');
  case 'ready':
   return 'Подпись Sombra ' + state.version + ' проверена. Версия готова к установке.';
  case 'installing':
   return 'Устанавливаем обновление…';
  case 'restart':
   return 'Обновление установлено. Перезапустите Sombra.';
  case 'error':
   return state.message;
 }
}
export function UpdateSettings({inCall}: {inCall: boolean}) {
 const state = useUpdate();
 const [enabled, setEnabled] = useState<boolean | null>(null),
  [version, setVersion] = useState('');
 useEffect(() => {
  void configured().then(setEnabled);
  if (tauri.isTauri())
   void tauri
    .appVersion()
    .then(setVersion)
    .catch(() => {});
 }, []);
 const busy = ['checking', 'downloading', 'installing'].includes(state.phase);
 const confirmation = state.manual && state.phase === 'ready' && (
  <p className="text-sm break-words" role="status">
   Установить Sombra {state.version} вместо {version}? Приложение закроется. В старой версии могут отсутствовать
   исправления безопасности и поддержка новых настроек.
  </p>
 );
 const action =
  state.phase === 'available'
   ? () => updater.download()
   : state.phase === 'ready'
     ? () => updater.install()
     : state.phase === 'restart'
       ? () => updater.restart()
       : () => updater.check();
 return (
  <section className="update-settings grid min-w-0 gap-6" aria-label="Обновления Sombra">
   <div className="update-version-panel border-border bg-secondary flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] border p-4">
    <div>
     <h2 className="text-sm font-semibold">Sombra {version && <Badge variant="secondary">{version}</Badge>}</h2>
     <p role="status">
      {enabled && state.phase === 'current' && <Check size={14} aria-hidden="true" />}
      {enabled === null
       ? 'Проверяем настройки…'
       : !enabled
         ? tauri.isTauri()
           ? 'Канал обновлений ещё не настроен для этой сборки.'
           : 'Обновления доступны в установленном приложении.'
         : message(state)}
     </p>
     {confirmation}
    </div>
    {enabled && state.manual && state.phase === 'ready' && (
     <Button variant="outline" onClick={() => void updater.cancelSelection()}>
      Отмена
     </Button>
    )}
    {enabled && (
     <Button
      disabled={busy || (inCall && (state.phase === 'ready' || state.phase === 'restart'))}
      onClick={() => void action()}
     >
      {!busy && ['idle', 'current', 'error'].includes(state.phase) && <RefreshCw data-icon="inline-start" />}
      {state.phase === 'available'
       ? 'Скачать обновление'
       : state.phase === 'ready'
         ? 'Установить и перезапустить'
         : state.phase === 'restart'
           ? 'Перезапустить'
           : busy
             ? 'Подождите…'
             : 'Проверить обновления'}
     </Button>
    )}
   </div>
   {enabled && (
    <div className="update-settings-body">
     <label className="flex items-center justify-between gap-4">
      <span className="grid gap-1">
       <span className="text-sm font-medium">Получать предварительные версии</span>
       <span id="preview-hint" className="settings-hint">
        Новые функции до официального выпуска. Возможны ошибки. После отключения вы получите следующую стабильную версию
        без отката.
       </span>
      </span>
      <Switch
       aria-label="Получать предварительные версии"
       aria-describedby="preview-hint"
       checked={updater.preview()}
       disabled={busy || state.phase === 'restart'}
       onCheckedChange={value => void updater.setPreview(value)}
      />
     </label>
     {state.message && state.phase !== 'error' && <p role="alert">{state.message}</p>}
     {state.phase === 'downloading' && <progress aria-label="Загрузка обновления" max={100} value={state.percent} />}
     <p className="settings-hint">
      Установка закроет приложение. Сначала завершите разговор; черновики сообщений сохраняются.
     </p>
     {inCall && <p className="settings-hint">Завершите звонок перед установкой.</p>}
     {state.notes && (
      <section className="update-release">
       <h3>Что нового в {state.version}</h3>
       <ul>
        {state.notes
         .trim()
         .split(/\r?\n\s*\r?\n/)
         .map((part, index) => (
          <li key={index} className="update-notes">
           {part}
          </li>
         ))}
       </ul>
      </section>
     )}
    </div>
   )}
   <UpdateReleaseHistory
    action={({tag}) => {
     if (!enabled || !version || !/^v\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(tag)) return null;
     const target = tag.slice(1);
     if (target === version) return <Badge variant="secondary">Установлена</Badge>;
     const selected = state.manual && state.version === target;
     if (selected && state.phase === 'ready')
      return (
       <div className="grid min-w-0 basis-full gap-2">
        {confirmation}
        {state.message && <p role="alert">{state.message}</p>}
        {inCall && <p>Завершите звонок перед установкой.</p>}
        <div className="flex flex-wrap gap-2">
         <Button size="sm" disabled={inCall} onClick={() => void updater.install()}>
          Установить и перезапустить
         </Button>
         <Button size="sm" variant="outline" onClick={() => void updater.cancelSelection()}>
          Отмена
         </Button>
        </div>
       </div>
      );
     return (
      <>
       {selected && (busy || state.phase === 'error') && (
        <p role="status" className="basis-full">
         {message(state)}
        </p>
       )}
       <Button
        variant="outline"
        size="sm"
        disabled={busy || state.phase === 'restart'}
        onClick={() => void updater.selectRelease(target)}
       >
        Скачать {target}
       </Button>
      </>
     );
    }}
   />
  </section>
 );
}
