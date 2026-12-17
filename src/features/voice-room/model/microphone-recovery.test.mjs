import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceStore} from './voice-store.ts';
import {retryMicrophone, watchMissingMicrophone} from './microphone-recovery.ts';
import {requestTrack} from './track-request.ts';

test('device changes during admission queue one retry, without a busy loop after failure', t => {
 const devices = new EventTarget();
 const descriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
 Object.defineProperty(navigator, 'mediaDevices', {configurable: true, value: devices});
 t.after(() => {
  if (descriptor) Object.defineProperty(navigator, 'mediaDevices', descriptor);
  else delete navigator.mediaDevices;
 });
 const store = createVoiceStore({});
 const actions = store.getState().actions;
 const change = () => devices.dispatchEvent(new Event('devicechange'));
 let attempts = 0;
 actions.beginOperation();
 actions.setMicrophoneLost(true);
 const stop = watchMissingMicrophone(store, () => {
  attempts++;
  actions.beginOperation();
 });
 change();
 change();
 assert.equal(attempts, 0);
 actions.finishOperation();
 assert.equal(attempts, 1);
 actions.finishOperation();
 assert.equal(attempts, 1);
 change();
 assert.equal(attempts, 2);
 change();
 stop();
 actions.finishOperation();
 change();
 assert.equal(attempts, 2);
});

test('retry temporary recovery failures but never request permission automatically after denial', () => {
 for (const name of ['NotAllowedError', 'SecurityError']) {
  assert.equal(retryMicrophone({name}, true), false);
  assert.equal(retryMicrophone({name}, false), false);
 }
 assert.equal(retryMicrophone({name: 'NotFoundError'}, false), true);
 assert.equal(retryMicrophone({name: 'OverconstrainedError'}, false), true);
 assert.equal(retryMicrophone({name: 'NotReadableError'}, false), false);
 assert.equal(retryMicrophone({name: 'NotReadableError'}, true), true);
});

for (const reason of ['cancel', 'timeout', 'leave']) {
 test('late microphone is released after ' + reason, async () => {
  const dialog = Promise.withResolvers();
  const released = [];
  const controller = new AbortController();
  let current = true;
  const request = requestTrack(
   () => dialog.promise,
   track => released.push(track),
   () => current,
   controller.signal,
   reason === 'timeout' ? 0 : 30000
  );
  const failure = assert.rejects(request, {name: reason === 'timeout' ? 'TimeoutError' : 'AbortError'});
  if (reason === 'cancel') controller.abort();
  if (reason === 'leave') current = false;
  else await failure;
  dialog.resolve('late');
  await failure;
  await dialog.promise;
  assert.deepEqual(released, ['late']);
 });
}

test('successful capture transfers ownership, even if caller later aborts', async () => {
 const controller = new AbortController();
 const released = [];
 const track = await requestTrack(
  async () => 'track',
  value => released.push(value),
  () => true,
  controller.signal
 );
 controller.abort();
 assert.equal(track, 'track');
 assert.deepEqual(released, []);
});
