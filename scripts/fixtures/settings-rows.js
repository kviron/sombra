/* global document, fetch, setTimeout */
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {TooltipProvider} from '@/shared/ui/tooltip';
import {VoiceSettings} from '@/features/voice-room/ui/voice';
import {NotificationSettings} from '@/features/account-notifications';
import {McpSettings} from '@/features/account-diagnostics/ui/mcp-settings';
import {VoiceDiagnosticSettings} from '@/features/account-diagnostics/ui/voice-diagnostic-settings';
import {DiagnosticsSettings} from '@/features/account-diagnostics/ui/diagnostics-settings';
import {StickerLibrary} from '@/entities/sticker';
import '@/app/styles/index.css';
import '@/app/styles/settings.css';

const calls = [];
const voice = {
 preferences: {mic: '', speaker: '', camera: '', volume: 100, noise: 'standard', echo: true, relay: false},
 speakerOutput: '',
 room: '',
 busy: false,
 micVolume: 100,
 savePreferences: (...args) => calls.push(args),
 setMicVolume: value => calls.push(['micVolume', value])
};
const mcp = {
 supported: true,
 ready: true,
 connection: null,
 busy: false,
 error: '',
 canAllowCamera: false,
 cameraAllowed: false,
 setEnabled: async value => calls.push(['mcp', value]),
 setCameraAllowed() {}
};
const root = createRoot(document.body.appendChild(document.createElement('main')));
function render(content) {
 root.render(
  h(
   TooltipProvider,
   null,
   h(
    'section',
    {className: 'account-modal', style: {width: 800, height: 860, gridTemplateColumns: 'minmax(0,1fr)'}},
    h(
     'article',
     null,
     h('header', null, h('h1', null, 'Настройки')),
     h('div', {id: 'account-panel'}, h('div', {className: 'account-panel-content'}, content))
    )
   )
  )
 );
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (condition, message) => {
 if (!condition) throw Error(message);
};
function rowFor(id) {
 return document.getElementById(id)?.closest('[data-slot="settings-field"]');
}
function assertRight(id) {
 const field = rowFor(id),
  control = document.getElementById(id);
 assert(field && control, `${id}: shared wrapper`);
 const label = field.querySelector('[data-slot="settings-field-label"]').getBoundingClientRect();
 const rect = control.getBoundingClientRect();
 const edge = field.getBoundingClientRect();
 assert(rect.left > label.right && Math.abs(rect.right - edge.right) < 1, `${id}: aligned to right edge`);
 assert(Math.abs(rect.top + rect.height / 2 - label.top - label.height / 2) < 2, `${id}: row alignment`);
}
async function run() {
 render(h(VoiceSettings, {voice}));
 await wait(300);
 for (const id of ['voice-mic', 'voice-speaker', 'voice-camera', 'voice-echo', 'voice-noise', 'voice-relay'])
  assertRight(id);
 assert(
  document.querySelectorAll('.voice-settings [data-slot="settings-field"]').length === 9,
  'All voice fields, including microphone test'
 );
 assert(!document.querySelector('.voice-settings [data-slot="settings-field-footer"]'), 'No empty device footer');
 document.getElementById('voice-echo').click();
 await wait(30);
 assert(
  calls.some(([key, value]) => key === 'echo' && value === false),
  'Echo handler retained'
 );
 const card = document.querySelector('.account-modal');
 card.style.width = '380px';
 await wait(80);
 const field = rowFor('voice-mic');
 assert(
  document.getElementById('voice-mic').getBoundingClientRect().top >
   field.querySelector('label').getBoundingClientRect().bottom,
  'Narrow settings stack'
 );
 assert(card.scrollWidth <= card.clientWidth, 'No narrow horizontal overflow');
 card.style.width = '800px';

 render(h(NotificationSettings, {ready: false, onSaved() {}}));
 await wait(100);
 for (const id of ['notify-direct', 'notify-groups']) assertRight(id);
 assert(!document.querySelector('h2')?.textContent.includes('Новые сообщения'), 'Redundant heading removed');
 render(h(McpSettings, {model: mcp}));
 await wait(80);
 assertRight('mcp-testing');
 document.getElementById('mcp-testing').click();
 await wait(30);
 assert(
  calls.some(([key, value]) => key === 'mcp' && value === true),
  'MCP handler retained'
 );
 render(h(VoiceDiagnosticSettings, {model: {phase: null}, inCall: false}));
 await wait(80);
 assert(document.querySelector('input').closest('[data-slot="settings-field"]'), 'Diagnostic code wrapper');
 render(
  h(StickerLibrary, {
   stickers: [],
   user: 'fixture',
   catalog: false,
   editingSupported: true,
   settingsLayout: true,
   refresh: async () => {}
  })
 );
 await wait(150);
 assert(document.querySelector('[data-slot="tabs-list"]'), 'Sticker library uses common Tabs');
 assert(document.querySelectorAll('[data-slot="tabs-trigger"]').length === 2, 'Both sticker tabs');
 const tabs = [...document.querySelectorAll('[data-slot="tabs-trigger"]')];
 tabs[1].focus();
 tabs[1].click();
 await wait(100);
 assert(tabs[1].getAttribute('data-state') === 'active', 'Tab selection retained');
 tabs[0].focus();
 tabs[0].click();
 await wait(100);
 assert(tabs[0].getAttribute('data-state') === 'active', 'Return to personal stickers');
 render(h(DiagnosticsSettings, {mcp: {...mcp, supported: false}, inCall: false}));
 await wait(100);
 const narrowCard = document.querySelector('.account-modal');
 narrowCard.style.width = '296px';
 await wait(80);
 const list = document.querySelector('[aria-label="Разделы диагностики"]');
 assert(list.scrollWidth <= list.clientWidth + 1, 'Diagnostic tabs wrap on narrow screens');
 narrowCard.style.width = '800px';
 render(h(VoiceSettings, {voice}));
 await wait(80);
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'all voice fields',
    'right edge alignment',
    'responsive rows',
    'no empty footers',
    'notifications',
    'MCP handlers',
    'diagnostic fields',
    'shared sticker tabs'
   ]
  })
 });
}
run().catch(error => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: String(error)})}));
