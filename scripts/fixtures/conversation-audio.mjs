/* global document, window */
import {createElement as h, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ConversationAudioProvider, ConversationAudioBar} from '../../src/entities/message/ui/conversation-audio';
import {useConversationAudio} from '../../src/entities/message/model/conversation-audio-context';
import {AudioPlayer} from '../../src/shared/ui/elements-media/media-player';

const samples = 8000;
const bytes = new ArrayBuffer(44 + samples * 2);
const view = new DataView(bytes);
const write = (at, text) => [...text].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
write(0, 'RIFF');
view.setUint32(4, bytes.byteLength - 8, true);
write(8, 'WAVEfmt ');
view.setUint32(16, 16, true);
view.setUint16(20, 1, true);
view.setUint16(22, 1, true);
view.setUint32(24, 8000, true);
view.setUint32(28, 16000, true);
view.setUint16(32, 2, true);
view.setUint16(34, 16, true);
write(36, 'data');
view.setUint32(40, samples * 2, true);
globalThis.audioQueueTestUrl = URL.createObjectURL(new Blob([bytes], {type: 'audio/wav'}));
const file = id => ({id, mime: 'audio/wav', name: `${id}.wav`, size: bytes.byteLength});
const record = (id, time, channel, audio = true) => ({
 id,
 time,
 channel,
 user: 'user',
 text: '',
 attachment: audio ? file(id) : undefined
});
const a = [record('first', 1, 'a'), record('text', 2, 'a', false), record('last', 3, 'a')];
const b = [record('other', 1, 'b')];

function Cards({messages}) {
 const player = useConversationAudio();
 return h(
  'div',
  null,
  messages
   .filter(message => message.attachment)
   .map(message =>
    h(
     'div',
     {key: message.id, 'data-card': message.id},
     h(AudioPlayer, {
      title: message.attachment.name,
      src: globalThis.audioQueueTestUrl,
      playbackControl: player.control(message.id, message.attachment.id)
     })
    )
   )
 );
}
function App() {
 const [channel, setChannel] = useState('a');
 return h(
  ConversationAudioProvider,
  {messages: channel === 'a' ? a : b, channel, title: channel, userName: () => 'User'},
  h(ConversationAudioBar),
  h('button', {id: 'navigate', onClick: () => setChannel(value => (value === 'a' ? 'b' : 'a'))}, 'Navigate'),
  h(Cards, {messages: channel === 'a' ? a : b})
 );
}
createRoot(document.body.appendChild(document.createElement('main'))).render(h(App));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async check => {
 for (let count = 0; count < 200; count++) {
  if (check()) return;
  await wait(25);
 }
 throw new Error('Timed out waiting for audio state');
};
const bar = () => document.querySelector('[aria-label="Воспроизведение аудиозаписей"]');
const click = selector => {
 const element = document.querySelector(selector);
 if (!element) throw new Error(selector);
 element.click();
};
async function run() {
 await until(() => document.querySelector('[data-card="first"] button'));
 click('[data-card="first"] button');
 await until(() => document.querySelector('audio') && !document.querySelector('audio').paused);
 const element = document.querySelector('audio');
 click('#navigate');
 await until(() => document.querySelector('[data-card="other"]'));
 if (document.querySelector('audio') !== element || element.paused) throw new Error('Navigation interrupted playback');
 await until(() => bar()?.textContent.includes('last.wav'));
 click('[aria-label="Приостановить аудио"]');
 await until(() => document.querySelector('audio').paused);
 click('[aria-label="Продолжить аудио"]');
 await until(() => !document.querySelector('audio').paused);
 click('[aria-label="Предыдущая аудиозапись"]');
 await until(() => bar()?.textContent.includes('first.wav'));
 click('[aria-label="Следующая аудиозапись"]');
 await until(() => bar()?.textContent.includes('last.wav'));
 click('[data-card="other"] button');
 await until(() => bar()?.textContent.includes('other.wav'));
 if (document.querySelectorAll('audio').length !== 1) throw new Error('Multiple audio engines');
 click('[aria-label="Закрыть аудиоплеер"]');
 await until(() => !bar() && !document.querySelector('audio'));
 click('[data-card="other"] button');
 await until(() => document.querySelector('audio') && !document.querySelector('audio').paused);
 window.dispatchEvent(new Event('authchange'));
 await until(() => !bar() && !document.querySelector('audio'));
 return {ok: true, navigation: true, automaticNext: true, controls: true, exclusivePlayback: true, authReset: true};
}
run()
 .catch(error => ({ok: false, error: error.message}))
 .then(result => fetch('/result', {method: 'POST', body: JSON.stringify(result)}));
