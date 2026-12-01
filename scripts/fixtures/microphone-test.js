/* global document, navigator, AudioContext, MediaStream, HTMLMediaElement, fetch, setTimeout */
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {VoiceSettings} from '@/features/voice-room/ui/voice';
import {voiceSettingsStore} from '@/features/voice-room/model/voice-settings';
import {defaultMedia} from '@/features/voice-room/model/voice-input';
import {TooltipProvider} from '@/shared/ui/tooltip';
import '@/app/styles/index.css';
import '@/app/styles/settings.css';

const requests = [];
navigator.mediaDevices.getUserMedia = () => new Promise((resolve, reject) => requests.push({resolve, reject}));
navigator.mediaDevices.enumerateDevices = async () => [];
const sinks = [];
HTMLMediaElement.prototype.setSinkId = async function (id) {
 sinks.push(id);
};
const audio = new AudioContext();
const tone = audio.createOscillator(),
 gain = audio.createGain(),
 destination = audio.createMediaStreamDestination();
tone.frequency.value = 440;
gain.gain.value = 0.15;
tone.connect(gain).connect(destination);
tone.start();
await audio.resume();
const capture = () => new MediaStream([destination.stream.getAudioTracks()[0].clone()]);
const voice = {
 preferences: {...defaultMedia, micVolume: 50},
 micVolume: 50,
 speakerOutput: 'test-speaker',
 room: '',
 busy: false,
 savePreferences() {},
 setMicVolume() {}
};
const root = createRoot(document.body.appendChild(document.createElement('main')));
function render(content = h(VoiceSettings, {voice})) {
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
     h('header', null, h('h1', null, 'Голос и видео')),
     h('div', {id: 'account-panel'}, h('div', {className: 'account-panel-content'}, content))
    )
   )
  )
 );
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const assert = (value, message) => {
 if (!value) throw Error(message);
};
async function until(check, message) {
 for (let i = 0; i < 50; i++) {
  if (check()) return;
  await wait(30);
 }
 throw Error(message);
}
const button = text => [...document.querySelectorAll('button')].find(item => item.textContent === text);
async function run() {
 render();
 await wait(100);
 assert(document.querySelector('[role="meter"]').getAttribute('aria-valuenow') === '0', 'Idle meter');
 assert(button('Проверка микрофона').closest('[data-slot="settings-field"]'), 'Shared settings wrapper');
 button('Проверка микрофона').click();
 await until(() => requests.length === 1, 'First capture');
 assert(button('Отменить проверку'), 'Pending request can be cancelled');
 button('Отменить проверку').click();
 await wait(30);
 button('Проверка микрофона').click();
 await until(() => requests.length === 2, 'Second capture');
 const stale = capture();
 requests[0].resolve(stale);
 await wait(60);
 assert(
  stale.getTracks().every(track => track.readyState === 'ended'),
  'Late capture is released'
 );
 assert(
  voiceSettingsStore.getState().busy && button('Отменить проверку'),
  'Old completion does not clear pending request'
 );
 const live = capture();
 requests[1].resolve(live);
 await until(() => button('Прекратить проверку'), 'Active stop button');
 await until(
  () => Number(document.querySelector('[role="meter"]').getAttribute('aria-valuenow')) > 10,
  'Real tone reaches meter'
 );
 const player = document.querySelector('audio');
 await until(() => player.srcObject && !player.paused, 'Voice preview starts playback');
 assert(!player.muted && player.volume === 1 && sinks.includes('test-speaker'), 'Unmuted playback on selected speaker');
 const output = player.captureStream();
 await until(() => output.getAudioTracks().length > 0, 'Audio element emits output');
 const source = audio.createMediaStreamSource(output),
  analyser = audio.createAnalyser();
 source.connect(analyser);
 const samples = new Float32Array(analyser.fftSize);
 await until(() => {
  analyser.getFloatTimeDomainData(samples);
  return samples.some(value => Math.abs(value) > 0.01);
 }, 'Actual preview output contains voice signal');
 source.disconnect();
 analyser.disconnect();
 gain.gain.value = 0;
 await until(
  () => Number(document.querySelector('[role="meter"]').getAttribute('aria-valuenow')) === 0,
  'Silence empties meter'
 );
 gain.gain.value = 0.15;
 button('Прекратить проверку').click();
 await wait(70);
 assert(
  live.getTracks().every(track => track.readyState === 'ended') && player.srcObject === null,
  'Stop releases capture and playback'
 );
 button('Проверка микрофона').click();
 await until(() => requests.length === 3, 'Capture before leaving settings');
 render(h('p', null, 'Другой раздел'));
 await wait(30);
 const afterLeave = capture();
 requests[2].resolve(afterLeave);
 await wait(70);
 assert(
  afterLeave.getTracks().every(track => track.readyState === 'ended') && !voiceSettingsStore.getState().busy,
  'Leaving releases late device response'
 );
 render(h(VoiceSettings, {voice: {...voice, room: 'active-call'}}));
 await wait(80);
 assert(button('Проверка микрофона').disabled, 'Call is protected from test capture');
 render(h('p', null, 'Смена раздела'));
 await wait(30);
 render();
 await wait(80);
 button('Проверка микрофона').click();
 await until(() => requests.length === 4, 'Final preview');
 requests[3].resolve(capture());
 await until(
  () => Number(document.querySelector('[role="meter"]').getAttribute('aria-valuenow')) > 10,
  'Preview for screenshot'
 );
 const card = document.querySelector('.account-modal');
 card.style.width = '650px';
 await wait(60);
 assert(
  button('Прекратить проверку').getBoundingClientRect().right <
   document.querySelector('[role="meter"]').getBoundingClientRect().left,
  'Button and meter do not overlap at intermediate width'
 );
 card.style.width = '380px';
 await wait(60);
 assert(card.scrollWidth <= card.clientWidth, 'Microphone test fits narrow settings');
 assert(
  button('Прекратить проверку').getBoundingClientRect().bottom <
   document.querySelector('[role="meter"]').getBoundingClientRect().top,
  'Narrow microphone row stacks'
 );
 card.style.width = '800px';
 await wait(60);
 document.querySelector('[role="meter"]').scrollIntoView({block: 'center'});
 fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: true,
   checks: [
    'real RMS meter',
    'actual audible output',
    'selected speaker',
    'silence',
    'stop cleanup',
    'pending cancellation',
    'late capture cleanup',
    'in-call guard',
    'shared field'
   ]
  })
 });
}
run().catch(error => fetch('/result', {method: 'POST', body: JSON.stringify({ok: false, error: String(error)})}));
