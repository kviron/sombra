import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterCatalog, readFavorites, workshopBrowse} from './catalog.ts';

const items = [
 {id: '2345678917', title: 'Море', tags: ['Nature'], importKind: 'video'},
 {id: '3456789128', title: 'Вечер', tags: ['City'], importKind: 'preview'}
];
test('filters installed wallpaper type, title, tag and favorites', () => {
 assert.deepEqual(filterCatalog(items, 'МОРЕ', 'all', 'all'), [items[0]]);
 assert.deepEqual(filterCatalog(items, 'nature', 'video', 'Nature'), [items[0]]);
 assert.deepEqual(filterCatalog(items, '', 'all', 'all', new Set([items[1].id])), [items[1]]);
 assert.deepEqual(filterCatalog(items, '', 'image', 'all'), []);
});
test('parses favorites and encodes Steam search without expanding its origin', () => {
 assert.deepEqual([...readFavorites('["2345678917","../",42]')], [items[0].id]);
 assert.equal(new URL(workshopBrowse('hello&appid=1')).searchParams.get('appid'), '431960');
 assert.equal(new URL(workshopBrowse('hello&appid=1')).searchParams.get('searchtext'), 'hello&appid=1');
});
