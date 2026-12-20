import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {setImmediate as flush} from 'node:timers/promises';
const filename = new URL('./wallpaper-web.tsx', import.meta.url);
const body = readFileSync(filename, 'utf8')
 .split('  const controller = new AbortController();')[1]
 .split(' }, [url, assetId]);')[0];
const constants = readFileSync(filename, 'utf8').split('const resizeFailure =')[1].split('\r').join('').split('/**')[0];
const setup = new Function(
 'env',
 stripTypeScriptTypes(`function mount(env){
const {window, tauri, assetId, url, paused, wakeWgcRetry, nativeReady, nativeFailed, notify, fetch, setLoaded, setRuntime, setStaging, WorkshopWebRuntimeRequired, readWorkshopWebDocument, retryAnchor, document, MutationObserver, captureFrameRate} = env;
const resizeFailure =${constants}
const controller = new AbortController();${body}}`) + ';return mount(env)'
);
const busy = 'WGC_SLOT_BUSY';
async function harness(tokens) {
 let seq = 0,
  calls = [],
  timers = new Map(),
  listeners = new Map(),
  latest = {},
  captureErrors = [],
  observers = new Set();
 const transition = {
  phase: 'presented',
  getAttribute() {
   return this.phase;
  }
 };
 const api = (kind, args, fn) => {
  calls.push([kind, ...args]);
  return Promise.resolve().then(fn);
 };
 const env = {
  window: {
   addEventListener: (type, fn) => listeners.set(type, fn),
   removeEventListener: (type, fn) => {
    if (listeners.get(type) === fn) listeners.delete(type);
   },
   setTimeout: (fn, delay) => {
    assert.equal(delay, 320);
    timers.set(++seq, fn);
    return seq;
   },
   clearTimeout: id => timers.delete(id)
  },
  retryAnchor: {current: {closest: () => transition}},
  document: {
   hidden: false,
   addEventListener: (type, fn) => listeners.set(type, fn),
   removeEventListener: (type, fn) => {
    if (listeners.get(type) === fn) listeners.delete(type);
   }
  },
  MutationObserver: class {
   constructor(fn) {
    this.fn = fn;
   }
   observe() {
    observers.add(this.fn);
   }
   disconnect() {
    observers.delete(this.fn);
   }
  },
  tauri: {
   isTauri: () => true,
   commands: {
    wallpapers: {
     startWebWgc: (id, rate) =>
      api('startWgc', [id, rate], () => {
       assert.ok(tokens.length, 'Unexpected extra WGC attempt');
       const next = tokens.shift();
       if (next === busy || next instanceof Error) throw next;
       return typeof next === 'function' ? next() : next;
      }),
     startWebRuntime: id => api('startPng', [id], () => 'fallback'),
     stopWebWgc: token => api('stopWgc', [token]),
     stopWebRuntime: token => api('stopPng', [token])
    }
   }
  },
  url: 'blob:fixture',
  assetId: 'isolated-test',
  captureFrameRate: {current: 60},
  paused: {current: false},
  wakeWgcRetry: {current: null},
  nativeReady: {current: null},
  nativeFailed: {current: null},
  notify: {current: {onReady: () => calls.push(['outerReady']), onError: e => captureErrors.push(e)}},
  fetch: async () => ({ok: true, blob: async () => null}),
  setRuntime: value => {
   latest.runtime = value;
  },
  setStaging: value => {
   latest.staging = value;
  },
  setLoaded: () => {},
  WorkshopWebRuntimeRequired: class FixtureRequiresNative extends Error {},
  readWorkshopWebDocument: () => {
   throw new env.WorkshopWebRuntimeRequired();
  }
 };
 const cleanup = setup(env);
 await flush();
 return {
  env,
  calls,
  timers,
  latest,
  listeners,
  captureErrors,
  transition,
  observers,
  n: type => calls.filter(x => x[0] === type).length,
  async tick() {
   if (!timers.size) return false;
   const [k, fn] = timers.entries().next().value;
   timers.delete(k);
   await fn();
   await flush();
   return true;
  },
  async cleanup() {
   cleanup();
   await flush();
  }
 };
}
test('missing singleton temporarily: keep PNG until the first verified WGC frame', async () => {
 const x = await harness([busy, new Error(busy), 'new-raw']);
 assert.equal(x.latest.runtime.token, 'fallback');
 assert.equal(x.timers.size, 0);
 x.env.nativeReady.current('fallback');
 assert.equal(await x.tick(), true);
 assert.equal(x.latest.staging, undefined);
 assert.equal(x.latest.runtime.token, 'fallback');
 assert.equal(await x.tick(), true);
 assert.equal(x.latest.staging.token, 'new-raw');
 assert.equal(x.latest.runtime.token, 'fallback');
 assert.equal(x.n('stopPng'), 0);
 x.env.nativeReady.current('new-raw');
 await flush();
 assert.equal(x.latest.runtime.token, 'new-raw');
 assert.equal(x.n('stopPng'), 1);
 assert.equal(x.n('outerReady'), 1);
 await x.cleanup();
});
test('native unavailable or protection error does not enter the retry loop', async () => {
 for (const token of [null, new Error('unsupported WGC extent or opacity')]) {
  const x = await harness([token]);
  x.env.nativeReady.current('fallback');
  assert.equal(await x.tick(), false);
  assert.equal(x.n('startWgc'), 1);
  await x.cleanup();
 }
});
test('constant busy is bounded; permanent failure after busy stops early', async () => {
 for (const [tokens, total] of [
  [Array(5).fill(busy), 5],
  [[busy, new Error('unsupported WGC extent or opacity')], 2]
 ]) {
  const x = await harness(tokens);
  x.env.nativeReady.current('fallback');
  while (await x.tick()) {
   /* Drain retry timers. */
  }
  assert.equal(x.n('startWgc'), total);
  assert.equal(x.latest.runtime.token, 'fallback');
  assert.equal(x.latest.staging, undefined);
  await x.cleanup();
 }
});
test('pause during waiting spends no attempts; resume starts an eligible retry', async () => {
 const x = await harness([busy, 'recovered']);
 x.env.nativeReady.current('fallback');
 x.env.paused.current = true;
 assert.equal(await x.tick(), true);
 assert.equal(x.n('startWgc'), 1);
 assert.equal(x.timers.size, 0);
 x.env.paused.current = false;
 x.env.wakeWgcRetry.current?.();
 assert.equal(await x.tick(), true);
 assert.equal(x.latest.staging.token, 'recovered');
 await x.cleanup();
});
test('selected fast path with opacity error preserves fallback without retry; resize stays one shot', async () => {
 for (const [error, total] of [
  ['unsupported WGC extent or opacity', 1],
  ['WGC_WINDOW_RESIZED', 2]
 ]) {
  const x = await harness(['old-raw', null]);
  x.env.nativeReady.current('old-raw');
  x.env.nativeFailed.current('old-raw', new Error(error));
  await flush();
  x.env.nativeReady.current('fallback');
  while (await x.tick()) {
   /* Drain retry timers. */
  }
  assert.equal(x.n('startWgc'), total);
  assert.equal(x.latest.runtime.token, 'fallback');
  await x.cleanup();
 }
});
test('cleanup cancels timers and uses owned stop only', async () => {
 const x = await harness([busy]);
 x.env.nativeReady.current('fallback');
 await x.cleanup();
 assert.equal(await x.tick(), false);
 assert.equal(x.n('startWgc'), 1);
 assert.equal(x.n('stopPng'), 1);
 assert.equal(x.env.wakeWgcRetry.current, null);
});
test('selected WGC retry failing before first frame does not replace PNG', async () => {
 const x = await harness([busy, 'recovered']);
 x.env.nativeReady.current('fallback');
 assert.equal(await x.tick(), true);
 x.env.nativeFailed.current('recovered', new Error('unsupported WGC extent or opacity'));
 await flush();
 assert.equal(x.latest.runtime.token, 'fallback');
 assert.equal(x.latest.staging, undefined);
 assert.equal(x.n('stopPng'), 0);
 assert.equal(x.n('stopWgc'), 1);
 assert.equal(await x.tick(), false);
 await x.cleanup();
});
test('standby never seizes the new slot; a presented transition then resumes the fallback retry', async () => {
 const x = await harness([busy, 'recovered']);
 x.transition.phase = 'standby';
 x.env.nativeReady.current('fallback');
 assert.equal(await x.tick(), false);
 assert.equal(x.n('startWgc'), 1);
 assert.equal(x.observers.size, 1);
 x.transition.phase = 'presented';
 for (const notify of [...x.observers]) notify();
 assert.equal(await x.tick(), true);
 assert.equal(x.latest.staging.token, 'recovered');
 assert.equal(x.observers.size, 0);
 await x.cleanup();
});
test('hidden document waits and starts only after visibility changes', async () => {
 const x = await harness([busy, 'recovered']);
 x.env.document.hidden = true;
 x.env.nativeReady.current('fallback');
 assert.equal(await x.tick(), false);
 x.env.document.hidden = false;
 x.listeners.get('visibilitychange')?.();
 assert.equal(await x.tick(), true);
 assert.equal(x.latest.staging.token, 'recovered');
 await x.cleanup();
});
test('cleanup during raw acquisition stops the late token without staging it', async () => {
 let resolveRaw;
 const delayed = new Promise(resolve => {
  resolveRaw = resolve;
 });
 const x = await harness([busy, () => delayed]);
 x.env.nativeReady.current('fallback');
 const attempt = x.tick();
 await flush();
 await x.cleanup();
 resolveRaw('late-token');
 await attempt;
 await flush();
 assert.deepEqual(
  x.calls.filter(c => c[0] === 'stopWgc'),
  [['stopWgc', 'late-token']]
 );
 assert.equal(x.latest.staging, undefined);
 assert.equal(x.n('stopPng'), 1);
});
test('current requested cadence is preserved for initial and recovered WGC', async () => {
 const x = await harness([busy, 'recovered']);
 x.env.nativeReady.current('fallback');
 x.env.captureFrameRate.current = 30;
 assert.equal(await x.tick(), true);
 assert.deepEqual(
  x.calls.filter(c => c[0] === 'startWgc'),
  [
   ['startWgc', 'isolated-test', 60],
   ['startWgc', 'isolated-test', 30]
  ]
 );
 await x.cleanup();
});
