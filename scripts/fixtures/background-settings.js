/* global document, localStorage, File, fetch, setTimeout, window */
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ThemeProvider} from '@/app/providers/ThemeProvider/ui/ThemeProvider';
import {BackgroundSettings} from '@/app/providers/ThemeProvider/ui/BackgroundSettings';
import {AppBackground} from '@/app/providers/ThemeProvider/ui/AppBackground';
import {useTheme} from '@/app/providers/ThemeProvider/lib/useTheme';
import {TooltipProvider} from '@/shared/ui/tooltip';
import '@/app/styles/index.css';
import '@/app/styles/settings.css';

const root = createRoot(document.body.appendChild(document.createElement('main')));
let state;
function Probe() {
 state = useTheme();
 return null;
}
function render(key) {
 const panel = h(
  'div',
  {id: 'account-panel'},
  h('div', {className: 'account-panel-content relative'}, h(BackgroundSettings), h(AppBackground))
 );
 const article = h('article', null, h('header', null, h('h1', null, 'Внешний вид')), panel);
 const modal = h(
  'section',
  {className: 'account-modal', style: {width: 800, height: 'auto', gridTemplateColumns: 'minmax(0,1fr)'}},
  article
 );
 root.render(h(ThemeProvider, {key}, h(TooltipProvider, null, h(Probe), modal)));
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition, message) => {
 if (!condition) throw Error(message);
};
const shown = () => document.querySelector('[data-app-background]')?.getAttribute('data-app-background');
async function settled() {
 for (let i = 0; i < 60; i++) {
  await wait(30);
  if (state && !state.backgroundBusy) return;
 }
 throw Error('Background storage did not settle');
}
async function run() {
 localStorage.setItem('sombra-background', 'light-beams');
 localStorage.setItem('mines-theme', 'dark');
 render('first');
 await settled();
 assert(
  document.querySelectorAll('button').length >= 2 && document.querySelector('section[aria-labelledby]'),
  'Unified wallpaper card'
 );
 assert(!document.querySelector('[aria-label="Удалить свой фон"]'), 'No legacy action when there is no legacy image');
 assert(state.background === 'light-beams' && shown() === 'light-beams', 'Selected preset');
 const canvas = document.createElement('canvas');
 canvas.width = canvas.height = 256;
 canvas.getContext('2d').fillRect(0, 0, 256, 256);
 const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
 await state.uploadBackground(new File([image], 'background.png', {type: 'image/png'}));
 await settled();
 assert(shown() === 'custom' && state.background === 'light-beams', 'Image overrides without losing preset');
 state.setBackground('mesh');
 await wait(60);
 assert(shown() === 'custom' && state.background === 'mesh', 'Changing preset keeps image visible');
 state.setBackground('light-beams');
 await wait(60);
 render('restored');
 await settled();
 assert(shown() === 'custom' && state.background === 'light-beams', 'Image and preset survive remount');
 const confirm = window.confirm;
 window.confirm = () => true;
 document.querySelector('[aria-label="Удалить свой фон"]').click();
 window.confirm = confirm;
 await settled();
 assert(shown() === 'light-beams' && !state.backgroundImage, 'Removal restores chosen preset');
 localStorage.setItem('sombra-background', 'custom');
 render('legacy');
 await settled();
 assert(state.background === 'mesh' && shown() === 'mesh', 'Legacy custom preference remains valid');
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'unified wallpaper card',
    'image override',
    'preset preserved',
    'persistent image',
    'remove restores preset',
    'legacy preference'
   ]
  })
 });
}
run().catch(error => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: String(error)})}));
