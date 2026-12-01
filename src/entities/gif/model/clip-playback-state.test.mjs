import test from 'node:test';
import assert from 'node:assert/strict';
import {createClipPlayback, CLIPS_MUTED_KEY} from './clip-playback-state.ts';

test('clips start muted, and a sound change reaches every clip and persists', () => {
 const values = new Map();
 const store = createClipPlayback({
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value)
 });
 const observed = [];
 const stop1 = store.subscribe(() => observed.push(['first', store.getSnapshot().muted]));
 const stop2 = store.subscribe(() => observed.push(['second', store.getSnapshot().muted]));
 assert.equal(store.getSnapshot().muted, true);
 store.toggleMuted();
 assert.deepEqual(observed, [
  ['first', false],
  ['second', false]
 ]);
 assert.equal(values.get(CLIPS_MUTED_KEY), 'false');
 assert.equal(createClipPlayback({getItem: key => values.get(key), setItem() {}}).getSnapshot().muted, false);
 stop1();
 stop2();
});

test('only the current clip plays, leaving an older clip cannot stop the new one', () => {
 const store = createClipPlayback();
 store.activate('first');
 store.activate('second');
 store.deactivate('first');
 assert.equal(store.getSnapshot().active, 'second');
 store.deactivate('second');
 assert.equal(store.getSnapshot().active, null);
});

test('sound sync from another window preserves the active clip without echoing storage writes', () => {
 let writes = 0;
 const store = createClipPlayback({
  getItem: () => null,
  setItem() {
   writes++;
  }
 });
 store.activate('hovered');
 store.syncMuted('false');
 assert.deepEqual(store.getSnapshot(), {muted: false, active: 'hovered'});
 assert.equal(writes, 0);
 store.syncMuted(null);
 assert.equal(store.getSnapshot().muted, true);
});

test('unavailable storage does not prevent playback or global mute changes', () => {
 const store = createClipPlayback({
  getItem() {
   throw Error('denied');
  },
  setItem() {
   throw Error('denied');
  }
 });
 store.activate('clip');
 store.toggleMuted();
 assert.deepEqual(store.getSnapshot(), {muted: false, active: 'clip'});
});

test('a remounted clip refreshes sound changes missed while no clips were mounted', () => {
 let saved = 'false';
 const store = createClipPlayback({
  getItem: () => saved,
  setItem: (_, value) => {
   saved = value;
  }
 });
 store.activate('visible');
 saved = 'true';
 store.refreshMuted();
 assert.deepEqual(store.getSnapshot(), {muted: true, active: 'visible'});
 const memoryOnly = createClipPlayback();
 memoryOnly.toggleMuted();
 memoryOnly.refreshMuted();
 assert.equal(memoryOnly.getSnapshot().muted, false);
});
