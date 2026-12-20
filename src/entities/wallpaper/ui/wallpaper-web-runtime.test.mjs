import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const compile = path =>
 ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}
 }).outputText;
const runtime = compile('./wallpaper-web-runtime.tsx');
const pacing = {};
runInNewContext(compile('../model/video-frame-pacing.ts'), {exports: pacing});

// Execute the actual React effect against a deterministic browser clock and one serial transport.
async function simulate({
 raw = true,
 frameRate = 60,
 visible = true,
 presented = true,
 pauseAt,
 resumeAt,
 hideAt,
 showAt,
 drawMs = 17,
 transitions = [],
 idleAt
} = {}) {
 const tick = 1000 / 60;
 const events = new Map();
 const listeners = new Map();
 const starts = [];
 const rates = [];
 const stats = [];
 const pauses = [];
 const errors = [];
 const refs = [];
 const effects = [];
 let currentRate = frameRate;
 let paused = false;
 let now = 0,
  id = 0,
  ref = 0,
  effect = 0,
  flush = [],
  inFlight = 0,
  peak = 0;
 const schedule = (time, callback) => {
  events.set(++id, {time, callback});
  return id;
 };
 const cancel = key => events.delete(key);
 const addEventListener = (name, callback) => listeners.set(name, callback);
 const removeEventListener = name => listeners.delete(name);
 const browser = {addEventListener, removeEventListener};
 const document = {...browser, documentElement: browser, hidden: !visible};
 const window = {
  ...browser,
  setTimeout: (callback, ms) => schedule(now + Math.max(1, Math.trunc(ms)), callback),
  clearTimeout: cancel
 };
 const requestAnimationFrame = callback => {
  const at = (Math.floor(now / tick + 1e-8) + 1) * tick;
  return schedule(at, () => callback(at));
 };
 const transport = {
  draw: (_pointer, _measure, rate) => {
   starts.push(now);
   rates.push(rate);
   peak = Math.max(peak, ++inFlight);
   const idle = idleAt && now >= idleAt;
   return new Promise(resolve =>
    schedule(now + (idle ? 120 : drawMs), () => {
     inFlight--;
     resolve(idle ? {idle: true} : undefined);
    })
   );
  },
  extent: () => ({width: 960, height: 720}),
  pause: async value => pauses.push(value),
  dispose: () => {}
 };
 const output = {closest: () => (presented ? output : null), width: 960, height: 720};
 const modules = {
  react: {
   useRef(value) {
    const index = ref++;
    return (refs[index] ??= {current: value});
   },
   useEffect(callback, deps) {
    const index = effect++;
    if (effects[index]?.some((value, i) => value !== deps[i]) ?? true)
     flush.push(() => {
      effects[index] = deps;
      return callback();
     });
   }
  },
  'react/jsx-runtime': {
   jsx: (_, props) => {
    props.ref.current = output;
   }
  },
  '../model/video-frame-pacing': pacing,
  '../model/use-wallpaper-web-audio': {useWallpaperWebAudio() {}},
  '../model/use-wallpaper-web-media': {useWallpaperWebMedia() {}},
  '../model/wallpaper-render-stats': {
   createWallpaperWebStats: () => ({
    reset() {},
    enabled: () => false,
    frame() {
     stats.push(now);
    }
   })
  },
  '../model/web-frame-transport': {createWgcFrameTransport: () => transport, createPngFrameTransport: () => transport},
  '../model/web-wallpaper-pointer': {}
 };
 const exports = {};
 runInNewContext(runtime, {
  exports,
  require: name => modules[name],
  performance: {now: () => now},
  document,
  window,
  requestAnimationFrame,
  cancelAnimationFrame: cancel
 });
 function render(isPaused) {
  paused = isPaused;
  ref = effect = 0;
  flush = [];
  exports.WallpaperWebRuntime({
   token: 'wallpaper',
   raw,
   frameRate: currentRate,
   paused: isPaused,
   onReady() {},
   onError: error => errors.push(error)
  });
  for (const callback of flush) callback();
 }
 render(false);
 for (const [at, rate] of transitions)
  schedule(at, () => {
   currentRate = rate;
   render(paused);
  });
 if (pauseAt) schedule(pauseAt, () => render(true));
 if (resumeAt) schedule(resumeAt, () => render(false));
 for (const [at, hidden] of [
  [hideAt, true],
  [showAt, false]
 ]) {
  if (at)
   schedule(at, () => {
    document.hidden = hidden;
    listeners.get('visibilitychange')?.();
   });
 }
 while (events.size) {
  const [key, {time, callback}] = [...events].sort((a, b) => a[1].time - b[1].time || a[0] - b[0])[0];
  if (time >= 1000) break;
  events.delete(key);
  now = time;
  callback();
  for (let i = 0; i < 10; i++) await Promise.resolve();
 }
 assert.deepEqual(errors, []);
 assert.equal(peak, 1);
 return {starts, pauses, tick, rates, stats};
}

test('explicit 60 FPS WGC does not wait a second display tick after a 17 ms draw', async () => {
 const {starts} = await simulate();
 assert.ok(starts.length >= 50 && starts.length <= 60);
 assert.ok(starts.slice(1).every((time, index) => time - starts[index] >= 17 - 1e-8));
});

test('visible Auto immediately consumes fresh WGC frames above 60 without duplicate requests', async () => {
 const {starts} = await simulate({frameRate: 0, drawMs: 1000 / 144});
 assert.ok(starts.length >= 137 && starts.length <= 145, String(starts.length));
 assert.ok(starts.slice(1).every((time, index) => time - starts[index] >= 1000 / 144 - 1e-8));
});

test('visible explicit WGC limits remain close to 15/30/60 with a fast source', async () => {
 for (const rate of [15, 30, 60]) {
  const {starts, rates} = await simulate({frameRate: rate, drawMs: 7});
  assert.ok(Math.abs(starts.length - rate) <= 1, `requested=${rate}, observed=${starts.length}`);
  assert.ok(rates.every(value => value === rate));
 }
});

test('PNG, hidden and non-presented layers keep display-tick pacing', async () => {
 for (const options of [{raw: false}, {visible: false}, {presented: false}]) {
  const {starts, tick} = await simulate(options);
  assert.ok(starts.length <= 31);
  assert.ok(starts.slice(options.raw === false ? 1 : 0).every(t => Math.abs(t / tick - Math.round(t / tick)) < 1e-8));
 }
});

test('pause during a draw and restore the old cadence while hidden', async () => {
 const {starts, pauses, tick} = await simulate({pauseAt: 60, resumeAt: 220, hideAt: 400, showAt: 700});
 assert.deepEqual(pauses, [true, false]);
 assert.ok(starts.every(time => time < 60 || time >= 220));
 assert.ok(
  starts.filter(time => time >= 420 && time < 700).every(t => Math.abs(t / tick - Math.round(t / tick)) < 1e-8)
 );
 assert.ok(starts.filter(time => time >= 730).length >= 14);
});

test('same transport hot-switches from 60 through 15/30 to uncapped Auto', async () => {
 const {rates, starts} = await simulate({
  drawMs: 7,
  transitions: [
   [250, 15],
   [400, 30],
   [600, 0]
  ]
 });
 assert.deepEqual([...new Set(rates)], [60, 15, 30, 0]);
 assert.ok(starts.filter((time, index) => time > 610 && rates[index] === 0).length > 45);
});

test('an idle WGC read is not reported as a displayed frame and retries without restarting', async () => {
 const {starts, stats} = await simulate({frameRate: 0, drawMs: 7, idleAt: 350});
 assert.ok(starts.filter(time => time >= 350).length >= 5);
 assert.equal(stats.filter(time => time >= 480).length, 0);
});
