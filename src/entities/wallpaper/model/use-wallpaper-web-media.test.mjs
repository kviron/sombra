import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const hook = ts.transpileModule(readFileSync(new URL('./use-wallpaper-web-media.ts', import.meta.url), 'utf8'), {
 compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}
}).outputText;

const tick = async () => {
 for (let i = 0; i < 10; i++) await Promise.resolve();
};

function harness({windows = true, native = true} = {}) {
 const calls = [];
 const timers = new Map();
 const handlers = new Map();
 const deferred = [];
 const document = {
  hidden: false,
  addEventListener: (name, fn) => handlers.set(name, fn),
  removeEventListener: name => handlers.delete(name)
 };
 const window = {
  setInterval(fn, ms) {
   timers.set(fn, ms);
   return fn;
  },
  clearInterval: id => timers.delete(id)
 };
 const exports = {};
 let cleanup;
 runInNewContext(hook, {
  exports,
  require(name) {
   if (name === 'react')
    return {
     useEffect(fn) {
      cleanup = fn();
     }
    };
   if (name === '@/shared/api')
    return {
     tauri: {
      isTauri: () => native,
      commands: {
       wallpapers: {
        setWebMedia(token, raw, enabled, revision) {
         calls.push([token, raw, enabled, revision]);
         return new Promise(resolve => deferred.push(resolve));
        }
       }
      }
     }
    };
   throw Error(name);
  },
  navigator: {userAgent: windows ? 'Windows NT 10.0' : 'Linux'},
  document,
  window
 });
 return {
  calls,
  timers,
  mount: (...args) => exports.useWallpaperWebMedia(...args),
  unmount: () => cleanup?.(),
  visible(state) {
   document.hidden = !state;
   handlers.get('visibilitychange')?.();
  },
  settle: async () => {
   deferred.shift()?.();
   await tick();
  }
 };
}

test('no native opt-in means no IPC or heartbeat; other platforms never ask', () => {
 for (const [platform, enabled] of [
  [{}, false],
  [{native: false}, true],
  [{windows: false}, true]
 ]) {
  const x = harness(platform);
  x.mount('unused', true, enabled);
  assert.deepEqual(x.calls, []);
  assert.equal(x.timers.size, 0);
 }
});

test('hidden windows revoke, cannot renew, and a visible owner can reacquire', async () => {
 const x = harness();
 x.mount('displayed', true, true);
 assert.deepEqual(x.calls, [['displayed', true, true, 1]]);
 x.visible(false);
 await x.settle();
 assert.deepEqual(x.calls.at(-1), ['displayed', true, false, 2]);
 await x.settle();
 for (const heartbeat of x.timers.keys()) heartbeat();
 assert.equal(x.calls.length, 2);
 x.visible(true);
 assert.deepEqual(x.calls.at(-1), ['displayed', true, true, 3]);
 await x.settle();
 x.unmount();
 assert.deepEqual(x.calls.at(-1), ['displayed', true, false, 4]);
 assert.equal(x.timers.size, 0);
});

test('unmounting supersedes a pending enable and does not resurrect the old token', async () => {
 const x = harness();
 x.mount('old', true, true);
 x.unmount();
 assert.deepEqual(x.calls, [
  ['old', true, true, 1],
  ['old', true, false, 2]
 ]);
 await x.settle();
 await x.settle();
 assert.equal(x.calls.length, 2);
 x.mount('new', false, true);
 assert.deepEqual(x.calls.at(-1), ['new', false, true, 3]);
});
