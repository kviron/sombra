import {useEffect, useState, type MouseEvent} from 'react';
import {Search} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem, SteamWorkshopItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {workshopBrowse, workshopItem} from '../model/catalog';
import {workshopService} from '../model/workshop-service';
import {WorkshopPreview} from './workshop-preview';

export function WorkshopOnline({
 installed,
 onApply,
 busyApplying,
 onRefresh
}: {
 installed?: CatalogItem[];
 onApply: (item: CatalogItem) => void;
 busyApplying: boolean;
 onRefresh?: () => void;
}) {
 const [availability, setAvailability] = useState<'checking' | 'ready' | 'off' | 'error'>('checking');
 const [query, setQuery] = useState('');
 const [searched, setSearched] = useState(false);
 const [items, setItems] = useState<SteamWorkshopItem[]>([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 useEffect(() => {
  let active = true;
  void workshopService
   .status()
   .then(result => {
    if (active) setAvailability(result.configured ? 'ready' : 'off');
   })
   .catch(() => {
    if (active) setAvailability('error');
   });
  return () => {
   active = false;
  };
 }, []);
 async function search() {
  if (availability !== 'ready' || busy) return;
  setBusy(true);
  setError('');
  setSearched(false);
  try {
   const result = await workshopService.search(query);
   if (!result.configured) {
    setAvailability('off');
    setItems([]);
    return;
   }
   setItems(result.items);
   setSearched(true);
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : String(reason));
  } finally {
   setBusy(false);
  }
 }
 function external(event: MouseEvent<HTMLAnchorElement>) {
  if (!tauri.isTauri()) return;
  event.preventDefault();
  void tauri.openExternal(event.currentTarget.href).catch(() => setError('Не удалось открыть Steam.'));
 }
 function openItem(event: MouseEvent<HTMLAnchorElement>, id: string) {
  if (!tauri.isTauri()) return;
  event.preventDefault();
  setError('');
  void tauri.commands.wallpapers.openSteamWorkshopItem(id).catch(() => setError('Не удалось открыть карточку Steam.'));
 }
 return (
  <div className="grid gap-2">
   <p className="text-muted-foreground text-xs">
    Установленные проекты можно применить здесь. Для новых обоев подпишись в Steam, дождись загрузки и обнови папку.
   </p>
   <form
    className="flex flex-wrap items-center gap-2"
    onSubmit={event => {
     event.preventDefault();
     void search();
    }}
   >
    <Input
     type="search"
     aria-label="Поиск в Steam Workshop"
     placeholder="Например, северное сияние"
     value={query}
     maxLength={100}
     onChange={event => setQuery(event.currentTarget.value)}
     className="min-w-32 flex-1"
    />
    <Button type="submit" size="sm" disabled={busy || availability !== 'ready'}>
     <Search />
     Найти
    </Button>
    <Button type="button" size="sm" variant="outline" asChild>
     <a href={workshopBrowse(query)} target="_blank" rel="noopener noreferrer" onClick={external}>
      Открыть Steam
     </a>
    </Button>
    {onRefresh && (
     <Button type="button" size="sm" variant="ghost" disabled={busyApplying} onClick={onRefresh}>
      Проверить загрузки
     </Button>
    )}
   </form>
   {availability === 'checking' && (
    <p role="status" className="text-muted-foreground text-xs">
     Проверяю доступность поиска…
    </p>
   )}
   {availability === 'off' && (
    <p className="text-muted-foreground text-xs">Онлайн-поиск в приложении выключен на сервере. Можно открыть Steam.</p>
   )}
   {availability === 'error' && (
    <p className="text-muted-foreground text-xs">Онлайн-поиск сейчас недоступен. Можно открыть Steam.</p>
   )}
   {busy && (
    <p role="status" className="text-muted-foreground text-xs">
     Ищу обои…
    </p>
   )}
   {error && (
    <p role="alert" className="text-destructive text-xs">
     {error}
    </p>
   )}
   {searched && items.length === 0 && <p className="text-muted-foreground text-xs">Ничего не найдено.</p>}
   {items.length > 0 && (
    <ul className="grid grid-cols-1 gap-2 min-[540px]:grid-cols-2">
     {items.map(item => {
      const match = installed?.find(project => project.id === item.id && project.importKind);
      return (
       <li key={item.id} className="border-glass-line bg-glass-content min-w-0 rounded-lg border p-2">
        <WorkshopPreview src={item.previewUrl} title={item.title} />
        <p className="mt-2 truncate text-sm font-medium" title={item.title}>
         {item.title}
        </p>
        {item.tags.length > 0 && (
         <p className="text-muted-foreground truncate text-xs">{item.tags.slice(0, 3).join(' · ')}</p>
        )}
        {match ? (
         <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-1"
          disabled={busyApplying}
          onClick={() => onApply(match)}
         >
          {match.importKind === 'preview' ? 'Поставить превью' : 'Установить фон'}
         </Button>
        ) : (
         <Button type="button" size="sm" variant="ghost" className="mt-1" asChild>
          <a
           href={workshopItem(item.id)}
           target="_blank"
           rel="noopener noreferrer"
           onClick={event => openItem(event, item.id)}
          >
           Подписаться в Steam
          </a>
         </Button>
        )}
       </li>
      );
     })}
    </ul>
   )}
  </div>
 );
}
