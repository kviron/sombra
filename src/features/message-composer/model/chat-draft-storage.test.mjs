import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
 readChatDraft,
 writeChatDraft,
 persistentKey,
 confirmChatDraft,
 changedDraftScopes,
 createDraftSession
} from './chat-draft-storage.ts';

function storage() {
 const values = new Map();
 return {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value),
  removeItem: key => values.delete(key)
 };
}

test('restart restores text and mention spans only to the same account and channel', () => {
 const disk = storage();
 const key = JSON.stringify(['alice', 'channel-a']);
 const expected = {text: 'Hello @Bob', mentions: [{userId: 'bob', start: 6, end: 10}]};
 writeChatDraft(key, expected, disk);
 assert.deepEqual(readChatDraft(key, disk), expected);
 assert.equal(readChatDraft(JSON.stringify(['alice', 'channel-b']), disk).text, '');
 assert.equal(readChatDraft(JSON.stringify(['other', 'channel-a']), disk).text, '');
 assert.equal(readChatDraft(JSON.stringify(['', 'channel-a']), disk).text, '');
 writeChatDraft(key, {text: '', mentions: []}, disk);
 assert.equal(readChatDraft(key, disk).text, '');
});

test('invalid persisted spans are dropped, valid text survives', () => {
 const disk = storage();
 const key = JSON.stringify(['a', 'b']);
 disk.setItem(
  persistentKey(key),
  JSON.stringify({
   text: '@Hi @You',
   mentions: [
    {userId: 'hi', start: 0, end: 3},
    {userId: 'bad', start: 1, end: 3},
    {userId: 'bad', start: 4, end: 999}
   ]
  })
 );
 assert.deepEqual(readChatDraft(key, disk), {text: '@Hi @You', mentions: [{userId: 'hi', start: 0, end: 3}]});
 disk.setItem(persistentKey(key), '{bad');
 assert.equal(readChatDraft(key, disk).text, '');
});

test('unavailable storage is nonfatal', () => {
 const disk = {
  getItem() {
   throw Error('disabled');
  },
  setItem() {
   throw Error('quota');
  },
  removeItem() {
   throw Error('disabled');
  }
 };
 const key = JSON.stringify(['a', 'b']);
 assert.equal(readChatDraft(key, disk).text, '');
 assert.doesNotThrow(() => writeChatDraft(key, {text: 'draft', mentions: []}, disk));
});

test('pending send survives restart; late success cannot remove a newer revision even with identical text', () => {
 const disk = storage();
 const key = JSON.stringify(['a', 'b']);
 const first = {text: 'message', mentions: [], revision: 'first'};
 const later = {text: 'message', mentions: [], revision: 'later'};
 writeChatDraft(key, first, disk);
 assert.deepEqual(readChatDraft(key, disk), first);
 writeChatDraft(key, later, disk);
 confirmChatDraft(key, first, disk);
 assert.deepEqual(readChatDraft(key, disk), later);
 confirmChatDraft(key, later, disk);
 assert.equal(readChatDraft(key, disk).text, '');
});

test('storage notifications include inactive cached channels and reset all legitimate scopes', () => {
 const x = JSON.stringify(['a', 'x']);
 const y = JSON.stringify(['a', 'y']);
 const anonymous = JSON.stringify(['', 'y']);
 const known = [x, y, anonymous];
 assert.deepEqual(changedDraftScopes(persistentKey(x), known), [x]);
 assert.deepEqual(changedDraftScopes('unrelated', known), []);
 assert.deepEqual(changedDraftScopes(null, known), [x, y]);
});

test('optimistic blank belongs only to its outbox lifetime; failed send rehydrates on same-app return', () => {
 const disk = storage();
 const a = JSON.stringify(['alice', 'project-a']);
 const b = JSON.stringify(['alice', 'project-b']);
 const other = JSON.stringify(['bob', 'project-a']);
 const first = {text: 'message', mentions: [], revision: '1'};
 const draft = createDraftSession(() => disk);
 draft.save(a, first);
 draft.queueSent(a, first);
 assert.equal(draft.current(a).text, '');
 assert.deepEqual(readChatDraft(a, disk), first, 'failed or unconfirmed send remains durable');
 assert.equal(draft.current(b).text, '');
 assert.equal(draft.current(other).text, '');
 // Simulate outbox reset when switching account/unmounting; a fresh hook must read disk.
 const returned = createDraftSession(() => disk);
 assert.deepEqual(returned.current(a), first);
 assert.equal(returned.current(b).text, '');
 assert.equal(returned.current(other).text, '');
});

test('confirmed send remains cleared across same-app return; old acknowledgement cannot erase v2', () => {
 const disk = storage();
 const key = JSON.stringify(['alice', 'project-a']);
 const first = {text: 'message', mentions: [], revision: '1'};
 const second = {text: 'message', mentions: [], revision: '2'};
 const prior = createDraftSession(() => disk);
 prior.save(key, first);
 prior.queueSent(key, first);
 const fresh = createDraftSession(() => disk);
 assert.deepEqual(fresh.current(key), first);
 fresh.save(key, second);
 prior.confirmSent(key, first);
 fresh.acknowledge(key, first);
 assert.deepEqual(fresh.current(key), second);
 assert.deepEqual(readChatDraft(key, disk), second);
 fresh.queueSent(key, second);
 fresh.confirmSent(key, second);
 assert.equal(createDraftSession(() => disk).current(key).text, '');
});

test('late successful acknowledgement clears exactly the restored revision in a new session', () => {
 const disk = storage();
 const key = JSON.stringify(['alice', 'project-a']);
 const first = {text: 'message', mentions: [], revision: '1'};
 const prior = createDraftSession(() => disk);
 prior.save(key, first);
 prior.queueSent(key, first);
 const fresh = createDraftSession(() => disk);
 assert.deepEqual(fresh.current(key), first);
 prior.confirmSent(key, first);
 fresh.acknowledge(key, first);
 assert.equal(fresh.current(key).text, '');
 assert.equal(readChatDraft(key, disk).text, '');
});
