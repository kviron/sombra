import {createRoot} from 'react-dom/client';
import '@/app/styles/index.css';
import {applyTheme} from '@/app/providers/ThemeProvider';
import {GameOverlay} from '@/pages/chat';
import {TooltipProvider} from '@/shared/ui/tooltip';

applyTheme();
window.addEventListener('storage', () => applyTheme());
window.addEventListener('contextmenu', event => event.preventDefault());
createRoot(document.getElementById('game-overlay-root')!).render(
 <TooltipProvider>
  <GameOverlay />
 </TooltipProvider>
);
