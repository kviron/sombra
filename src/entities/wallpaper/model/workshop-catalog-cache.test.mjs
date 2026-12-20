import assert from 'node:assert/strict';
import test from 'node:test';
import {boundedCatalogCache, changeLocalCatalog, getLocalCatalogRevision, localCatalogCache, localCatalogIsChanging, remoteCatalogCache} from './workshop-catalog-cache.ts';

test('catalog cache is bounded, source scoped, and expires without extending stale reads', () => {
 let clock = 0;
 const cache = boundedCatalogCache(10, 2, () => clock);
 cache.set('account/A:folder/workshop', 'one');
 cache.set('account/A:folder/dsh', 'two');
 assert.equal(cache.get('account/B:folder/workshop'), undefined);
 cache.set('account/C:folder/workshop', 'three');
 assert.equal(cache.get('account/A:folder/workshop'), undefined);
 clock = 9;
 assert.equal(cache.get('account/C:folder/workshop'), 'three');
 clock = 10;
 assert.equal(cache.get('account/C:folder/workshop'), undefined);
 cache.set('account/A:folder/workshop', 'fresh');
 cache.clear();
 assert.equal(cache.get('account/A:folder/workshop'), undefined);
});

test('native source transactions invalidate all local scopes but not Steam query results', async () => {
 localCatalogCache.set('A', {folder: 'one'});
 localCatalogCache.set('B', {folder: 'one'});
 remoteCatalogCache.set('A', []);
 const generation = getLocalCatalogRevision();
 let end;
 const mutation = changeLocalCatalog(() => new Promise(resolve => { end = resolve; }));
 assert(localCatalogIsChanging());
 assert.notEqual(getLocalCatalogRevision(), generation);
 assert.equal(localCatalogCache.get('A'), undefined);
 assert.equal(localCatalogCache.get('B'), undefined);
 assert.deepEqual(remoteCatalogCache.get('A'), []);
 const readingDuringMutation = getLocalCatalogRevision();
 end();
 await mutation;
 assert(!localCatalogIsChanging());
 assert.notEqual(getLocalCatalogRevision(), readingDuringMutation);
 await assert.rejects(() => changeLocalCatalog(async () => { throw new Error('dialog failed'); }), /dialog failed/);
 assert(!localCatalogIsChanging());
});
