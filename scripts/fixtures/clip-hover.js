/* global document, HTMLMediaElement, PointerEvent, setTimeout, fetch */
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ClipCard} from '@/entities/gif/ui/clip-card';
import {TooltipProvider} from '@/shared/ui/tooltip';
import {AiAgentSettings} from '@/features/ai-agent-settings';
import {SettingsField} from '@/shared/ui/settings-field';
import {Input} from '@/shared/ui/input';
import '@/app/styles/index.css';
import '@/app/styles/settings.css';

// Test hover/audio coordination without network or decoder timing.
const paused = new WeakMap();
HTMLMediaElement.prototype.play = function () {
 paused.set(this, false);
 return Promise.resolve();
};
HTMLMediaElement.prototype.pause = function () {
 paused.set(this, true);
};
const sent = [];
const poster =
 'data:image/svg+xml,' +
 encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#54406f"/></svg>'
 );
const item = {
 kind: 'clip',
 link: 'https://klipy.com/clips/test',
 title: 'Тестовый клип',
 video: '/clip.mp4',
 preview: poster,
 previewType: 'image',
 width: 320,
 height: 180
};
createRoot(document.body.appendChild(document.createElement('main'))).render(
 h(
  TooltipProvider,
  null,
  h(
   'div',
   {style: {display: 'flex', flexDirection: 'column', gap: 24, padding: 40}},
   h(
    'div',
    {style: {display: 'flex', gap: 24}},
    h(ClipCard, {item, className: 'w-80', onSelect: () => sent.push(item.link)}),
    h(ClipCard, {item: {...item, title: 'Второй клип'}, className: 'w-80'})
   ),
   h(
    'section',
    {className: 'account-modal', style: {width: 760, height: 'auto', gridTemplateColumns: 'minmax(0,1fr)'}},
    h(
     'article',
     null,
     h(
      'div',
      {id: 'account-panel'},
      h(AiAgentSettings, {onSaved() {}}),
      h(SettingsField, {
       id: 'inline-setting-demo',
       className: 'mt-4',
       label: 'Пример поля',
       htmlFor: 'demo-control',
       description: 'Описание под названием настройки.',
       control: h(Input, {id: 'demo-control', value: 'Пример', readOnly: true})
      })
     )
    )
   )
  )
 )
);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, message) => {
 if (!value) throw Error(message);
};
const enter = element => element.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType: 'mouse'}));
const leave = element =>
 element.dispatchEvent(
  new PointerEvent('pointerout', {bubbles: true, pointerType: 'mouse', relatedTarget: document.body})
 );
async function run() {
 await wait(150);
 const label = document.querySelector('label[for="ai-agent-details"]').getBoundingClientRect();
 const control = document.getElementById('ai-agent-details').getBoundingClientRect();
 assert(
  control.left > label.right &&
   Math.abs(control.top + control.height / 2 - label.top - label.height / 2) < 2 &&
   control.width === 220,
  'Agent selector must use the shared settings row'
 );
 assert(
  !document.querySelector('[aria-label="Настройки ИИ-агента"]').textContent.includes('Кратко —'),
  'Agent help must not take up row space'
 );
 const description = document.querySelector('#inline-setting-demo [data-slot="settings-field-label"]');
 assert(description.textContent.includes('Описание под названием настройки.'), 'Inline description slot');
 const card = document.querySelector('.account-modal');
 card.style.width = '400px';
 await wait(80);
 const narrowControl = document.getElementById('ai-agent-details').getBoundingClientRect();
 const narrowLabel = document.querySelector('label[for="ai-agent-details"]').getBoundingClientRect();
 assert(narrowControl.top > narrowLabel.bottom, 'Shared row should stack in a narrow container');
 card.style.width = '760px';
 await wait(80);
 const cards = [...document.querySelectorAll('[data-slot="clip-card"]')];
 const videos = cards.map(card => card.querySelector('video'));
 assert(
  videos.every(video => !video.controls && video.loop && video.muted && !video.autoplay),
  'Hidden controls, looping, muted start'
 );
 enter(cards[0]);
 await wait(60);
 assert(paused.get(videos[0]) === false && paused.get(videos[1]) === true, 'Only hovered clip should play');
 cards[0].querySelector('[aria-label="Включить звук во всех клипах"]').click();
 await wait(60);
 assert(
  videos.every(video => !video.muted),
  'Sound must apply globally'
 );
 assert(sent.length === 0, 'Sound button must not send clip');
 enter(cards[1]);
 await wait(60);
 leave(cards[0]);
 await wait(60);
 assert(paused.get(videos[1]) === false && paused.get(videos[0]) === true, 'Leaving old clip must not stop new clip');
 leave(cards[1]);
 await wait(60);
 assert(
  videos.every(video => paused.get(video) === true),
  'Leave should pause playback'
 );
 cards[1].querySelector('[aria-label="Выключить звук во всех клипах"]').click();
 await wait(60);
 assert(
  videos.every(video => video.muted),
  'Mute must apply globally'
 );
 cards[0].querySelector('button').focus();
 await wait(60);
 assert(paused.get(videos[0]) === false, 'Keyboard focus should play');
 cards[0].querySelector('button').click();
 await wait(30);
 assert(sent.length === 1 && sent[0] === item.link, 'Picker must still send only publication link');
 const help = document.querySelector('[aria-label="О деталях действий ИИ-агента"]');
 assert(help, 'Help icon slot');
 help.focus();
 await wait(450);
 assert(
  [...document.querySelectorAll('[role="tooltip"]')].some(
   item => item.textContent.includes('Детально —') && item.textContent.includes('по умолчанию')
  ),
  'Help should be readable on keyboard focus'
 );
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'shared settings row alignment',
    'responsive field slots',
    'inline description',
    'tooltip description',
    'hidden controls',
    'hover start',
    'loop',
    'global sound',
    'single active clip',
    'leave pause',
    'keyboard focus',
    'sound never sends clip'
   ]
  })
 });
}
run().catch(error => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: error.stack})}));
