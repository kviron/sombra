import '../../src/app/styles/index.css';
import {createRoot} from 'react-dom/client';
import {WallpaperCatalogPicker} from '../../src/entities/wallpaper/ui/wallpaper-catalog-picker';

createRoot(document.getElementById('root')!).render(<WallpaperCatalogPicker scope="app" group={false} disabled={false} />);
