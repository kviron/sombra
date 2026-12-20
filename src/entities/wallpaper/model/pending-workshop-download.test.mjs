import {test} from 'node:test';
import assert from 'node:assert/strict';
import {watchWorkshopDownload} from './pending-workshop-download.ts';

const steps = async () => {
 for (let i = 0; i < 10; i += 1) await Promise.resolve();
};
const One = '12345';
const Two = '23456';
function setup(scan = async () => false) {
 let time = 0;
 let front = true;
 let next = 0;
 const queue = new Map();
 const calls = [];
 const watch = watchWorkshopDownload({
  foreground: () => front,
  scan: (id, signal) => {
   calls.push({id, signal});
   return scan(id, signal);
  },
  now: () => time,
  later: (callback, delay) => {
   const id = ++next;
   queue.set(id, {at: time + delay, callback});
   return id;
  },
  unschedule: id => queue.delete(id)
 });
 async function tick(delay = 0) {
  const end = time + delay;
  for (;;) {
   const found = [...queue].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
   if (!found) break;
   const [id, event] = found;
   queue.delete(id);
   time = event.at;
   event.callback();
   await steps();
  }
  time = end;
  await steps();
 }
 return {
  watch,
  calls,
  tick,
  queue,
  away: () => {
   front = false;
   watch.leave();
  },
  back: () => {
   front = true;
   watch.enter();
  }
 };
}
const open = async () => {};

test('waits for actual return after opening Steam, then only checks the clicked ID once found', async () => {
 const ctx = setup(async id => id === One);
 await ctx.watch.handoff(One, open);
 await ctx.tick(10_000);
 assert.equal(ctx.calls.length, 0);
 ctx.away();
 await ctx.tick(10_000);
 assert.equal(ctx.calls.length, 0);
 ctx.back();
 await ctx.tick(60_000);
 assert.deepEqual(
  ctx.calls.map(call => call.id),
  [One]
 );
 assert.equal(ctx.queue.size, 0);
});

test('same pending ID launches once; a different ID replaces it', async () => {
 const ctx = setup(async () => true);
 let opens = 0;
 const launch = async () => {
  opens += 1;
 };
 await Promise.all([ctx.watch.handoff(One, launch), ctx.watch.handoff(One, launch)]);
 assert.equal(opens, 1);
 await ctx.watch.handoff(Two, launch);
 ctx.away();
 ctx.back();
 await ctx.tick();
 assert.deepEqual(
  ctx.calls.map(call => call.id),
  [Two]
 );
 assert.equal(opens, 2);
});

test('never overlaps checks and aborts their stale reply on hide', async () => {
 let finish;
 const ctx = setup(
  () =>
   new Promise(resolve => {
    finish = resolve;
   })
 );
 await ctx.watch.handoff(One, open);
 ctx.away();
 ctx.back();
 await ctx.tick();
 assert.equal(ctx.calls.length, 1);
 ctx.away();
 ctx.back();
 await ctx.tick(12_000);
 assert.equal(ctx.calls.length, 1);
 assert.equal(ctx.calls[0].signal.aborted, true);
 finish(true);
 await steps();
 await ctx.tick(4_000);
 assert.equal(ctx.calls.length, 2);
 ctx.watch.dispose();
 assert.equal(ctx.calls[1].signal.aborted, true);
});

test('does not open or scan invalid IDs; failed handoff clears all work', async () => {
 const ctx = setup();
 let opened = false;
 await assert.rejects(
  ctx.watch.handoff('../fixture', async () => {
   opened = true;
  })
 );
 await assert.rejects(
  ctx.watch.handoff(One, async () => {
   throw new Error('fixture failed');
  })
 );
 ctx.away();
 ctx.back();
 await ctx.tick(350_000);
 assert.equal(opened, false);
 assert.equal(ctx.calls.length, 0);
 assert.equal(ctx.queue.size, 0);
});

test('polling is bounded with no match', async () => {
 const ctx = setup();
 await ctx.watch.handoff(One, open);
 ctx.away();
 ctx.back();
 await ctx.tick(60_000);
 assert.equal(ctx.calls.length, 6);
 assert.equal(ctx.queue.size, 0);
});

test('pending handoff expires without checking a hidden catalog', async () => {
 const ctx = setup();
 await ctx.watch.handoff(One, open);
 ctx.away();
 await ctx.tick(350_000);
 ctx.back();
 await ctx.tick();
 assert.equal(ctx.calls.length, 0);
});

test('closing the catalog clears timers and aborts in-flight native scan result', async () => {
 let finish;
 const ctx = setup(
  () =>
   new Promise(resolve => {
    finish = resolve;
   })
 );
 await ctx.watch.handoff(One, open);
 ctx.away();
 ctx.back();
 await ctx.tick();
 ctx.watch.dispose();
 assert.equal(ctx.calls[0].signal.aborted, true);
 finish(true);
 await ctx.tick(30_000);
 assert.equal(ctx.calls.length, 1);
 assert.equal(ctx.queue.size, 0);
});

test('scan errors clear pending work without retry spam', async () => {
 const ctx = setup(async () => {
  throw new Error('fixture disk error');
 });
 await ctx.watch.handoff(One, open);
 ctx.away();
 ctx.back();
 await ctx.tick(60_000);
 assert.equal(ctx.calls.length, 1);
 assert.equal(ctx.queue.size, 0);
});
