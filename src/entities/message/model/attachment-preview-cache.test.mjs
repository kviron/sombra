import test from 'node:test';
import assert from 'node:assert/strict';
import {AttachmentPreviewCache} from './attachment-preview-cache.ts';
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture(options = {}) {
 let now = 0,
  created = 0;
 const revoked = [];
 const cache = new AttachmentPreviewCache({
  ...options,
  now: () => now,
  create: () => `blob:${++created}`,
  revoke: url => revoked.push(url)
 });
 return {
  cache,
  revoked,
  time: value => {
   now = value;
  },
  created: () => created
 };
}
const owner = () => ({
 active: true,
 priority: 1,
 values: [],
 notify(url, error) {
  this.values.push([url, error]);
 }
});
const blob = () => new Blob(['1234'], {type: 'image/png'});
test('singleflight, viewer shares URL, scroll-out/back does not fetch or revoke', async () => {
 const f = fixture();
 let calls = 0;
 const load = async () => {
  calls++;
  return '';
 };
 const a = owner(),
  b = owner();
 const first = f.cache.acquire('scope/file', a, load, blob, () => true);
 const second = f.cache.acquire('scope/file', b, load, blob, () => true);
 await tick();
 assert.equal(calls, 1);
 assert.equal(f.created(), 1);
 first.update(false);
 second.update(false);
 f.time(59000);
 f.cache.sweep();
 assert.deepEqual(f.revoked, []);
 first.update(true);
 assert.equal(calls, 1);
 assert.equal(a.values.at(-1)[0], b.values.at(-1)[0]);
 first.release();
 second.release();
 assert.deepEqual(f.revoked, ['blob:1']);
 f.cache.clear();
});
test('LRU byte budget evicts offscreen, never active pin, and lease can reload', async () => {
 const f = fixture({bytes: 4});
 let calls = 0;
 const a = owner(),
  b = owner();
 const first = f.cache.acquire(
  'a',
  a,
  async () => {
   calls++;
   return '';
  },
  blob,
  () => true
 );
 await tick();
 first.update(false);
 f.time(10);
 const second = f.cache.acquire(
  'b',
  b,
  async () => '',
  blob,
  () => true
 );
 await tick();
 assert.deepEqual(f.revoked, ['blob:1']);
 assert.equal(b.values.at(-1)[0], 'blob:2');
 first.update(true);
 await tick();
 assert.equal(calls, 2);
 first.release();
 second.release();
 f.cache.clear();
});
test('grace expiry revokes and clear prevents late stale decode/population', async () => {
 const f = fixture();
 const a = owner();
 const first = f.cache.acquire(
  'a',
  a,
  async () => '',
  blob,
  () => true
 );
 await tick();
 first.update(false);
 f.time(60000);
 f.cache.sweep();
 assert.deepEqual(f.revoked, ['blob:1']);
 let finish;
 let decoded = 0;
 f.cache.acquire(
  'old-account',
  owner(),
  () => new Promise(resolve => (finish = resolve)),
  () => {
   decoded++;
   return blob();
  },
  () => true
 );
 f.cache.clear();
 finish('payload');
 await tick();
 assert.equal(decoded, 0);
 assert.equal(f.created(), 1);
 first.release();
 f.cache.clear();
});
test('concurrency three skips obsolete queued work and prioritizes viewer', async () => {
 const f = fixture();
 const finish = [];
 const calls = [];
 const handles = [];
 for (let i = 0; i < 6; i++) {
  const o = owner();
  o.priority = i === 5 ? 2 : 1;
  handles.push(
   f.cache.acquire(
    String(i),
    o,
    () => {
     calls.push(i);
     return new Promise(resolve => finish.push(resolve));
    },
    blob,
    () => true
   )
  );
 }
 assert.deepEqual(calls, [0, 1, 2]);
 handles[3].update(false);
 finish.shift()('');
 await tick();
 assert.deepEqual(calls, [0, 1, 2, 5]);
 for (const h of handles) h.release();
 for (const resolve of finish) resolve('');
 await tick();
 f.cache.clear();
});
test('unmounted in-flight owner skips decode; same-key remount coalesces', async () => {
 const f = fixture();
 let finish,
  calls = 0,
  decoded = 0;
 const load = () => {
  calls++;
  return new Promise(resolve => (finish = resolve));
 };
 const decode = () => {
  decoded++;
  return blob();
 };
 const a = f.cache.acquire('same', owner(), load, decode, () => true);
 a.release();
 const b = f.cache.acquire('same', owner(), load, decode, () => true);
 finish('');
 await tick();
 assert.equal(calls, 1);
 assert.equal(decoded, 1);
 b.release();
 let done;
 const c = f.cache.acquire(
  'gone',
  owner(),
  () => new Promise(resolve => (done = resolve)),
  decode,
  () => true
 );
 c.release();
 done('');
 await tick();
 assert.equal(decoded, 1);
 f.cache.clear();
});
test('production default caps are 48 entries and 64MiB with oldest idle eviction', async () => {
 const f = fixture();
 const handles = [];
 for (let i = 0; i < 49; i++) {
  const h = f.cache.acquire(
   String(i),
   owner(),
   async () => '',
   blob,
   () => true
  );
  handles.push(h);
  await tick();
  h.update(false);
  f.time(i + 1);
 }
 assert.equal(f.revoked.length, 1);
 assert.equal(f.revoked[0], 'blob:1');
 for (const h of handles) h.release();
 f.cache.clear();
 const g = fixture();
 const a = g.cache.acquire(
  'a',
  owner(),
  async () => '',
  () => ({size: 32 * 1024 * 1024}),
  () => true
 );
 await tick();
 a.update(false);
 const b = g.cache.acquire(
  'b',
  owner(),
  async () => '',
  () => ({size: 33 * 1024 * 1024}),
  () => true
 );
 await tick();
 assert.deepEqual(g.revoked, ['blob:1']);
 a.release();
 b.release();
 g.cache.clear();
});

test('offscreen placeholders do not evict loaded previews on a return scroll', async () => {
 const f = fixture({entries: 2});
 let loads = 0;
 const open = (id, active) =>
  f.cache.acquire(
   id,
   {...owner(), active},
   async () => ++loads,
   blob,
   () => true
  );
 const seen = open('seen', true);
 await tick();
 seen.update(false);
 const placeholders = Array.from({length: 5}, (_, index) => open(String(index), false));
 seen.update(true);
 await tick();
 for (const handle of [seen, ...placeholders]) handle.release();
 f.cache.clear();
 assert.equal(loads, 1);
});

test('scrolling away during a download retains its result for the mounted row', async () => {
 const f = fixture();
 let finish,
  loads = 0;
 const handle = f.cache.acquire(
  'slow',
  owner(),
  () => {
   loads++;
   return new Promise(resolve => {
    finish = resolve;
   });
  },
  blob,
  () => true
 );
 handle.update(false);
 finish('file');
 await tick();
 handle.update(true);
 const count = loads;
 handle.release();
 f.cache.clear();
 assert.equal(count, 1);
});

test('decoded image dimensions survive URL release until the account or cache is reset', async () => {
 const {cache} = fixture();
 let valid = true;
 const lease = cache.acquire(
  'photo',
  owner(),
  async () => '',
  blob,
  () => valid
 );
 await tick();
 const size = {width: 960, height: 300};
 cache.rememberImageSize('photo', 'blob:stale', size);
 cache.rememberImageSize('photo', 'blob:1', {width: 0, height: 300});
 assert.equal(cache.imageSize('photo'), undefined);
 valid = false;
 cache.rememberImageSize('photo', 'blob:1', size);
 assert.equal(cache.imageSize('photo'), undefined);
 valid = true;
 cache.rememberImageSize('photo', 'blob:1', size);
 lease.release();
 assert.deepEqual(cache.imageSize('photo'), size);
 assert.equal(cache.imageSize('other-scope/photo'), undefined);
 cache.clear();
 cache.rememberImageSize('photo', 'blob:1', size);
 assert.equal(cache.imageSize('photo'), undefined);
});

test('cancel aborts only the final interested image owner, preserves other transfers and permits retry', async () => {
 const f = fixture();
 const requests = [];
 const calls = new Map();
 const load =
  key =>
  ({signal, onProgress}) => {
   calls.set(key, (calls.get(key) ?? 0) + 1);
   return new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    requests.push({key, signal, onProgress, resolve});
   });
  };
 const a = owner(),
  b = owner(),
  c = owner();
 const events = [];
 b.notifyProgress = progress => events.push(progress);
 const first = f.cache.acquire('a', a, load('a'), blob, () => true);
 const shared = f.cache.acquire('a', b, load('a'), blob, () => true);
 const other = f.cache.acquire('b', c, load('b'), blob, () => true);
 assert.equal(calls.get('a'), 1);
 assert.deepEqual(events, [{received: 0}]);
 requests[0].onProgress({received: 5, total: 10});
 assert.deepEqual(events.at(-1), {received: 5, total: 10});
 first.cancel();
 assert.equal(requests[0].signal.aborted, false, 'shared image remains for its second owner');
 shared.cancel();
 assert.equal(requests[0].signal.aborted, true);
 assert.equal(requests[1].signal.aborted, false, 'unrelated image stays active');
 await tick();
 assert.deepEqual(a.values, []);
 assert.deepEqual(b.values, []);
 requests[1].resolve('');
 await tick();
 assert.equal(c.values.at(-1)[0], 'blob:1');
 const retryOwner = owner();
 const retry = f.cache.acquire('a', retryOwner, load('a'), blob, () => true);
 assert.equal(calls.get('a'), 2);
 requests[2].resolve('');
 await tick();
 assert.equal(retryOwner.values.at(-1)[0], 'blob:2');
 retry.release();
 other.release();
 f.cache.clear();
});

test('clearing preview scope aborts current transfers and ignores late progress and bytes', async () => {
 const f = fixture();
 const o = owner();
 const events = [];
 o.notifyProgress = progress => events.push(progress);
 let report, resolve, signal;
 const lease = f.cache.acquire(
  'before-account-change',
  o,
  transfer => {
   signal = transfer.signal;
   report = transfer.onProgress;
   return new Promise(done => {
    resolve = done;
   });
  },
  blob,
  () => true
 );
 f.cache.clear();
 assert.equal(signal.aborted, true);
 report({received: 9, total: 10});
 resolve('');
 await tick();
 assert.equal(f.created(), 0);
 assert.deepEqual(events.filter(Boolean), [{received: 0}]);
 lease.release();
});
