import {deepStrictEqual, equal, rejects} from 'node:assert/strict';
import {test} from 'node:test';
import {captureDisplay} from './display-capture.ts';

function mockPicker(t, getDisplayMedia) {
 const previous = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
 Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: {getDisplayMedia}});
 t.after(() => {
  if (previous) Object.defineProperty(navigator, 'mediaDevices', previous);
  else delete navigator.mediaDevices;
 });
}
function stream(surface) {
 const video = {
  getSettings: () => ({displaySurface: surface}),
  stop() {
   this.stopped = true;
  }
 };
 const audio = {
  stop() {
   this.stopped = true;
  }
 };
 return {video, audio, getTracks: () => [video, audio], getVideoTracks: () => [video]};
}

test('direct capture returns the original video track and never forwards audio', async t => {
 const result = stream('window');
 const constraints = {frameRate: {ideal: 60, max: 60}};
 mockPicker(t, async options => {
  deepStrictEqual(options, {video: {...constraints, displaySurface: 'window'}, audio: false});
  return result;
 });
 equal(await captureDisplay('window', constraints), result.video);
 equal(result.audio.stopped, true);
 equal(result.video.stopped, undefined);
});

test('rejects a monitor or unknown surface selected for a window and releases all tracks', async t => {
 let result;
 mockPicker(t, async () => result);
 for (const surface of ['monitor', undefined, 'browser']) {
  result = stream(surface);
  await rejects(captureDisplay('window', {}), /окно/);
  equal(result.video.stopped, true);
  equal(result.audio.stopped, true);
 }
});

test('cancellation never retries and capture failures remain visible', async t => {
 let name;
 let attempts = 0;
 mockPicker(t, async () => {
  attempts++;
  throw new DOMException('capture failed', name);
 });
 for (name of ['NotAllowedError', 'AbortError']) equal(await captureDisplay('monitor', {}), undefined);
 name = 'NotReadableError';
 await rejects(captureDisplay('monitor', {}), /capture failed/);
 equal(attempts, 3);
});
