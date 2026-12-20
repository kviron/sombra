import test from 'node:test';
import assert from 'node:assert/strict';
import {mergeCompletedWorkshopItem, recordCompletedWorkshopItem, forgetObservedWorkshopItems, overlayCompletedWorkshopItems} from './workshop-installed.ts';

test('installed view overlays a local completion until a native scan catches up', () => {
 const playable = {id: '47', importKind: 'video'};
 const poster = {id: '47', importKind: 'preview'};
 const other = {id: '21', importKind: 'image'};
 const delayed = {folder: 'Steam', items: [poster, other], limited: false};
 assert.deepEqual(mergeCompletedWorkshopItem(null, playable).items, [playable]);
 assert.deepEqual(mergeCompletedWorkshopItem(delayed, playable).items, [playable, other]);
 assert.deepEqual(delayed.items, [poster, other]);
 assert.equal(mergeCompletedWorkshopItem(delayed), delayed);
 assert.equal(mergeCompletedWorkshopItem(delayed, {id: '21', importKind: 'preview'}), delayed);
});

test('completion A remains through start B and deliberately stale scans, then native adoption evicts only A', () => {
 const a = {id: '47', title: 'A', kind: 'video', importKind: 'video'};
 const b = {id: '48', title: 'B', kind: 'video', importKind: 'video'};
 const delayed = {folder: 'Steam', items: [{...a, importKind: 'preview'}], limited: false};
 const pending = recordCompletedWorkshopItem(recordCompletedWorkshopItem([], a), b);
 assert.deepEqual(overlayCompletedWorkshopItems(delayed, pending).items, [a, b]);
 assert.equal(forgetObservedWorkshopItems(pending, delayed), pending);
 assert.deepEqual(forgetObservedWorkshopItems(pending, {...delayed, items: [a]}), [b]);
 assert.deepEqual(overlayCompletedWorkshopItems(delayed, []).items, delayed.items);
});
