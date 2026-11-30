import assert from 'node:assert/strict';
import {test} from 'node:test';
import {conversationAudioTracks} from './conversation-audio-rules.ts';

const file = (id, mime = 'audio/ogg', extra = {}) => ({id, mime, name: `${id}.ogg`, size: 10, ...extra});
const message = (id, time, attachment, extra = {}) => ({
 id,
 time,
 channel: 'a',
 user: 'u',
 text: '',
 attachment,
 ...extra
});

test('audio queue skips intervening text, images and other chats in chronological order', () => {
 const records = [
  message('last', 4, file('last')),
  message('text', 2),
  message('first', 1, file('first')),
  message('image', 3, file('image', 'image/png', {name: 'picture.png'})),
  message('foreign', 3, file('other'), {channel: 'b'})
 ];
 assert.deepEqual(
  conversationAudioTracks(records, 'a').map(track => track.message.id),
  ['first', 'last']
 );
 assert.equal(records[0].id, 'last');
});

test('audio albums preserve file order and skip unavailable expired recordings', () => {
 const records = [
  message('album', 1, undefined, {
   attachments: [
    file('a'),
    file('expired', 'audio/ogg', {expired: true}),
    file('cached', 'audio/ogg', {expired: true, cached: true}),
    file('b')
   ]
  })
 ];
 assert.deepEqual(
  conversationAudioTracks(records, 'a').map(track => track.id),
  ['album:a', 'album:cached', 'album:b']
 );
});
