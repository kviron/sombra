import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultRotation, eligibleRotation, nextRotation, parseRotation, startRotationTimer} from './rotation-policy.ts';

const row = id => ({id, rotationKey: id.repeat(64)});
const list = ['1', '2', '3'].map(row);
const entries = list.map(({id, rotationKey: key}) => ({id, key}));

test('signed-in persisted rotation restores only recognized options and ordered copy bindings', () => {
 assert.deepEqual(parseRotation('{}'), defaultRotation);
 assert.deepEqual(parseRotation(JSON.stringify({enabled: true, interval: 5, mode: 'shuffle', entries})),
  {enabled: true, interval: 5, mode: 'shuffle', entries});
 assert.deepEqual(parseRotation(JSON.stringify({enabled: 'yes', interval: 3, mode: 'remote', entries: [
  entries[1], entries[0], entries[1], {id: '3', key: '../source'}
 ]})), {...defaultRotation, entries: [entries[1], entries[0]]});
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
 const stop = startRotationTimer(300_000, {
  set(tick, ms) {assert.equal(queued, undefined); requestedDelay = ms; queued = tick;},
  clear() {queued = undefined;}
 }, current => {
  count++;
  signal = current;
  return new Promise(done => {resolve = done;});
 });
 const advance = () => { const task = queued; queued = undefined; task(); };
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
