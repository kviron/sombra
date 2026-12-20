import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterCatalog, matchesWorkshopTransferKind, readFavorites, workshopBrowse, workshopKind} from './catalog.ts';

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

test('labels scene and web by source type, even if only a static poster can be applied', () => {
 const scene = {...items[1], kind: 'scene'};
 const web = {...scene, id: '7654321980', kind: 'web'};
 assert.deepEqual(filterCatalog([scene, web], '', 'scene', 'all'), [scene]);
 assert.deepEqual(filterCatalog([scene, web], '', 'web', 'all'), [web]);
 assert.equal(workshopKind(undefined, ['Picture']), 'image');
 assert.equal(workshopKind(undefined, ['Landscape', 'Anime']), undefined);
});

test('a pinned Scene transfer cannot appear under Web even after its remote search settled', () => {
 const transfer = {id: '2981249186', title: '4K SCI-FI Black Hole', kind:'scene', tags: []};
 const local = {...transfer, importKind: 'preview'};
 assert.equal(matchesWorkshopTransferKind('all', transfer, local), true);
 assert.equal(matchesWorkshopTransferKind('scene', transfer, local), true);
 assert.equal(matchesWorkshopTransferKind('web', transfer, local), false);
 assert.equal(matchesWorkshopTransferKind('web', {...transfer, kind:'web'}, local), false);
 assert.equal(matchesWorkshopTransferKind('web', { ...transfer, kind:undefined }), false);
});
