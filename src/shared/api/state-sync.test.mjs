import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStateSync} from './state-sync.ts';

const settle = async () => {
 for (let i = 0; i < 12; i++) await Promise.resolve();
};
function fixture(t, refresh = async () => {}) {
 t.mock.timers.enable({apis: ['setTimeout']});
 const handlers = [],
  stopped = [];
 let loads = 0;
 const sync = createStateSync({
  refresh: async () => {
   loads++;
   await refresh();
  },
  connect: async handler => {
   const index = handlers.push(handler) - 1;
   return () => stopped.push(index);
  },
  unauthorized() {}
 });
 return {sync, handlers, stopped, loads: () => loads};
}

test('one initial snapshot and one ready snapshot, no polling during healthy idle; bursts coalesce', async t => {
 const f = fixture(t);
 await settle();
 assert.equal(f.loads(), 1);
 f.handlers[0]({kind: 'connected'});
 await settle();
 assert.equal(f.loads(), 2);
 t.mock.timers.tick(120_000);
 await settle();
 assert.equal(f.loads(), 2);
 f.handlers[0]({kind: 'changed'});
 f.handlers[0]({kind: 'changed'});
 await settle();
 assert.equal(f.loads(), 3);
 f.sync.stop();
});

test('a change during snapshot fetch causes another fetch after it finishes', async t => {
 let release;
 const f = fixture(
  t,
  () =>
   new Promise(resolve => {
    release = resolve;
   })
 );
 await settle();
 f.handlers[0]({kind: 'connected'});
 release();
 await settle();
 assert.equal(f.loads(), 2);
 f.handlers[0]({kind: 'changed'});
 release();
 await settle();
 assert.equal(f.loads(), 3);
 f.sync.stop();
 release();
});

test('disconnect retries, reconnect refreshes, stopped callbacks never revive work', async t => {
 const f = fixture(t);
 await settle();
 const old = f.handlers[0];
 old({kind: 'connected'});
 await settle();
 old({kind: 'disconnected'});
 await settle();
 assert.deepEqual(f.stopped, [0]);
 t.mock.timers.tick(1000);
 await settle();
 assert.equal(f.handlers.length, 2);
 old({kind: 'connected'});
 await settle();
 assert.equal(f.loads(), 2);
 f.handlers[1]({kind: 'connected'});
 await settle();
 assert.equal(f.loads(), 3);
 f.sync.stop();
 f.handlers[1]({kind: 'changed'});
 t.mock.timers.tick(120_000);
 await settle();
 assert.equal(f.loads(), 3);
 assert.deepEqual(f.stopped, [0, 1]);
});

test('old server falls back to polling without repeatedly reopening unsupported SSE', async t => {
 const f = fixture(t);
 await settle();
 f.handlers[0]({kind: 'unsupported'});
 await settle();
 t.mock.timers.tick(2000);
 await settle();
 assert.equal(f.loads(), 2);
 assert.equal(f.handlers.length, 1);
 f.sync.stop();
});

test('unauthorized stops timers, closes transport and invalidates the session once', async t => {
 t.mock.timers.enable({apis: ['setTimeout']});
 let handler,
  invalidated = 0,
  closed = 0;
 const sync = createStateSync({
  refresh: async () => {},
  connect: async cb => {
   handler = cb;
   return () => {
    closed++;
   };
  },
  unauthorized: () => {
   invalidated++;
  }
 });
 await settle();
 handler({kind: 'unauthorized'});
 await settle();
 t.mock.timers.tick(120_000);
 await settle();
 handler({kind: 'unauthorized'});
 assert.equal(invalidated, 1);
 assert.equal(closed, 1);
 sync.stop();
});

test('transport that resolves after stop is immediately disposed', async () => {
 let finish,
  closed = 0;
 const sync = createStateSync({
  refresh: async () => {},
  connect: () =>
   new Promise(resolve => {
    finish = resolve;
   }),
  unauthorized() {}
 });
 sync.stop();
 finish(() => {
  closed++;
 });
 await settle();
 assert.equal(closed, 1);
});

test('repeated connection failures do not postpone fallback snapshot polling', async t => {
 const f = fixture(t);
 await settle();
 f.handlers[0]({kind: 'disconnected'});
 for (const delay of [1000, 2000, 4000]) {
  t.mock.timers.tick(delay);
  await settle();
  f.handlers.at(-1)({kind: 'disconnected'});
 }
 t.mock.timers.tick(3000);
 await settle();
 assert.equal(f.loads(), 2);
 f.sync.stop();
});

test('snapshot failure retries even while SSE remains healthy and idle', async t => {
 let fail = false;
 const f = fixture(t, async () => {
  if (fail) throw Error('temporary timeout');
 });
 await settle();
 f.handlers[0]({kind: 'connected'});
 await settle();
 fail = true;
 f.handlers[0]({kind: 'changed'});
 await settle();
 assert.equal(f.loads(), 3);
 fail = false;
 t.mock.timers.tick(2000);
 await settle();
 assert.equal(f.loads(), 4);
 assert.equal(f.handlers.length, 1);
 t.mock.timers.tick(120_000);
 await settle();
 assert.equal(f.loads(), 4);
 f.sync.stop();
});

test('queued unauthorized event from an earlier session epoch cannot invalidate the new account', async t => {
 t.mock.timers.enable({apis: ['setTimeout']});
 let epoch = 0,
  invalidated = 0,
  closed = 0,
  handler;
 const ownedEpoch = epoch;
 const sync = createStateSync({
  refresh: async () => {},
  isCurrent: () => epoch === ownedEpoch,
  connect: async cb => {
   handler = cb;
   return () => {
    closed++;
   };
  },
  unauthorized: () => {
   invalidated++;
  }
 });
 await settle();
 epoch++;
 handler({kind: 'unauthorized'});
 await settle();
 t.mock.timers.tick(120_000);
 await settle();
 assert.equal(invalidated, 0);
 assert.equal(closed, 1);
 sync.stop();
});

test('voice invalidate bypasses chat refresh and reconnect wakes only current account', async t => {
 t.mock.timers.enable({apis: ['setTimeout']});
 let epoch = 0,
  wakes = 0,
  loads = 0;
 const handlers = [];
 const sync = createStateSync({
  refresh: async () => {
   loads++;
  },
  connect: async cb => {
   handlers.push(cb);
   return () => {};
  },
  unauthorized() {},
  voiceInvalidated: () => {
   wakes++;
  },
  isCurrent: () => epoch === 0
 });
 await settle();
 const first = handlers[0];
 first({kind: 'voice-invalidate'});
 assert.equal(wakes, 0);
 first({kind: 'connected'});
 await settle();
 assert.equal(wakes, 1);
 assert.equal(loads, 2);
 first({kind: 'voice-invalidate'});
 await settle();
 assert.equal(wakes, 2);
 assert.equal(loads, 2);
 first({kind: 'disconnected'});
 t.mock.timers.tick(1000);
 await settle();
 first({kind: 'voice-invalidate'});
 assert.equal(wakes, 2);
 handlers[1]({kind: 'connected'});
 await settle();
 assert.equal(wakes, 3);
 epoch++;
 handlers[1]({kind: 'voice-invalidate'});
 assert.equal(wakes, 3);
 sync.stop();
});
