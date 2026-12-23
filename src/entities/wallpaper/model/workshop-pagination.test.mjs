import {test} from 'node:test';
import assert from 'node:assert/strict';
import {changeWorkshopSelection, failWorkshopPage, mergeWorkshopPage, workshopQueryKey} from './workshop-pagination.ts';

const row = id => ({id: String(id), title: 'Wallpaper ' + id, tags: [], previewUrl: null});
const key = 'query';
test('all pages remain visible beyond 96 and 120, including duplicate item IDs', () => {
 let pages, requested;
 for (let page = 0; page < 7; page++) {
  const items = Array.from({length: 24}, (_, i) => row(24 * page + i));
  if (page === 5) items[0] = row(0);
  const nextCursor = page === 6 ? null : 'cursor-' + page;
  pages = mergeWorkshopPage(pages, key, requested, 0, {items, nextCursor});
  assert.equal(pages.items.length, 24 * (page + 1) - (page >= 5 ? 1 : 0));
  assert.equal(pages.cursor, nextCursor ?? undefined);
  assert.equal(pages.error, undefined);
  requested = pages.cursor;
 }
 assert.equal(pages.items.length, 167);
 assert.equal(pages.cursor, undefined);
});
test('empty first and later filtered pages preserve valid cursor without automatically fetching', () => {
 let pages = mergeWorkshopPage(undefined, key, undefined, 0, {items: [], nextCursor: 'a'});
 assert.deepEqual(pages.items, []);
 assert.equal(pages.cursor, 'a');
 pages = mergeWorkshopPage(pages, key, 'a', 0, {items: [row(1)], nextCursor: 'b'});
 pages = mergeWorkshopPage(pages, key, 'b', 0, {items: [], nextCursor: 'c'});
 assert.equal(pages.items.length, 1);
 assert.equal(pages.cursor, 'c');
});
test('repeated or cyclic cursor becomes an explicit manual retry, not an infinite wait/auto loop', () => {
 let pages = mergeWorkshopPage(undefined, key, undefined, 0, {items: [row(1)], nextCursor: 'a'});
 pages = mergeWorkshopPage(pages, key, 'a', 0, {items: [row(2)], nextCursor: 'b'});
 pages = mergeWorkshopPage(pages, key, 'b', 0, {items: [row(3)], nextCursor: 'a'});
 assert.equal(pages.cursor, 'b');
 assert.match(pages.error, /Steam/);
 assert.equal(pages.items.length, 3);
 pages = mergeWorkshopPage(pages, key, 'b', 1, {items: [row(3)], nextCursor: 'c'});
 assert.equal(pages.cursor, 'c');
 assert.equal(pages.error, undefined);
 assert.equal(pages.items.length, 3);
 pages = mergeWorkshopPage(pages, key, 'c', 1, {items: [], nextCursor: 'c'});
 assert.match(pages.error, /Steam/);
 assert.equal(pages.cursor, 'c');
});
test('transient error retains items and failed cursor; retry succeeds with same cursor', () => {
 const first = mergeWorkshopPage(undefined, key, undefined, 0, {items: [row(1)], nextCursor: 'a'});
 const failed = failWorkshopPage(first, key, 'a', 0, 'timeout');
 assert.equal(failed.cursor, 'a');
 assert.equal(failed.error, 'timeout');
 assert.deepEqual(failed.items, [row(1)]);
 assert.equal(failed.seen.has('a'), false);
 const success = mergeWorkshopPage(failed, key, 'a', 1, {items: [row(2)], nextCursor: null});
 assert.deepEqual(success.items, [row(1), row(2)]);
 assert.equal(success.error, undefined);
 assert.equal(success.attempt, 1);
 const firstFail = failWorkshopPage(undefined, key, undefined, 0, 'timeout', [row(99)]);
 assert.deepEqual(firstFail.items, [row(99)]);
 assert.equal(firstFail.cursor, undefined);
 assert.equal(firstFail.error, 'timeout');
});
test('A→B→A selection has distinct page generations for query, kind and sort', () => {
 const start = {value: 'A', revision: 0};
 for (let index = 0; index < 3; index++) {
  const fields = [start, start, start];
  const initial = workshopQueryKey(...fields, 0, 'scope', true);
  fields[index] = changeWorkshopSelection(fields[index], 'B');
  assert.notEqual(workshopQueryKey(...fields, 0, 'scope', true), initial);
  fields[index] = changeWorkshopSelection(fields[index], 'A');
  assert.notEqual(workshopQueryKey(...fields, 0, 'scope', true), initial);
  assert.equal(changeWorkshopSelection(fields[index], 'A'), fields[index]);
 }
 const initial = workshopQueryKey(start, start, start, 0, 'scope', true);
 assert.notEqual(initial, workshopQueryKey(start, start, start, 1, 'scope', true));
 assert.notEqual(initial, workshopQueryKey(start, start, start, 0, 'other', true));
 assert.notEqual(initial, workshopQueryKey(start, start, start, 0, 'scope', false));
});
