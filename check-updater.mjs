import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createUpdater} from './src/features/updates/model/update-controller.ts';

function fixture(check) {
 let installed = 0,
  restarted = 0;
 const update = {
  version: '0.2.0',
  body: 'Changes',
  download: async cb => {
   cb({event: 'Started', data: {contentLength: 100}});
   cb({event: 'Progress', data: {chunkLength: 100}});
  },
  install: async () => {
   installed++;
  },
  close: async () => {}
 };
 const controller = createUpdater({
  check: check || (async () => update),
  relaunch: async () => {
   restarted++;
  }
 });
 return {controller, update, installed: () => installed, restarted: () => restarted};
}
test('checking and downloading never install without an explicit action', async () => {
 const f = fixture();
 await f.controller.check();
 assert.equal(f.controller.snapshot().phase, 'available');
 await f.controller.download();
 assert.equal(f.controller.snapshot().phase, 'ready');
 assert.equal(f.installed(), 0);
 await f.controller.install();
 assert.equal(f.installed(), 1);
 assert.equal(f.restarted(), 1);
});
test('download progress only publishes changes to the displayed percent', async () => {
 const f = fixture();
 f.update.download = async report => {
  report({event: 'Started', data: {contentLength: 1000}});
  for (const chunkLength of [2, 3, 4, 1]) report({event: 'Progress', data: {chunkLength}});
 };
 await f.controller.check();
 const percentages = [];
 f.controller.subscribe(() => {
  const state = f.controller.snapshot();
  if (state.phase === 'downloading') percentages.push(state.percent);
 });
 await f.controller.download();
 assert.deepEqual(percentages, [undefined, 0, 1]);
});

test('an offline check is retryable and is not reported as up to date', async () => {
 let offline = true;
 const f = fixture(async () => {
  if (offline) throw Error('offline');
  return null;
 });
 await f.controller.check();
 assert.equal(f.controller.snapshot().phase, 'error');
 offline = false;
 await f.controller.check();
 assert.equal(f.controller.snapshot().phase, 'current');
});
test('overlapping checks and checks after download cannot discard the pending update', async () => {
 let resolve,
  calls = 0;
 const f = fixture(() => {
  calls++;
  return new Promise(r => {
   resolve = r;
  });
 });
 const first = f.controller.check();
 await f.controller.check();
 assert.equal(calls, 1);
 resolve(f.update);
 await first;
 await f.controller.download();
 await f.controller.check();
 assert.equal(calls, 1);
 assert.equal(f.controller.snapshot().phase, 'ready');
});
test('a failed signature/download never enables installation and can be retried', async () => {
 const f = fixture();
 await f.controller.check();
 f.update.download = async () => {
  throw Error('signature');
 };
 await f.controller.download();
 assert.equal(f.controller.snapshot().phase, 'error');
 await f.controller.install();
 assert.equal(f.installed(), 0);
 f.update.download = async () => {};
 await f.controller.check();
 await f.controller.download();
 assert.equal(f.controller.snapshot().phase, 'ready');
});

test('preview is opt-in and switching channels discards a previously verified installer', async () => {
 const checks = [],
  saved = [];
 let closed = 0,
  installed = 0;
 const controller = createUpdater({
  check: async preview => {
   checks.push(preview);
   return preview
    ? {
       version: '0.1.64-beta.1',
       download: async () => {},
       install: async () => {
        installed++;
       },
       close: async () => {
        closed++;
       }
      }
    : null;
  },
  savePreview: value => saved.push(value),
  relaunch: async () => {}
 });
 await controller.check();
 await controller.setPreview(true);
 assert.equal(controller.snapshot().version, '0.1.64-beta.1');
 await controller.download();
 await controller.setPreview(false);
 await controller.install();
 assert.deepEqual(checks, [false, true, false]);
 assert.deepEqual(saved, [true, false]);
 assert.equal(installed, 0);
 assert.equal(closed, 1);
 assert.equal(controller.snapshot().phase, 'current');
});
test('pending check cannot change channel mid-flight', async () => {
 const pending = Promise.withResolvers();
 const controller = createUpdater({preview: true, check: () => pending.promise, relaunch: async () => {}});
 const check = controller.check();
 await controller.setPreview(false);
 assert.equal(controller.preview(), true);
 pending.resolve(null);
 await check;
});

test('manual release selection verifies the requested version and waits for confirmation', async () => {
 const f = fixture(async (preview, version) => (version ? {...f.update, version} : null));
 await f.controller.selectRelease('0.1.67');
 await f.controller.check();
 assert.equal(f.controller.snapshot().version, '0.1.67');
 assert.equal(f.controller.snapshot().phase, 'ready');
 assert.equal(f.installed(), 0);
 await f.controller.cancelSelection();
 await f.controller.install();
 assert.equal(f.installed(), 0);
 assert.equal(f.controller.snapshot().phase, 'current');
 await f.controller.selectRelease('0.1.64-beta.3');
 await f.controller.install();
 assert.equal(f.installed(), 1);
 assert.equal(f.restarted(), 1);
});
test('a different release or failed verification cannot install a previously staged update', async () => {
 const f = fixture();
 await f.controller.check();
 await f.controller.download();
 await f.controller.selectRelease('0.1.67');
 assert.equal(f.controller.snapshot().phase, 'error');
 await f.controller.install();
 assert.equal(f.installed(), 0);
 f.update.download = async () => {
  throw Error('invalid signature');
 };
 await f.controller.selectRelease(f.update.version);
 assert.equal(f.controller.snapshot().phase, 'error');
 await f.controller.install();
 assert.equal(f.installed(), 0);
});
