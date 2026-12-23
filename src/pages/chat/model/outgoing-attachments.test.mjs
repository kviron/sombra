import {test} from 'node:test';
import assert from 'node:assert/strict';
import {matchesAlbum, createAttachmentBatch, hasOutgoingContent} from './outgoing-attachments.ts';

test('после сбоя сохраняются подтверждённые id, повтор публикует тот же упорядоченный набор', async () => {
 const files = ['photo', 'audio', 'pdf'];
 const uploads = [];
 let fail = true,
  inFlight = false;
 const upload = async file => {
  assert.equal(inFlight, false, 'base64 двух файлов не должны находиться в запросах одновременно');
  inFlight = true;
  uploads.push(file);
  await new Promise(resolve => setImmediate(resolve));
  inFlight = false;
  if (file === 'audio' && fail) throw Error('network');
  return 'id-' + file;
 };
 const initial = createAttachmentBatch(files, []);
 await assert.rejects(
  initial.stage(upload, () => {}),
  /network/
 );
 assert.deepEqual(initial.retained().ids, ['id-photo']);
 fail = false;
 const retry = createAttachmentBatch(initial.retained().files, initial.retained().ids);
 await retry.stage(upload, () => {});
 const staged = retry.retained().ids;
 assert.deepEqual(staged, ['id-photo', 'id-audio', 'id-pdf']);
 const publishRetry = createAttachmentBatch(retry.retained().files, staged);
 await publishRetry.stage(upload, () => assert.fail('Повтор публикации не загружает файлы заново'));
 assert.deepEqual(publishRetry.retained().ids, staged);
 assert.deepEqual(uploads, ['photo', 'audio', 'audio', 'pdf']);
 assert.equal(matchesAlbum(staged, 3, {attachments: staged.map(id => ({id}))}), true);
 assert.equal(matchesAlbum(staged, 3, {attachments: staged.toReversed().map(id => ({id}))}), false);
 assert.equal(matchesAlbum(staged.slice(0, 1), 3, {}), false);
});

test('неподтверждённая загрузка не превращается в пустой id альбома', async () => {
 const batch = createAttachmentBatch(['one'], []);
 await assert.rejects(
  batch.stage(
   async () => '',
   () => assert.fail()
  ),
  /не подтвердил/
 );
 assert.deepEqual(batch.retained(), {files: ['one'], ids: []});
});

test('cancel one active file; keep next file ID and allow commit of remaining', async () => {
 const batch = createAttachmentBatch(['A', 'B'], []);
 const acknowledged = [];
 await batch.stage(
  async (file, index, signal) => {
   if (file === 'A') {
    assert.equal(batch.cancel(index), true);
    assert.equal(signal.aborted, true);
   }
   return 'id-' + file;
  },
  index => acknowledged.push(index)
 );
 assert.deepEqual(batch.retained(), {files: ['B'], ids: ['id-B']});
 assert.deepEqual(acknowledged, [1]);
 batch.commit();
 assert.equal(batch.cancel(1), false);
});

test('retry IDs remain aligned after cancelling already staged files or all files', async () => {
 const batch = createAttachmentBatch(['A', 'B', 'C'], ['id-A', 'id-B']);
 batch.cancel(0);
 await assert.rejects(
  batch.stage(
   async () => {
    throw Error('network');
   },
   () => {}
  ),
  /network/
 );
 assert.deepEqual(batch.retained(), {files: ['B', 'C'], ids: ['id-B']});
 const retry = createAttachmentBatch(batch.retained().files, batch.retained().ids);
 retry.cancel(1);
 retry.cancel(0);
 assert.deepEqual(retry.retained(), {files: [], ids: []});
});

test('all cancelled uploads publish caption only, never empty message', () => {
 const batch = createAttachmentBatch(['A'], []);
 batch.cancel(0);
 assert.equal(hasOutgoingContent('Caption', batch.retained().files), true);
 assert.equal(hasOutgoingContent('  ', batch.retained().files), false);
});
