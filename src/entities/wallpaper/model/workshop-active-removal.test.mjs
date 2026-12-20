import assert from 'node:assert/strict';
import test from 'node:test';
import {removeWorkshopCopy} from './workshop-active-removal.ts';

const id = '1'.repeat(32);
const selected = JSON.stringify({mode: 'custom', asset: {source: 'desktop', id, mime: 'video/webm', workshopId: '37'}});
function fixture() {
 let current = selected;
 let intent = Symbol();
 const calls = [];
 const signals = new AbortController();
 const api = {
  current: () => current,
  intent: () => intent,
  async lookup() {return '37';},
  async clear() {calls.push('default'); current = null;},
  async prepare(item, asset) {assert.equal(item, '37'); assert.equal(asset, id); calls.push('prepare'); return 'ticket';},
  suspend(raw, asset) {
   assert.equal(raw, selected); assert.equal(asset, id); calls.push('suspend');
   return () => calls.push('resume');
  },
  async commit() {calls.push('commit'); return 'removed';},
  async release() {calls.push('release');},
  async removeInactive() {calls.push('inactive'); return 'removed';},
  async wait() {calls.push('wait');}
 };
 return {api, calls, signals, stage: () => {intent = Symbol();}, change: () => {current = JSON.stringify({mode: 'none'});}};
}

test('do not detach a selected wallpaper if native preflight refuses', async () => {
 const state = fixture();
 state.api.prepare = async () => {throw 'workshop-in-use';};
 await assert.rejects(removeWorkshopCopy('37', state.signals.signal, state.api), error => error === 'workshop-in-use');
 assert.equal(state.api.current(), selected);
 assert.deepEqual(state.calls, []);
});
test('failed commit restores the retained layer without overwriting selection', async () => {
 const state = fixture();
 state.api.commit = async () => {throw 'receipt-changed';};
 await assert.rejects(removeWorkshopCopy('37', state.signals.signal, state.api), error => error === 'receipt-changed');
 assert.equal(state.api.current(), selected);
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'resume', 'release']);
});
test('wait for selected media lease, then commit default only after native accepted', async () => {
 const state = fixture();
 const accepted = state.api.commit;
 let first = true;
 state.api.commit = async () => {
  if (!first) return accepted();
  first = false;
  assert.equal(state.api.current(), selected);
  throw 'workshop-in-use';
 };
 assert.deepEqual(await removeWorkshopCopy('37', state.signals.signal, state.api), {outcome: 'removed'});
 assert.equal(state.api.current(), null);
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'wait', 'commit', 'default', 'resume', 'release']);
});
test('do not overwrite another wallpaper chosen during the native commit', async () => {
 const state = fixture();
 const accepted = state.api.commit;
 state.api.commit = async () => {state.change(); return accepted();};
 await removeWorkshopCopy('37', state.signals.signal, state.api);
 assert.equal(JSON.parse(state.api.current()).mode, 'none');
 assert.equal(state.calls.includes('default'), false);
});
test('a late prepared plan after dismissal is released, never detached or committed', async () => {
 const state = fixture();
 state.api.prepare = async () => {state.signals.abort(); return 'ticket';};
 await assert.rejects(removeWorkshopCopy('37', state.signals.signal, state.api), {name: 'AbortError'});
 assert.equal(state.api.current(), selected);
 assert.deepEqual(state.calls, ['release']);
});

test('native success remains success if saving default fails; keep fallback and release plan', async () => {
 const state = fixture();
 state.api.clear = async () => {state.calls.push('default'); throw new Error('storage is unavailable');};
 assert.deepEqual(await removeWorkshopCopy('37', state.signals.signal, state.api), {outcome: 'removed', fallbackNotSaved: true});
 assert.equal(state.api.current(), selected, 'never pretend persistence succeeded');
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'commit', 'default', 'release']);
});

test('a later uncommitted scene intent is not canceled by an accepted native removal', async () => {
 const state = fixture();
 const accepted = state.api.commit;
 state.api.commit = async () => {state.stage(); return accepted();};
 assert.deepEqual(await removeWorkshopCopy('37', state.signals.signal, state.api), {outcome: 'removed'});
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'commit', 'release']);
 assert.equal(state.api.current(), selected, 'the staged new intent has not persisted yet');
});

test('abort releases a queued commit immediately and never clears another scope', async () => {
 const state = fixture();
 let rejectQueued;
 state.api.commit = () => new Promise((_resolve, reject) => {
  rejectQueued = reject;
  state.calls.push('queued');
 });
 state.api.release = async () => {
  state.calls.push('release');
  rejectQueued('canceled');
 };
 const applying = removeWorkshopCopy('37', state.signals.signal, state.api);
 await Promise.resolve();
 state.signals.abort();
 await assert.rejects(applying, error => error === 'canceled');
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'queued', 'release', 'resume']);
 assert.equal(state.api.current(), selected);
});

test('auth change after the irreversible boundary cannot write to the stale scope', async () => {
 const state = fixture();
 const accepted = state.api.commit;
 state.api.commit = async () => {
  const outcome = await accepted();
  state.signals.abort();
  return outcome;
 };
 assert.deepEqual(await removeWorkshopCopy('37', state.signals.signal, state.api), {outcome: 'removed'});
 assert.deepEqual(state.calls, ['prepare', 'suspend', 'commit', 'release']);
 assert.equal(state.api.current(), selected);
});
