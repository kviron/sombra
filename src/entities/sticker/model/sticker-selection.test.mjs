import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createStickerSelectionModel, stickerContextSelection} from './sticker-selection.ts';

const order = ['a', 'b', 'c', 'd', 'e'];

test('context actions use the selection only when the clicked sticker is part of it', () => {
 assert.deepEqual(stickerContextSelection('a', ['a', 'b']), ['a', 'b']);
 assert.deepEqual(stickerContextSelection('c', ['a', 'b']), ['c']);
});

test('Ctrl toggles one sticker and a plain click replaces the selection', () => {
 const model = createStickerSelectionModel();
 model.select('a', order, false, false);
 model.select('c', order, false, true);
 assert.deepEqual(model.store.getState().selected, new Set(['a', 'c']));
 model.select('a', order, false, true);
 assert.deepEqual(model.store.getState().selected, new Set(['c']));
 model.select('d', order, false, false);
 assert.deepEqual(model.store.getState().selected, new Set(['d']));
});

test('Shift extends in either direction from a stable anchor and Ctrl+Shift adds the range', () => {
 const model = createStickerSelectionModel();
 model.select('e', order, false, false);
 model.select('b', order, false, true);
 model.select('d', order, true, true);
 assert.deepEqual(model.store.getState().selected, new Set(['b', 'c', 'd', 'e']));
 model.select('a', order, true, false);
 assert.deepEqual(model.store.getState().selected, new Set(['a', 'b']));
});

test('removing an anchor or clearing the selection resets the range', () => {
 const model = createStickerSelectionModel();
 model.select('a', order, false, false);
 model.mark(['a'], false);
 model.select('c', order, true, false);
 assert.deepEqual(model.store.getState().selected, new Set(['c']));
 model.clear();
 assert.deepEqual(model.store.getState(), {selected: new Set(), anchor: undefined});
});
