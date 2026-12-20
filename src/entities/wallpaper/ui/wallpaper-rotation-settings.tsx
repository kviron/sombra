import {useEffect, useId, useState} from 'react';
import {ListRestart} from 'lucide-react';
import {tauri} from '@/shared/api';
import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {SettingsField} from '@/shared/ui/settings-field';
import {Switch} from '@/shared/ui/switch';
import {sortInstalledByAdded} from '../model/catalog';
import {eligibleRotation, rotationIntervals, type RotationConfig} from '../model/rotation-policy';
import {setRotationConfig, setRotationStatus, useRotationConfig, useRotationStatus} from '../model/rotation-store';
import {WallpaperRotationPicker} from './wallpaper-rotation-picker';
import {appScope} from '../model/selection';
import {currentWallpaperIntent} from '../model/wallpaper';
import {
 getLocalCatalogRevision,
 localCatalogIsChanging,
 useLocalCatalogRevision
} from '../model/workshop-catalog-cache';

export function WallpaperRotationSettings({profile, embedded = false}: {profile?: string; embedded?: boolean}) {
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
  void tauri.commands.wallpapers
   .readCatalog()
   .then(snapshot => {
    if (active && revision === getLocalCatalogRevision())
     setScan({profile, revision, items: sortInstalledByAdded(snapshot?.items.filter(item => item.rotationKey) ?? [])});
   })
   .catch(() => {
    if (active && revision === getLocalCatalogRevision()) setScan({profile, revision, items: [], error: true});
   });
  return () => {
   active = false;
  };
 }, [available, profile, refresh, revision]);
 if (!available) return null;
 const current =
  scan?.profile === profile && scan?.revision === revision && !localCatalogIsChanging() ? scan : undefined;
 const items = current?.items ?? [];
 const matched = eligibleRotation(config.entries, items);
 function save(next: RotationConfig) {
  if (!profile) return false;
  try {
   setRotationConfig(profile, next, {intent: currentWallpaperIntent(appScope)});
   setRotationStatus(profile, undefined);
   setStorageError(false);
   return true;
  } catch {
   setStorageError(true);
   return false;
  }
 }
 return (
  <section
   aria-labelledby={titleId}
   className={
    embedded ? 'grid min-w-0 gap-3 pt-2' : 'glass-panel border-glass-line grid min-w-0 gap-3 rounded-xl border p-3'
   }
  >
   <div className="flex items-center justify-between gap-2">
    <h3 id={titleId} className="flex min-w-0 items-center gap-2 text-sm font-semibold">
     <ListRestart className="size-4 shrink-0" aria-hidden="true" />
     Очередь обоев
    </h3>
   </div>
   <SettingsField
    label="Менять обои автоматически"
    htmlFor={switchId}
    control={
     <Switch
      id={switchId}
      checked={config.enabled}
      disabled={!config.enabled && matched.length < 2}
      onCheckedChange={enabled => save({...config, enabled})}
     />
    }
   />
   <div
    className="flex flex-wrap items-center justify-between gap-2 text-xs"
    role="group"
    aria-label="Интервал смены обоев"
   >
    <span>Интервал</span>
    <div className="flex flex-wrap gap-1">
     {rotationIntervals.map(interval => (
      <Button
       key={interval}
       type="button"
       size="xs"
       variant={interval === config.interval ? 'secondary' : 'outline'}
       aria-pressed={interval === config.interval}
       onClick={() => save({...config, interval})}
      >
       {interval} мин
      </Button>
     ))}
    </div>
   </div>
   <div
    className="flex flex-wrap items-center justify-between gap-2 text-xs"
    role="group"
    aria-label="Порядок смены обоев"
   >
    <span>Порядок</span>
    <div className="flex flex-wrap gap-1">
     <Button
      type="button"
      size="xs"
      variant={config.mode === 'cycle' ? 'secondary' : 'outline'}
      aria-pressed={config.mode === 'cycle'}
      onClick={() => save({...config, mode: 'cycle'})}
     >
      По порядку
     </Button>
     <Button
      type="button"
      size="xs"
      variant={config.mode === 'shuffle' ? 'secondary' : 'outline'}
      aria-pressed={config.mode === 'shuffle'}
      onClick={() => save({...config, mode: 'shuffle'})}
     >
      Случайно
     </Button>
    </div>
   </div>
   <div className="flex flex-wrap items-center justify-between gap-2">
    <span className="text-muted-foreground text-xs">В очереди: {config.entries.length}</span>
    <WallpaperRotationPicker
     key={profile}
     revision={revision}
     entries={config.entries}
     items={current && !current.error ? items : undefined}
     error={current?.error}
     onSave={(entries, openedRevision) => {
      if (localCatalogIsChanging() || openedRevision !== getLocalCatalogRevision()) return false;
      return save({...config, entries});
     }}
    />
    {current?.error && (
     <Button type="button" variant="ghost" size="xs" onClick={() => setRefresh(n => n + 1)}>
      Обновить
     </Button>
    )}
   </div>
   {storageError && (
    <p role="status" className="text-muted-foreground text-xs">
     Не удалось сохранить очередь.
    </p>
   )}
   {!storageError && current && matched.length < 2 && (
    <p className="text-muted-foreground text-xs">Выберите хотя бы два фона.</p>
   )}
   {!storageError && config.enabled && matched.length >= 2 && status === 'failed' && (
    <p role="status" className="text-muted-foreground text-xs">
     Этот фон не открылся. Текущий фон оставлен.
    </p>
   )}
   {!storageError && config.enabled && matched.length >= 2 && status === 'unavailable' && (
    <p role="status" className="text-muted-foreground text-xs">
     Не все фоны очереди доступны.
    </p>
   )}
  </section>
 );
}
