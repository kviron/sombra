import assert from 'node:assert/strict';
import test from 'node:test';
import {INSTALLED_PAGE_SIZE, PAGE_SIZE, sortInstalledByAdded} from './catalog.ts';

test('installed has twelve per page, sorted by local addition, not Workshop publication or API order', () => {
 const baseline = Array.from({length: 13}, (_, index) => ({id: String(index + 1), title: 'Wallpaper', addedAt: index + 10}));
 const external = {id: '70', title: 'External', addedAt: 60, publishedFileBytes: 500};
 const managed = {id: '80', title: 'Managed', addedAt: 100};
 const untimed = {id: '90', title: 'Untimed', publishedAt: 1000};
 const source = [untimed, external, ...baseline, managed];
 const sorted = sortInstalledByAdded(source);
 assert.equal(INSTALLED_PAGE_SIZE, 12);
 assert.equal(PAGE_SIZE, 8);
 assert.deepEqual(sorted.slice(0, 3).map(item => item.id), ['80', '70', '13']);
 assert.equal(sorted[11].id, '4');
 assert.equal(sorted[12].id, '3');
 assert.equal(sorted.at(-1), untimed);
 assert.equal(source[0], untimed);
});

test('unknown, nonfinite or invalid dates yield a deterministic title/id order after dated rows', () => {
 const old = [{id:'8', title:'B', addedAt: -1}, {id:'9', title:'A', addedAt: Number.NaN}, {id:'2', title:'A'}];
 const dated = {id:'3', title:'C', addedAt: 1};
 assert.deepEqual(sortInstalledByAdded([...old, dated]).map(item => item.id), ['3', '2', '9', '8']);
 assert.deepEqual(sortInstalledByAdded([dated, ...old.reverse()]).map(item => item.id), ['3', '2', '9', '8']);
});
