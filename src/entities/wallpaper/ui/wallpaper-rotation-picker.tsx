import {useEffect, useState} from 'react';
import {Dialog} from 'radix-ui';
import {Images, X} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import {DialogBackdrop, DialogSurface, preventNativeTitlebarOutside} from '@/shared/ui/dialog-surface';
import {Empty, EmptyHeader, EmptyMedia, EmptyTitle} from '@/shared/ui/empty';
import type {CatalogItem} from '@/shared/types';
import {workshopKind} from '../model/catalog';
import type {RotationEntry} from '../model/rotation-policy';
import {WorkshopCard, WorkshopGrid, WorkshopGridSkeleton} from './workshop-card';
import {LocalWorkshopPreview} from './workshop-preview';

function RotationCardCheckbox({
 label,
 checked,
 onCheckedChange
}: {
 label: string;
 checked: boolean;
 onCheckedChange: (checked: boolean) => void;
}) {
 return (
  <label className="has-[:focus-visible]:ring-ring absolute inset-0 z-20 cursor-pointer rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset">
   <Checkbox
    checked={checked}
    aria-label={label}
    className="absolute top-2 right-2 size-5 border-white/60 bg-black/70"
    onCheckedChange={value => onCheckedChange(value === true)}
   />
  </label>
 );
}

export function WallpaperRotationPicker({
 entries,
 items,
 error,
 revision,
 onSave
}: {
 entries: RotationEntry[];
 items?: CatalogItem[];
 error?: boolean;
 revision: number;
 onSave: (draft: RotationEntry[], openedRevision: number) => boolean;
}) {
 const [openedRevision, setOpenedRevision] = useState<number>();
 const [draft, setDraft] = useState<RotationEntry[]>([]);
 const [saveFailed, setSaveFailed] = useState(false);
 useEffect(() => {
  const cancel = () => setOpenedRevision(undefined);
  window.addEventListener('authchange', cancel);
  return () => window.removeEventListener('authchange', cancel);
 }, []);
 function changeOpen(value: boolean) {
  if (value) {
   setDraft(entries);
   setSaveFailed(false);
  }
  setOpenedRevision(value ? revision : undefined);
 }
 function toggle(entry: RotationEntry, checked: boolean) {
  setDraft(previous =>
   checked
    ? [...previous.filter(item => item.id !== entry.id), entry]
    : previous.filter(item => item.id !== entry.id || item.key !== entry.key)
  );
 }
 useEffect(() => {
  if (openedRevision !== undefined && openedRevision !== revision) setOpenedRevision(undefined);
 }, [openedRevision, revision]);
 const missing = items
  ? draft.filter(entry => !items.some(item => item.id === entry.id && item.rotationKey === entry.key))
  : [];
 return (
  <Dialog.Root open={openedRevision === revision} onOpenChange={changeOpen}>
   <Dialog.Trigger asChild>
    <Button type="button" variant="outline">
     <Images aria-hidden="true" />
     Установить список
    </Button>
   </Dialog.Trigger>
   <Dialog.Portal>
    <DialogBackdrop className="z-[150]" />
    <DialogSurface
     onPointerDownOutside={preventNativeTitlebarOutside}
     className="sombra-workshop-surface border-glass-line text-foreground fixed inset-0 z-[151] m-auto grid h-[48rem] w-[min(94vw,920px)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-xl border"
    >
     <header className="border-glass-line flex items-center justify-between gap-2 border-b p-3">
      <Dialog.Title className="text-sm font-semibold">Обои для очереди</Dialog.Title>
      <Dialog.Description className="sr-only">
       Отметьте установленные обои. Выбор меняет очередь, а не текущий фон.
      </Dialog.Description>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть выбор обоев">
        <X aria-hidden="true" />
       </Button>
      </Dialog.Close>
     </header>
     <div className="min-h-0 [scrollbar-gutter:stable] overflow-y-auto p-3" aria-busy={!items && !error}>
      {error ? (
       <p role="status" className="text-muted-foreground text-sm">
        Не удалось обновить установленные обои.
       </p>
      ) : !items ? (
       <WorkshopGridSkeleton columns={4} />
      ) : items.length === 0 && missing.length === 0 ? (
       <Empty>
        <EmptyHeader>
         <EmptyMedia>
          <Images aria-hidden="true" />
         </EmptyMedia>
         <EmptyTitle>Нет установленных обоев для очереди</EmptyTitle>
        </EmptyHeader>
       </Empty>
      ) : (
       <WorkshopGrid columns={4}>
        {items.map(item => (
         <WorkshopCard
          key={item.rotationKey}
          title={item.title}
          kind={workshopKind(item.kind, item.tags, item.importKind)}
          preview={<LocalWorkshopPreview item={item} passive />}
          overlay={
           <RotationCardCheckbox
            checked={draft.some(entry => entry.id === item.id && entry.key === item.rotationKey)}
            label={item.title}
            onCheckedChange={checked => {
             if (item.rotationKey) toggle({id: item.id, key: item.rotationKey}, checked);
            }}
           />
          }
         >
          {null}
         </WorkshopCard>
        ))}
        {missing.map(entry => (
         <WorkshopCard
          key={'missing:' + entry.key}
          title={'Фон №' + entry.id}
          preview={
           <div className="grid size-full place-items-center">
            <Images className="text-muted-foreground" />
           </div>
          }
          footerMeta={<span className="text-xs text-white/85">Недоступен</span>}
          overlay={
           <RotationCardCheckbox
            checked
            label={'Недоступный фон №' + entry.id}
            onCheckedChange={() => toggle(entry, false)}
           />
          }
         >
          {null}
         </WorkshopCard>
        ))}
       </WorkshopGrid>
      )}
     </div>
     <footer className="border-glass-line flex items-center justify-between gap-2 border-t p-3">
      <div className="text-muted-foreground min-w-0 text-xs">
       <span role="status">Выбрано: {draft.length}</span>
       {saveFailed && <p role="alert">Не удалось сохранить очередь.</p>}
      </div>
      <div className="flex shrink-0 gap-2">
       <Dialog.Close asChild>
        <Button type="button" variant="ghost">
         Отмена
        </Button>
       </Dialog.Close>
       <Button
        type="button"
        disabled={!items || error}
        onClick={() => {
         if (openedRevision !== undefined && onSave(draft, openedRevision)) setOpenedRevision(undefined);
         else setSaveFailed(true);
        }}
       >
        Готово
       </Button>
      </div>
     </footer>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
