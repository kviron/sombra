/* global window, document, setTimeout, KeyboardEvent, navigator, DataTransfer, File, Event, HTMLInputElement, getComputedStyle, fetch */

import {createElement as h, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ConversationInfoDialog} from '@/features/conversation-details';
import {BotActivityTrace} from '@/features/bots/ui/bot-activity-trace';
import {TooltipProvider} from '@/shared/ui/tooltip';
import '@/app/styles/index.css';
import '@/app/styles/chat-extras.css';
const users = Array.from({length: 14}, (_, i) => ({
 id: i ? 'u' + i : 'me',
 name: i ? 'Участник ' + i : 'Рома',
 bio: '',
 created_at: 0
}));
const group = {
 id: 'g',
 name: 'Вечерний рейд 🌑',
 description: 'Собираемся после работы',
 members: users.slice(0, 3).map(u => u.id),
 owner: 'me',
 revision: 0
};
window.testApi = {};
function App() {
 const [kind, setKind] = useState('owner');
 window.setKind = setKind;
 const state = {
  me: users[0],
  users,
  messages: [],
  dialogs: [group],
  groups: [],
  bots: [],
  dialogMetadataSupported: true,
  conversationMemberSearchSupported: true
 };
 const props = {
  state,
  title: group.name,
  channel: 'g',
  memberIds: kind === 'large' ? users.map(u => u.id) : group.members,
  dialog: kind === 'owner' ? group : kind === 'viewer' ? {...group, owner: 'u1'} : undefined,
  onSaved: async (owner, d) => {
   window.saved = d;
  },
  onClose() {},
  onProfile() {},
  onMaterials() {},
  onToggleNotifications() {
   window.toggled = true;
  }
 };
 return h(
  TooltipProvider,
  null,
  h(
   'div',
   {className: 'chat-shell', style: {height: '100vh'}},
   kind.startsWith('trace')
    ? h(
       'div',
       {style: {position: 'fixed', top: 100, left: 400, width: 420}, 'data-trace-root': true},
       h(BotActivityTrace, {
        mode: kind.slice(6),
        activities: ['tool'],
        events: [
         {id: 'r', kind: 'reasoning', text: 'Доступный текст размышления. '.repeat(200)},
         {
          id: 'a',
          kind: 'tool',
          name: 'sombra_gif_search',
          arguments: {query: 'победа'},
          result: {gif: 'Найдена подходящая GIF'},
          status: 'complete'
         }
        ]
       })
      )
    : h(ConversationInfoDialog, {key: kind, ...props})
  )
 );
}
createRoot(document.body.appendChild(document.createElement('main'))).render(h(App));
const wait = ms => new Promise(r => setTimeout(r, ms));
const find = text => [...document.querySelectorAll('button,[role=menuitem]')].find(x => x.textContent.trim() === text);
const assert = (ok, text) => {
 if (!ok) throw Error(text);
};
const click = async text => {
 const el = find(text);
 assert(el, 'missing ' + text);
 el.focus();
 el.click();
 await wait(150);
};
async function run() {
 await wait(300);
 assert(!document.querySelector('input[type="search"]'), 'Search on initial info');
 await click('3 участника');
 assert(document.querySelector('[aria-label="Назад к информации о чате"]'), 'Missing back');
 assert(!document.querySelector('input[type="search"]'), 'Small list search');
 document.querySelector('[aria-label="Назад к информации о чате"]').click();
 await wait(150);
 await click('Настройки');
 assert(document.querySelectorAll('[role="dialog"]').length === 2, 'Settings not nested');
 assert(document.querySelector('textarea').value === group.description, 'Description missing');
 const avatar = document.querySelector('[aria-label="Изменить аватар чата"]');
 avatar.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
 await wait(150);
 await click('Эмодзи как аватар');
 const image = document.querySelector('[aria-label="Изменить аватар чата"] img');
 assert(image?.src.startsWith('data:image/png'), 'Emoji avatar not PNG');
 const color = document.querySelector('input[type="color"]');
 assert(color, 'Custom color absent');
 const pic = document.createElement('canvas');
 pic.width = pic.height = 32;
 pic.getContext('2d').fillRect(0, 0, 32, 32);
 const blob = await new Promise(r => pic.toBlob(r));
 Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: {read: async () => [{types: ['image/png'], getType: async () => blob}]}
 });
 const data = new DataTransfer();
 data.items.add(new File([blob], 'test.png', {type: 'image/png'}));
 const input = document.querySelector('[aria-label="Фото чата"]');
 input.files = data.files;
 input.dispatchEvent(new Event('change', {bubbles: true}));
 await wait(200);
 assert(document.querySelectorAll('[role="dialog"]').length === 3, 'Crop not nested');
 const cancel = [...document.querySelectorAll('button')].filter(x => x.textContent.includes('Отмена')).pop();
 cancel.focus();
 cancel.click();
 await wait(150);
 avatar.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
 await wait(100);
 await click('Из буфера обмена');
 await wait(150);
 assert(document.querySelectorAll('[role="dialog"]').length === 3, 'Clipboard crop absent');
 [...document.querySelectorAll('button')]
  .filter(x => x.textContent.includes('Отмена'))
  .pop()
  .click();
 await wait(100);
 document.querySelector('[aria-label="Закрыть настройки чата"]').click();
 await wait(150);
 assert(document.activeElement?.textContent.includes('Настройки'), 'Settings focus not restored');
 await click('Пригласить');
 assert(document.querySelector('[aria-label="Поиск людей для приглашения"]'), 'Invite missing');
 document.querySelector('[aria-label="Закрыть приглашение"]').click();
 await wait(100);
 window.setKind('viewer');
 await wait(150);
 document.querySelector('[aria-label="Найти участника"]').click();
 await wait(150);
 const search = document.querySelector('input[type="search"]');
 assert(search && document.activeElement === search, 'Search not focused');
 const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
 setter.call(search, 'test@example.com');
 search.dispatchEvent(new Event('input', {bubbles: true}));
 await wait(80);
 assert(document.querySelector('[aria-label="Поиск участников…"]'), 'No search skeleton');
 window.setKind('large');
 await wait(150);
 await click('14 участников');
 assert(document.querySelector('input[type="search"]'), 'Large search missing');
 window.setKind('trace-none');
 await wait(150);
 assert(!document.querySelector('[data-trace-root]').textContent, 'Trace visible by default none');
 window.setKind('trace-brief');
 await wait(150);
 await click('Действия');
 assert(document.body.textContent.includes('sombra_gif_search'), 'Tool name absent');
 assert(!document.querySelector('pre'), 'Brief exposes arguments');
 window.setKind('trace-detailed');
 await wait(150);
 if (!document.querySelector('details')) await click('Действия');
 await wait(150);
 const details = document.querySelector('details');
 assert(details, 'No call details');
 details.open = true;
 await wait(100);
 const scroll = [...document.querySelectorAll('*')].find(
  el => getComputedStyle(el).maxHeight === '320px' && getComputedStyle(el).overflowY === 'auto'
 );
 assert(
  scroll && scroll.clientHeight <= 320 && scroll.scrollHeight > scroll.clientHeight,
  'Trace not internally scrollable'
 );
 assert(document.querySelector('pre')?.textContent.includes('победа'), 'Arguments absent');
 window.setKind('owner');
 await wait(150);
 await click('Настройки');
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'nested settings',
    'emoji avatar',
    'custom color',
    'photo crop',
    'invite',
    'member navigation',
    'focused search',
    'search skeleton',
    'large search',
    'trace modes and scroll'
   ]
  })
 });
}
run().catch(e => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: e.stack})}));
