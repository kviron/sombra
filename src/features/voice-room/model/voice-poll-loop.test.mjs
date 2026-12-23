import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createVoicePollLoop} from './voice-poll-loop.ts';

const settle = async () => {
 for (let i = 0; i < 8; i++) await Promise.resolve();
};
function fixture(t) {
 t.mock.timers.enable({apis: ['setTimeout', 'Date']});
 let requests = 0,
  release,
  current = true,
  backoff = 0;
 const loop = createVoicePollLoop({
  poll: () => {
   requests++;
   return new Promise(resolve => {
    release = resolve;
   });
  },
  interval: normal => Math.max(normal, backoff),
  normal: () => 700,
  isCurrent: () => current,
  now: Date.now
 });
 loop.start();
 return {
  loop,
  requests: () => requests,
  async complete() {
   release();
   await settle();
  },
  async tick(ms) {
   t.mock.timers.tick(ms);
   await settle();
  },
  backoff(ms) {
   backoff = ms;
  },
  invalidate() {
   current = false;
  }
 };
}

test('voice wakes batch into one authoritative poll, including bursts during the in-flight response', async t => {
 const f = fixture(t);
 assert.equal(f.requests(), 1);
 for (let i = 0; i < 100; i++) f.loop.wake();
 await f.tick(300);
 assert.equal(f.requests(), 1);
 await f.complete();
 await f.tick(49);
 assert.equal(f.requests(), 1);
 await f.tick(1);
 assert.equal(f.requests(), 2);
 await f.complete();
 f.loop.wake();
 await f.tick(50);
 assert.equal(f.requests(), 3);
 await f.complete();
 await f.tick(699);
 assert.equal(f.requests(), 3);
 await f.tick(1);
 assert.equal(f.requests(), 4);
 f.loop.stop();
 await f.complete();
});

test('quiet or lost event falls back to regular polling', async t => {
 const f = fixture(t);
 await f.complete();
 await f.tick(700);
 assert.equal(f.requests(), 2);
 f.loop.stop();
 await f.complete();
});

test('wake cannot bypass network retry delay, even during in-flight failure', async t => {
 const f = fixture(t);
 f.loop.wake();
 f.backoff(1000);
 await f.complete();
 f.loop.wake();
 await f.tick(999);
 assert.equal(f.requests(), 1);
 f.loop.wake();
 await f.tick(1);
 assert.equal(f.requests(), 2);
 f.backoff(0);
 await f.complete();
 f.loop.wake();
 await f.tick(50);
 assert.equal(f.requests(), 3);
 f.loop.stop();
 await f.complete();
});

test('hangup or account switch cancels queued poll and does not restart after late responses', async t => {
 const f = fixture(t);
 f.loop.wake();
 f.loop.stop();
 f.loop.wake();
 await f.complete();
 await f.tick(2000);
 assert.equal(f.requests(), 1);
});

test('account change rejects stale wake and late completion', async t => {
 const f = fixture(t);
 f.loop.wake();
 f.invalidate();
 f.loop.wake();
 await f.complete();
 await f.tick(2000);
 assert.equal(f.requests(), 1);
});
