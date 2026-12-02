import test from 'node:test';
import assert from 'node:assert/strict';
import {
 overlayDestination,
 projectOverlay,
 readOverlayParticipantsOnlyWhenOpen,
 showOverlayParticipants,
 writeOverlayParticipantsOnlyWhenOpen
} from './game-overlay-rules.ts';

const room = {id: 'raid', name: 'Рейд', kind: 'voice'};
const context = {id: 'medieval-dynasty', name: 'Medieval Dynasty', platform: 'windows', windowMode: 'borderless'};
const me = {id: 'me', name: 'Me', bio: '', created_at: 1};
const state = {
 me,
 email: 'private@example.test',
 groups: [{id: 'party', name: 'Party', owner: 'me', invite: 'secret', members: ['me', 'lina'], channels: [room]}],
 users: [
  {id: 'sombra', name: 'Сомбра', bot: true},
  {id: 'lina', name: 'Лина'},
  {id: 'pavel', name: 'Павел'}
 ],
 dialogs: [
  {id: 'bot-dm', members: ['me', 'sombra']},
  {id: 'lina-dm', members: ['me', 'lina']},
  {id: 'other-dm', members: ['me', 'pavel']}
 ],
 bots: [{id: 'sombra', builtInSombra: true}],
 voicePresence: {raid: [{user: 'lina', muted: false, deaf: false}]},
 messages: ['raid', 'bot-dm', 'lina-dm', 'other-dm'].map(channel => ({
  id: channel,
  channel,
  user: 'lina',
  text: channel,
  time: 1
 })),
 stickers: [],
 friends: []
};
test('overlay receives only room, Sombra and the notification conversation', () => {
 const view = projectOverlay(state, 'raid', 'lina-dm');
 assert.deepEqual(
  view.channels.map(channel => channel.id),
  ['raid', 'bot-dm', 'lina-dm']
 );
 assert.deepEqual(
  view.state.messages.map(message => message.channel),
  ['raid', 'bot-dm', 'lina-dm']
 );
 assert.deepEqual(
  view.state.users.map(user => user.id),
  ['sombra', 'lina']
 );
 assert.equal(view.state.email, '');
 assert.equal(view.state.groups[0].invite, '');
});
test('game context is attached only at the destination of the built-in assistant', () => {
 assert.deepEqual(overlayDestination(state, 'raid', 'lina-dm', 'bot-dm', context), {
  channel: 'bot-dm',
  gameContext: context
 });
 assert.deepEqual(overlayDestination(state, 'raid', 'lina-dm', 'lina-dm', context), {channel: 'lina-dm'});
 assert.deepEqual(overlayDestination(state, 'raid', 'lina-dm', 'raid', context), {channel: 'raid'});
 assert.equal(overlayDestination(state, 'raid', 'lina-dm', 'other-dm', context), null);
});

test('voice participants follow the preference when the overlay opens and closes', () => {
 for (const onlyWhenOpen of [false, true]) {
  assert.equal(showOverlayParticipants(undefined, onlyWhenOpen), false);
  assert.equal(showOverlayParticipants('hidden', onlyWhenOpen), false);
  assert.equal(showOverlayParticipants('passive', onlyWhenOpen), !onlyWhenOpen);
  assert.equal(showOverlayParticipants('interactive', onlyWhenOpen), true);
  assert.equal(showOverlayParticipants('passive', onlyWhenOpen), !onlyWhenOpen);
 }
});

test('voice participant preference defaults off and persists both switch positions', () => {
 const values = new Map();
 const storage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, value)
 };
 assert.equal(readOverlayParticipantsOnlyWhenOpen(storage), false);
 writeOverlayParticipantsOnlyWhenOpen(true, storage);
 assert.equal(readOverlayParticipantsOnlyWhenOpen(storage), true);
 writeOverlayParticipantsOnlyWhenOpen(false, storage);
 assert.equal(readOverlayParticipantsOnlyWhenOpen(storage), false);
});
