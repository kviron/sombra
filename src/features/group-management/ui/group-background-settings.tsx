import {useEffect, useRef, useState} from 'react';
import {Trash2, Upload} from 'lucide-react';
import {useGroupBackground} from '@/entities/group';
import {WallpaperAction, WallpaperSettings, type WallpaperCatalogState} from '@/entities/wallpaper';
import {backgroundFileAccept} from '@/shared/lib/background-image';
import {publishGroupBackground} from '../model/publish-group-background';
import type {Group} from '@/shared/types';

export function GroupBackgroundSettings({
 group,
 account,
 scope,
 supported,
 editable,
 catalogState,
 onBusyChange,
 refresh
}: {
 group: Group;
 account: string;
 scope?: string;
 supported: boolean;
 editable: boolean;
 catalogState: WallpaperCatalogState;
 onBusyChange: (busy: boolean) => void;
 refresh: () => Promise<unknown>;
}) {
 const input = useRef<HTMLInputElement>(null);
 const pending = useRef(false);
 const active = useRef(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const hash = supported ? group.backgroundHash : undefined;
 const background = useGroupBackground(account, group.id, hash);
 const hasBackground = !!hash;

 useEffect(() => {
  active.current = true;
  return () => {
   active.current = false;
  };
 }, []);

 async function publish(file: File | undefined, signal?: AbortSignal) {
  const available = () => active.current && !signal?.aborted;
  if (!editable || !available()) return;
  await publishGroupBackground(group.id, file, available);
  if (available()) await refresh();
 }

 async function update(file?: File) {
  if (!editable || pending.current) return;
  pending.current = true;
  setBusy(true);
  setError('');
  onBusyChange(true);
  try {
   await publish(file);
  } catch (reason) {
   if (active.current) setError(reason instanceof Error ? reason.message : 'Не удалось изменить фон группы.');
  } finally {
   pending.current = false;
   if (active.current) setBusy(false);
   onBusyChange(false);
  }
 }

 return (
  <WallpaperSettings
   scope={scope}
   group
   showCatalog
   catalogState={catalogState}
   onBusyChange={onBusyChange}
   shared={
    supported
     ? {
        configured: hasBackground,
        thumbnail: background?.image,
        error: error || background?.error,
        busy,
        onShare: editable ? publish : undefined,
        actions: editable
         ? disabled => (
            <>
             <input
              ref={input}
              type="file"
              accept={backgroundFileAccept}
              aria-label="Файл общего фона"
              hidden
              onChange={event => {
               const file = event.currentTarget.files?.[0];
               event.currentTarget.value = '';
               if (file) void update(file);
              }}
             />
             <WallpaperAction
              label={hasBackground ? 'Заменить общий фон группы' : 'Загрузить общий фон группы'}
              disabled={disabled}
              onClick={() => input.current?.click()}
             >
              <Upload aria-hidden />
             </WallpaperAction>
             {hasBackground && (
              <WallpaperAction
               label="Удалить общий фон группы"
               disabled={disabled}
               onClick={() => {
                if (window.confirm('Удалить общий фон для всех участников группы?')) void update();
               }}
              >
               <Trash2 aria-hidden />
              </WallpaperAction>
             )}
            </>
           )
         : undefined
       }
     : undefined
   }
  />
 );
}
