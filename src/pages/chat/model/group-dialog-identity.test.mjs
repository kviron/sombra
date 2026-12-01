import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dialogPeer, dialogName} from './chat-rules.ts';
test('групповой диалог сохраняет собственную идентичность после нового сообщения', () => {
 const state = {
  me: {id: 'me'},
  users: [
   {id: 'a', name: 'Аня'},
   {id: 'b', name: 'Борис'}
  ]
 };
 const group = {id: 'g', name: 'Наша группа 🌑', members: ['me', 'a', 'b'], avatar: 'group.png'};
 assert.equal(dialogPeer(state, group), undefined);
 assert.equal(dialogName(state, group), 'Наша группа 🌑');
 assert.equal(dialogPeer(state, {...group, members: ['me', 'a']})?.name, 'Аня');
});
