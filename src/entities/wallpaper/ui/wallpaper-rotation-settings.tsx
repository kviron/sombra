import {useEffect, useId, useState} from 'react';
import {ArrowDown, ArrowUp, ListRestart, RefreshCw} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Checkbox} from '@/shared/ui/checkbox';
import {SettingsField} from '@/shared/ui/settings-field';
import {Switch} from '@/shared/ui/switch';
import {sortInstalledByAdded, workshopKind, workshopKinds} from '../model/catalog';
import {eligibleRotation, rotationIntervals, type RotationConfig, type RotationEntry} from '../model/rotation-policy';
import {setRotationConfig, setRotationStatus, useRotationConfig, useRotationStatus} from '../model/rotation-store';
import {getLocalCatalogRevision, localCatalogIsChanging, useLocalCatalogRevision} from '../model/workshop-catalog-cache';

export function WallpaperRotationSettings({profile}: {profile?: string}) {
 const titleId = useId();
 const switchId = useId();
 const {config} = useRotationConfig(profile);
 const status = useRotationStatus(profile);
 const revision = useLocalCatalogRevision();
 const [scan, setScan] = useState<{profile?: string; revision: number; items: CatalogItem[]; error?: boolean}>();
 const [refresh, setRefresh] = useState(0);
 const [storageError, setStorageError] = useState(false);
 const available = !!profile && tauri.isTauri();
 useEffect(() => {
  if (!available || localCatalogIsChanging()) return;
  let active = true;
  void tauri.commands.wallpapers.readCatalog().then(snapshot => {
   if (active && revision === getLocalCatalogRevision())
    setScan({profile, revision, items: sortInstalledByAdded(snapshot?.items.filter(item => item.rotationKey) ?? [])});
  }).catch(() => {
   if (active && revision === getLocalCatalogRevision()) setScan({profile, revision, items: [], error: true});
  });
  return () => { active = false; };
 }, [available, profile, refresh, revision]);
 if (!available) return null;
 const current = scan?.profile === profile && scan?.revision === revision && !localCatalogIsChanging() ? scan : undefined;
 const items = current?.items ?? [];
 const matched = eligibleRotation(config.entries, items);
 const selected = new Set(matched.map(item => item.id));
 function save(next: RotationConfig) {
  if (!profile) return;
  try {
   setRotationConfig(profile, next);
   setRotationStatus(profile, undefined);
   setStorageError(false);
  } catch {
   setStorageError(true);
  }
 }
 function toggle(entry: RotationEntry, checked: boolean) {
  const others = config.entries.filter(item => item.id !== entry.id);
  save({...config, entries: checked ? [...others, entry] : others});
 }
 function move(index: number, direction: -1 | 1) {
  const entries = [...config.entries];
  const target = index + direction;
  if (target < 0 || target >= entries.length) return;
  [entries[target], entries[index]] = [entries[index], entries[target]];
  save({...config, entries});
 }
 return (
  <section aria-labelledby={titleId} className="glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3">
   <div className="flex items-center justify-between gap-2">
    <h3 id={titleId} className="flex min-w-0 items-center gap-2 text-sm font-semibold">
     <ListRestart className="size-4 shrink-0" aria-hidden="true" />
     Очередь обоев
    </h3>
    <Button type="button" variant="ghost" size="icon-sm" aria-label="Обновить список обоев для очереди"
     title="Обновить установленные" onClick={() => setRefresh(n => n + 1)}>
     <RefreshCw aria-hidden="true" />
    </Button>
   </div>
   <SettingsField label="Менять обои автоматически" htmlFor={switchId}
    control={<Switch id={switchId} checked={config.enabled} disabled={!config.enabled && matched.length < 2}
      onCheckedChange={enabled => save({...config, enabled})} />} />
   <div className="flex flex-wrap items-center justify-between gap-2 text-xs" role="group" aria-label="Интервал смены обоев">
    <span>Интервал</span>
    <div className="flex flex-wrap gap-1">
     {rotationIntervals.map(interval => (
      <Button key={interval} type="button" size="xs" variant={interval === config.interval ? 'secondary' : 'outline'}
       aria-pressed={interval === config.interval} onClick={() => save({...config, interval})}>{interval} мин</Button>
     ))}
    </div>
   </div>
   <div className="flex flex-wrap items-center justify-between gap-2 text-xs" role="group" aria-label="Порядок смены обоев">
    <span>Порядок</span>
    <div className="flex flex-wrap gap-1">
     <Button type="button" size="xs" variant={config.mode === 'cycle' ? 'secondary' : 'outline'}
      aria-pressed={config.mode === 'cycle'} onClick={() => save({...config, mode: 'cycle'})}>По порядку</Button>
     <Button type="button" size="xs" variant={config.mode === 'shuffle' ? 'secondary' : 'outline'}
      aria-pressed={config.mode === 'shuffle'} onClick={() => save({...config, mode: 'shuffle'})}>Случайно</Button>
    </div>
   </div>
   <div className="grid min-w-0 gap-1">
    <span className="text-muted-foreground text-xs">В очередь доступны установленные изображения, видео и сцены. Web-проекты применяются вручную.</span>
    <span className="text-muted-foreground text-xs">Установленные · выбрано {matched.length}</span>
    {!current && <span className="text-muted-foreground text-xs" role="status">Обновляю список…</span>}
    {current?.error && <span className="text-muted-foreground text-xs" role="status">Не удалось проверить установленные обои.</span>}
    {current && !current.error && !items.length && <span className="text-muted-foreground text-xs">Нет подходящих установленных обоев.</span>}
    <ul className="min-w-0 divide-y overflow-y-auto [max-height:min(20rem,45vh)]">
     {config.entries.map((entry, index) => {
      const match = matched.find(item => item.id === entry.id);
      const name = match?.title ?? 'Фон №' + entry.id;
      return (
       <li key={'selected:' + entry.id} className="flex min-w-0 items-center gap-2 py-1 ps-3">
        <Checkbox checked aria-label={name} onCheckedChange={() => toggle(entry, false)} />
        <span className="min-w-0 flex-1 truncate text-sm" title={name}>
         {index + 1}. {name}{!match && current && ' · недоступен'}
        </span>
        {config.mode === 'cycle' && <>
         <Button type="button" variant="ghost" size="icon-xs" aria-label={'Выше: ' + name} disabled={index === 0}
          onClick={() => move(index, -1)}><ArrowUp aria-hidden="true" /></Button>
         <Button type="button" variant="ghost" size="icon-xs" aria-label={'Ниже: ' + name} disabled={index === config.entries.length - 1}
          onClick={() => move(index, 1)}><ArrowDown aria-hidden="true" /></Button>
        </>}
       </li>
      );
     })}
     {items.filter(item => !selected.has(item.id)).map(item => (
      <li key={'available:' + item.id} className="flex min-w-0 items-center gap-2 py-2 ps-3">
       <Checkbox checked={false} aria-label={item.title}
        onCheckedChange={() => item.rotationKey && toggle({id: item.id, key: item.rotationKey}, true)} />
       <span className="min-w-0 flex-1 truncate text-sm" title={item.title}>{item.title}</span>
       <span className="shrink-0 text-muted-foreground text-xs">
        {workshopKinds.find(kind => kind.value === workshopKind(item.kind, item.tags, item.importKind))?.label}
       </span>
      </li>
     ))}
    </ul>
   </div>
   {storageError && <p role="status" className="text-muted-foreground text-xs">Не удалось сохранить очередь.</p>}
   {!storageError && current && matched.length < 2 && <p className="text-muted-foreground text-xs">Выберите хотя бы два фона.</p>}
   {!storageError && config.enabled && matched.length >= 2 && status === 'failed' &&
    <p role="status" className="text-muted-foreground text-xs">Этот фон не открылся. Текущий фон оставлен.</p>}
   {!storageError && config.enabled && matched.length >= 2 && status === 'unavailable' &&
    <p role="status" className="text-muted-foreground text-xs">Не все фоны очереди доступны.</p>}
  </section>
 );
}
