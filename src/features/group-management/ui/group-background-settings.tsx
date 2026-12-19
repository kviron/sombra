import {useEffect, useRef, useState} from 'react';
import {ImagePlus, Trash2} from 'lucide-react';
import {useGroupBackground} from '@/entities/group';
import {backgroundFileAccept} from '@/shared/lib/background-image';
import {publishGroupBackground} from '../model/publish-group-background';
import type {Group} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {SettingsField} from '@/shared/ui/settings-field';

export function GroupBackgroundSettings({
 group,
 account,
 editable,
 onBusyChange,
 refresh
}: {
 group: Group;
 account: string;
 editable: boolean;
 onBusyChange: (busy: boolean) => void;
 refresh: () => Promise<unknown>;
}) {
 const input = useRef<HTMLInputElement>(null);
 const pending = useRef(false);
 const active = useRef(false);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const background = useGroupBackground(account, group.id, group.backgroundHash);
 const hasBackground = !!group.backgroundHash;

 useEffect(() => {
  active.current = true;
  return () => {
   active.current = false;
  };
 }, []);

 async function update(file?: File) {
  if (!editable || pending.current) return;
  pending.current = true;
  setBusy(true);
  setError('');
  onBusyChange(true);
  try {
   if (!active.current) return;
   await publishGroupBackground(group.id, file, () => active.current);
   if (active.current) await refresh();
  } catch (reason) {
   if (active.current) setError(reason instanceof Error ? reason.message : 'Не удалось изменить фон группы.');
  } finally {
   pending.current = false;
   if (active.current) setBusy(false);
   onBusyChange(false);
  }
 }

 return (
  <SettingsField
   label="Фон группы"
   description="Участники видят его после загрузки, если не выбрали личный фон. Для видео и сцен из каталога можно опубликовать только статичное превью."
   control={
    <div className="grid gap-3">
     {background?.image && (
      <img
       src={background.image}
       alt="Предпросмотр фона группы"
       className="aspect-video w-full max-w-sm rounded-lg border object-cover"
      />
     )}
     {editable && (
      <div className="flex flex-wrap gap-2">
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
       <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => input.current?.click()}>
        <ImagePlus />
        {hasBackground ? 'Заменить фон группы' : 'Загрузить фон группы'}
       </Button>
       {hasBackground && (
        <Button
         type="button"
         size="icon-sm"
         variant="ghost"
         aria-label="Удалить фон группы"
         disabled={busy}
         onClick={() => void update()}
        >
         <Trash2 />
        </Button>
       )}
      </div>
     )}
     {!hasBackground && !editable && (
      <p className="text-muted-foreground text-sm">У группы пока нет фоновой картинки.</p>
     )}
    </div>
   }
   footer={
    error || background?.error ? (
     <p className="text-destructive text-sm" role="alert">
      {error || background?.error}
     </p>
    ) : undefined
   }
  />
 );
}
