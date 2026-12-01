/* global document, Event, KeyboardEvent, ClipboardEvent, DataTransfer, File, navigator, fetch, setTimeout */
import {createElement as h, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TooltipProvider} from '@/shared/ui/tooltip';
import {AvatarEdit} from '@/shared/ui/avatar-edit';
import {AttachmentCacheSettings} from '@/features/account-storage';
import {EmotionEditor} from '@/entities/sticker/ui/sticker-pack-dialogs';
import {BotStickerSettings} from '@/features/bots/ui/bot-sticker-settings';
import '@/app/styles/index.css';
import '@/app/styles/settings.css';

const root = createRoot(document.body.appendChild(document.createElement('main')));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, message) => {
 if (!value) throw Error(message);
};
async function until(check, message) {
 for (let i = 0; i < 60; i++) {
  if (check()) return;
  await wait(30);
 }
 throw Error(message);
}
const buttons = () => [...document.querySelectorAll('button')];
const button = text => buttons().find(b => b.textContent.trim() === text);
function render(content) {
 root.render(
  h(
   TooltipProvider,
   null,
   h(
    'section',
    {className: 'account-modal', style: {width: 800, height: 820, gridTemplateColumns: 'minmax(0,1fr)'}},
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
const calls = [];
let cache = {
 enabled: true,
 limitMiB: 1024,
 bytes: 1024,
 files: 4,
 directory: {path: 'C:\\Sombra\\attachment-cache', custom: false}
};
let choose = 0;
globalThis.__fixtureCache = {
 info: async () => cache,
 chooseDirectory: async () => {
  if (++choose === 1) return null;
  cache = {...cache, directory: {path: 'D:\\Cache\\Sombra Cache', custom: true}};
  return cache;
 },
 resetDirectory: async () => {
  cache = {...cache, directory: {path: 'C:\\Sombra\\attachment-cache', custom: false}};
  return cache;
 }
};
let stickers = [
 {id: 'one', owner: 'bot', name: 'Привет', pack: 'Набор бота', packId: 'private', keywords: ['привет'], group: ''}
];
globalThis.__fixtureApi = {
 bot: {
  stickers: async payload => {
   calls.push(['list', payload]);
   return {stickers: [...stickers]};
  },
  updateStickers: async payload => {
   calls.push(['edit', payload]);
   if (payload.action === 'save_sticker_item')
    stickers = stickers.map(item => ({...item, name: payload.name, keywords: payload.keywords}));
   return {ok: true};
  }
 },
 sticker: {image: async () => ({image: ''}), thumbnail: async () => ({image: ''})}
};
let avatarChanges = [];
function AvatarFixture() {
 const [value, setValue] = useState('');
 return h(AvatarEdit, {
  value,
  name: 'Test',
  label: 'Изменить аватар теста',
  onChange: (next, result) => {
   avatarChanges.push({next, result});
   setValue(next);
  }
 });
}
async function openAvatarMenu() {
 document
  .querySelector('[aria-label="Изменить аватар теста"]')
  .dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true}));
 await until(() => document.querySelector('[role=menuitem]'), 'Avatar menu opens');
}
async function run() {
 let refreshed = 0;
 render(
  h(AttachmentCacheSettings, {
   ready: true,
   onChanged: async () => {
    refreshed++;
   }
  })
 );
 await until(() => document.querySelector('[aria-label="Выбрать папку кэша"]'), 'Cache directory row');
 const pathRect = document.getElementById('attachment-cache-directory').getBoundingClientRect();
 const folderRect = document.querySelector('[aria-label="Выбрать папку кэша"] svg').getBoundingClientRect();
 assert(
  Math.abs(pathRect.top + pathRect.height / 2 - folderRect.top - folderRect.height / 2) < 0.6,
  'Folder icon is vertically centered in input'
 );
 document.querySelector('[aria-label="Выбрать папку кэша"]').click();
 await wait(60);
 assert(
  refreshed === 0 && !document.querySelector('[aria-label="Вернуть стандартную папку кэша"]'),
  'Cancel preserves directory'
 );
 document.querySelector('[aria-label="Выбрать папку кэша"]').click();
 await until(() => document.querySelector('[aria-label="Вернуть стандартную папку кэша"]'), 'Custom directory');
 assert(
  document.getElementById('attachment-cache-directory').value === 'D:\\Cache\\Sombra Cache',
  'Chosen path is shown inside the input'
 );
 const directoryRow = document.getElementById('attachment-cache-directory').closest('[data-slot="settings-field"]');
 assert(
  !directoryRow.querySelector('[data-slot="settings-field-label"]').textContent.includes('D:'),
  'Path is not below label'
 );
 document.querySelector('[aria-label="Вернуть стандартную папку кэша"]').click();
 await until(() => !document.querySelector('[aria-label="Вернуть стандартную папку кэша"]'), 'Reset directory');
 assert(cache.files === 4 && refreshed === 2, 'Files retained and state refreshed');

 render(h(BotStickerSettings, {bot: 'bot', supported: true}));
 await until(() => buttons().some(b => b.textContent.includes('Набор бота')), 'Bot private library');
 assert(!document.querySelector('[aria-label="Коллекция стикеров"]'), 'Bot does not show unrelated public catalog');
 buttons()
  .find(b => b.textContent.includes('Набор бота'))
  .click();
 await until(() => document.querySelector('[aria-label="Редактировать «Привет»"]'), 'Bot pack details');
 document.querySelector('[aria-label="Редактировать «Привет»"]').click();
 await until(() => document.querySelector('[aria-label="Добавить эмодзи в ключевые слова"]'), 'Emoji keyword control');
 document.querySelector('[aria-label="Добавить эмодзи в ключевые слова"]').click();
 await until(() => button('👋'), 'Shared emoji picker');
 button('👋').click();
 await until(() => document.querySelector('[aria-label="Убрать ключевое слово «👋»"]'), 'Emoji keyword added');
 assert(!document.body.textContent.includes('Sombra предложит этот стикер'), 'Unnecessary help removed');
 button('Сохранить').click();
 await until(() => calls.some(c => c[0] === 'edit'), 'Sticker saved');
 const edited = calls.find(c => c[0] === 'edit')[1];
 assert(
  edited.bot === 'bot' && edited.action === 'save_sticker_item' && edited.keywords.includes('👋'),
  'Bot-scoped emoji save'
 );

 render(h(AvatarFixture));
 await wait(70);
 await openAvatarMenu();
 [...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Эмодзи как аватар')).click();
 await until(() => button('Применить'), 'Emoji avatar editor');
 assert(avatarChanges.length === 0, 'Emoji avatar is a draft before Apply');
 document.querySelector('[aria-label="Фон 2"]').click();
 button('👋').click();
 button('Применить').click();
 await until(() => avatarChanges.length === 1, 'Emoji avatar saved');
 assert(
  avatarChanges[0].next.startsWith('data:image/png') && avatarChanges[0].result.width === 256,
  'Emoji/background becomes reusable avatar'
 );
 await openAvatarMenu();
 [...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Удалить')).click();
 await until(() => avatarChanges.length === 2, 'Avatar removal');
 assert(avatarChanges[1].next === '', 'Removal callback');
 const canvas = document.createElement('canvas');
 canvas.width = canvas.height = 256;
 canvas.getContext('2d').fillRect(0, 0, 256, 256);
 const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
 Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {read: async () => [{types: ['image/png'], getType: async () => blob}]}
 });
 await openAvatarMenu();
 [...document.querySelectorAll('[role=menuitem]')].find(e => e.textContent.includes('Из буфера')).click();
 await until(() => button('Применить') && !button('Применить').disabled, 'Clipboard opens crop');
 button('Применить').click();
 await until(() => avatarChanges.length === 3, 'Clipboard cropped avatar saved');
 assert(avatarChanges[2].result.width === 256, 'Shared crop result');
 const imageFile = new File([blob], 'avatar.png', {type: 'image/png'});
 const transfer = new DataTransfer();
 transfer.items.add(imageFile);
 const fileInput = document.querySelector('input[type="file"]');
 Object.defineProperty(fileInput, 'files', {configurable: true, value: transfer.files});
 fileInput.dispatchEvent(new Event('change', {bubbles: true}));
 await until(() => button('Применить') && !button('Применить').disabled, 'Disk image opens crop');
 button('Применить').click();
 await until(() => avatarChanges.length === 4, 'Disk image cropped and saved');
 document
  .querySelector('[aria-label="Изменить аватар теста"]')
  .dispatchEvent(new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true}));
 await until(() => button('Применить') && !button('Применить').disabled, 'Ctrl+V opens crop');
 button('Применить').click();
 await until(() => avatarChanges.length === 5, 'Pasted image cropped and saved');
 render(
  h(EmotionEditor, {
   item: stickers[0],
   packTitle: 'Набор бота',
   busy: false,
   error: '',
   onSave: async () => true,
   onClose() {},
   restoreFocus() {}
  })
 );
 await wait(100);
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'cache folder cancel/change/reset',
    'bot private sticker library',
    'emoji keyword saved to bot',
    'shared avatar menu',
    'emoji background',
    'avatar removal',
    'clipboard crop'
   ]
  })
 });
}
run().catch(error => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: String(error)})}));
