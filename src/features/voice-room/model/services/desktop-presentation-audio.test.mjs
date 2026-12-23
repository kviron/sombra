import {test} from 'node:test';
import assert from 'node:assert/strict';
import {desktopPresentationAudio} from './desktop-presentation-audio.ts';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(predicate) {
 for (let i = 0; i < 100; i++) {
  if (predicate()) return;
  await delay(10);
 }
 throw new Error('timed out');
}
function fakeAudio(t) {
 const previous = [globalThis.AudioContext, globalThis.AudioWorkletNode];
 const capture = new EventTarget();
 capture.readyState = 'live';
 capture.stop = () => {
  capture.readyState = 'ended';
 };
 let closed = 0,
  connected = 0,
  posts = 0;
 globalThis.AudioContext = class {
  sampleRate = 48000;
  state = 'running';
  audioWorklet = {addModule: async () => {}};
  resume = async () => {};
  close = async () => {
   this.state = 'closed';
   closed++;
  };
  createMediaStreamDestination = () => ({stream: {getAudioTracks: () => [capture]}});
 };
 globalThis.AudioWorkletNode = class {
  connect = () => {
   connected++;
  };
  disconnect = () => {};
  port = {
   close() {},
   postMessage() {
    posts++;
    this.onmessage({data: 'ready'});
   }
  };
 };
 t.after(() => {
  capture.stop();
  [globalThis.AudioContext, globalThis.AudioWorkletNode] = previous;
 });
 return {capture, reports: () => ({closed, connected, posts})};
}
test('starting is explicit; stop without an ended event closes native and graph', async t => {
 const {capture, reports} = fakeAudio(t);
 let started = 0,
  stopped = 0,
  reads = 0;
 const audio = await desktopPresentationAudio(
  {
   start: async () => {
    started++;
   },
   stop: async () => {
    stopped++;
   },
   read: async () => {
    reads++;
    return new Float32Array([0.2, -0.2]).buffer;
   }
  },
  () => true,
  'synthetic'
 );
 assert.equal(audio, capture);
 assert.equal(started, 1);
 await until(() => reports().posts > 0);
 audio.stop();
 await until(() => stopped === 1 && reports().closed === 1);
 const old = reads;
 await delay(70);
 assert.equal(reads, old);
 assert.equal(reports().connected, 1);
});
test('late native start after cancellation is retired instead of reopening', async t => {
 const {reports} = fakeAudio(t);
 let release,
  stopped = 0,
  current = true,
  reads = 0;
 const starting = desktopPresentationAudio(
  {
   start: () =>
    new Promise(resolve => {
     release = resolve;
    }),
   stop: async () => {
    stopped++;
   },
   read: async () => {
    reads++;
    return new ArrayBuffer(0);
   }
  },
  () => current,
  'synthetic'
 );
 const rejection = assert.rejects(starting);
 await until(() => release);
 current = false;
 await until(() => stopped === 1);
 release();
 await rejection;
 await until(() => stopped >= 2 && reports().closed === 1);
 assert.equal(reads, 0);
});
test('malformed native samples terminate audio and never reach the worklet', async t => {
 const {capture, reports} = fakeAudio(t);
 let stopped = 0;
 let ended = 0;
 capture.addEventListener('ended', () => ended++);
 await desktopPresentationAudio(
  {
   start: async () => {},
   stop: async () => {
    stopped++;
   },
   read: async () => new ArrayBuffer(3)
  },
  () => true,
  'synthetic'
 );
 await until(() => stopped === 1);
 assert.equal(ended, 1);
 assert.equal(reports().posts, 0);
});
