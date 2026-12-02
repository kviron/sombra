import assert from 'node:assert/strict';
import test from 'node:test';
import {createReleaseHistory} from './release-history.ts';

test('fetches public release rows first and requests notes only on demand', async () => {
 const calls = [];
 const api = createReleaseHistory(async url => {
  calls.push(String(url));
  if (String(url).includes('/releases/42')) return Response.json({body: '## Исправления\n- Исправлен звук'});
  return Response.json(
   [
    {id: 42, tag_name: 'v0.1.45', name: 'Sombra 0.1.45', published_at: '2026-11-30', body: 'metadata body'},
    {id: 43, tag_name: 'v0.1.46', draft: true}
   ],
   {headers: {Link: '<https://api.github.com/repositories/1/releases?page=2>; rel="next"'}}
  );
 });
 const index = await api.list(1);
 assert.equal(calls.length, 1);
 assert.equal(index.hasMore, true);
 assert.deepEqual(
  index.releases.map(row => [row.id, row.title, row.body]),
  [[42, 'Sombra 0.1.45', undefined]]
 );
 assert.match(await api.notes(42), /Исправлен звук/);
 assert.equal(calls.length, 2);
 await api.notes(42);
 assert.equal(calls.length, 2);
});

test('ships paginated release notes that work with an exhausted GitHub API quota', async () => {
 let requests = 0;
 const snapshot = Array.from({length: 13}, (_, index) => ({
  id: 100 - index,
  tag_name: `v0.1.${52 - index}`,
  body: `Notes for release ${52 - index}`
 }));
 const api = createReleaseHistory(async () => {
  requests++;
  return new Response(null, {status: 403, headers: {'X-RateLimit-Remaining': '0'}});
 }, snapshot);
 const first = await api.list(1);
 assert.equal(first.releases[0].tag, 'v0.1.52');
 assert.equal(first.releases.length, 12);
 assert.equal(first.hasMore, true);
 const second = await api.list(2);
 assert.deepEqual(
  second.releases.map(row => row.tag),
  ['v0.1.40']
 );
 assert.equal(second.hasMore, false);
 assert.equal(await api.notes(88), 'Notes for release 40');
 assert.equal(requests, 0);
});
