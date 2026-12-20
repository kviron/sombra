import '../../src/app/styles/index.css';
import {createRoot} from 'react-dom/client';
import {AppBackground} from '../../src/app/providers/ThemeProvider/ui/AppBackground';
import {ThemeProvider} from '../../src/app/providers/ThemeProvider/ui/ThemeProvider';
import {LegacyBackgroundContext} from '../../src/app/providers/ThemeProvider/lib/legacy-background-context';
import {WallpaperCatalogPicker} from '../../src/entities/wallpaper/ui/wallpaper-catalog-picker';
import {beginWallpaperSelection, stageWallpaperApply} from '../../src/entities/wallpaper/model/wallpaper';
import {sceneMime} from '../../src/entities/wallpaper/model/scene-format';

Object.assign(window, {fixtureBeginNewWallpaper: () => {
 beginWallpaperSelection('app');
 const candidate = stageWallpaperApply('app', {
  mode: 'custom', asset: {id: 'c'.repeat(32), mime: sceneMime, source: 'desktop'}
 }, new AbortController().signal);
 void candidate.ready.catch(() => Object.assign(window, {fixtureNewStageFailed: true}));
}});

createRoot(document.getElementById('root')!).render(
 <ThemeProvider>
  <LegacyBackgroundContext.Provider value={{backgroundBusy: false, removeBackground: async () => {}}}>
   <AppBackground />
   <WallpaperCatalogPicker scope="app" group={false} disabled={false} />
  </LegacyBackgroundContext.Provider>
 </ThemeProvider>
);
