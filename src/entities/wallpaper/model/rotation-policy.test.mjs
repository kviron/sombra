import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 defaultRotation,
 eligibleRotation,
 nextRotation,
 parseRotation,
 startRotationTimer,
 stepRotation
} from './rotation-policy.ts';

const row = id => ({id, rotationKey: id.repeat(64)});
const list = ['1', '2', '3'].map(row);
const entries = list.map(({id, rotationKey: key}) => ({id, key}));

test('signed-in persisted rotation restores only recognized options and ordered copy bindings', () => {
 assert.deepEqual(parseRotation('{}'), defaultRotation);
 assert.deepEqual(parseRotation(JSON.stringify({enabled: true, interval: 5, mode: 'shuffle', entries})), {
  enabled: true,
  interval: 5,
  mode: 'shuffle',
  entries
 });
 assert.deepEqual(
  parseRotation(
   JSON.stringify({
    enabled: 'yes',
    interval: 3,
    mode: 'remote',
    entries: [entries[1], entries[0], entries[1], {id: '3', key: '../source'}]
   })
  ),
  {...defaultRotation, entries: [entries[1], entries[0]]}
 );
});

test('eligibility excludes removed, preview and same-ID source replacements', () => {
 assert.deepEqual(eligibleRotation(entries, [list[0], {id: '2', rotationKey: '4'.repeat(64)}, {id: '3'}]), [list[0]]);
 assert.equal(nextRotation([list[0]], 'cycle'), undefined);
});

test('cycle honors order/current and shuffle never repeats the active copy', () => {
 assert.equal(nextRotation(list, 'cycle')?.id, '1');
 assert.equal(nextRotation(list, 'cycle', undefined, '2')?.id, '3');
 assert.equal(nextRotation(list, 'cycle', '3', '3')?.id, '1');
 assert.equal(nextRotation(list, 'cycle', '3', '1')?.id, '2');
 assert.equal(nextRotation(list, 'shuffle', '2', '1', () => 0)?.id, '3');
 assert.equal(nextRotation(list.slice(0, 2), 'shuffle', '2', '1', () => 0)?.id, '2');
});

test('one fake timer, no overlap, no missed interval replay, cleanup aborts pending tick', async () => {
 let queued;
 let requestedDelay;
 let count = 0;
 let resolve;
 let signal;
 const stop = startRotationTimer(
  300_000,
  {
   set(tick, ms) {
    assert.equal(queued, undefined);
    requestedDelay = ms;
    queued = tick;
   },
   clear() {
    queued = undefined;
   }
  },
  current => {
   count++;
   signal = current;
   return new Promise(done => {
    resolve = done;
   });
  }
 );
 const advance = () => {
  const task = queued;
  queued = undefined;
  task();
 };
 assert.equal(requestedDelay, 300_000);
 advance();
 assert.equal(count, 1);
 assert.equal(queued, undefined);
 resolve();
 await new Promise(done => setImmediate(done));
 assert.equal(requestedDelay, 300_000);
 advance();
 assert.equal(count, 2);
 stop();
 assert.equal(signal.aborted, true);
 resolve();
 await new Promise(done => setImmediate(done));
 assert.equal(queued, undefined);
});

test('manual steps wrap in queue order and require two eligible items', () => {
 assert.equal(stepRotation(list, '1', -1)?.id, '3');
 assert.equal(stepRotation(list, '3', 1)?.id, '1');
 assert.equal(stepRotation(list, undefined, -1)?.id, '3');
 assert.equal(stepRotation(list.slice(0, 1), '1', 1), undefined);
});

test('manual step replaces the timer, cannot overlap, and works while automatic timer is paused', async () => {
 let queued;
 let release;
 const steps = [];
 const clock = {
  set(fn) {
   queued = fn;
  },
  clear() {
   queued = undefined;
  }
 };
 const tick = (signal, direction) =>
  new Promise(resolve => {
   steps.push([signal, direction]);
   release = resolve;
  });
 const active = startRotationTimer(1, clock, tick);
 assert.ok(queued);
 assert.equal(active.step(-1), true);
 assert.equal(active.step(1), false);
 assert.equal(queued, undefined);
 release();
 await new Promise(resolve => setImmediate(resolve));
 assert.ok(queued);
 active();
 assert.equal(active.step(1), false);
 assert.equal(steps[0][0].aborted, true);
 const paused = startRotationTimer(1, clock, tick, false, false);
 assert.equal(queued, undefined);
 assert.equal(paused.step(1), true);
 assert.equal(steps[1][1], 1);
 release();
 await new Promise(resolve => setImmediate(resolve));
 assert.equal(queued, undefined);
 paused();
});
