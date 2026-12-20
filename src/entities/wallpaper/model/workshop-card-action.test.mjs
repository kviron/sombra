import test from 'node:test';
import assert from 'node:assert/strict';
import {workshopCardAction} from './workshop-card-action.ts';

test('same installed item has the same apply action in both catalogs; transfer never auto-applies', () => {
 const local = {id: '47', importKind: 'video'};
 assert.equal(workshopCardAction({local}), 'apply');
 assert.equal(workshopCardAction({local, downloader: 'ready'}), 'apply');
 assert.equal(workshopCardAction({local, transferring: true, downloader: 'ready'}), 'progress');
 assert.equal(workshopCardAction({local: {...local, importKind: 'preview'}}), 'poster');
 assert.equal(workshopCardAction({local: {...local, importKind: null}}), 'unavailable');
 assert.equal(workshopCardAction({downloader: 'ready'}), 'download');
 assert.equal(workshopCardAction({downloader: 'unsupported'}), 'steam');
 assert.equal(workshopCardAction({downloader: 'ready', awaitingRetry: true}), 'none');
});
