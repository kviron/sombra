import test from 'node:test';
import assert from 'node:assert/strict';
import {readAttachmentResponse} from './attachment-transfer.ts';

const body = new TextEncoder().encode(JSON.stringify({data: {name: 'Фото', ok: true}}));
const source = ({headers}) =>
 new Response(
  new ReadableStream({
   start(controller) {
    controller.enqueue(body.slice(0, 7));
    controller.enqueue(body.slice(7));
    controller.close();
   }
  }),
  {headers}
 );

test('reports only measured bytes and treats unknown/compressed response lengths as indeterminate', async () => {
 for (const [headers, expectedTotal] of [
  [{'content-length': String(body.length)}, body.length],
  [{'content-length': String(body.length - 8), 'content-encoding': 'gzip'}, undefined],
  [{}, undefined]
 ]) {
  const events = [];
  const transfer = {signal: new AbortController().signal, onProgress: event => events.push(event)};
  assert.deepEqual(await readAttachmentResponse(source({headers}), transfer), {data: {name: 'Фото', ok: true}});
  assert.equal(events[0].received, 7);
  assert.equal(events[0].total, expectedTotal);
 }
});

test('does not continue reading or decoding after cancellation', async () => {
 const controller = new AbortController();
 const events = [];
 await assert.rejects(
  readAttachmentResponse(source({headers: {}}), {
   signal: controller.signal,
   onProgress: event => {
    events.push(event);
    controller.abort();
   }
  }),
  {name: 'AbortError'}
 );
 assert.equal(events.length, 1);
});
