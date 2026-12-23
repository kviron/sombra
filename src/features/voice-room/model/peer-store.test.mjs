import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createPeerStore} from './peer-store.ts';

const flush = () => new Promise(resolve => setImmediate(resolve));
function setup() {
 const errors = [],
  created = [];
 const store = createPeerStore(
  id => {
   const link = {
    id,
    received: [],
    closed: false,
    async offer() {},
    async receive(payload) {
     this.received.push(payload);
    },
    async replaceTrack() {},
    close() {
     this.closed = true;
    }
   };
   created.push(link);
   return link;
  },
  error => errors.push(error)
 );
 function poll(ids, signals = []) {
  const peers = ['self', ...ids].map(client => ({client}));
  store.dispatch('self', {peers, signals: signals.map(([from, payload]) => ({from, payload}))});
 }
 return {store, poll, errors, created};
}

test('переговоры одной пары не задерживают других, порядок сохраняется между опросами', async () => {
 const {poll, created, store} = setup();
 poll(['a', 'b']);
 await flush();
 const gate = Promise.withResolvers();
 created[0].offer = () => gate.promise;
 poll(
  ['a', 'b'],
  [
   ['a', 1],
   ['b', 2],
   ['self', 3],
   ['unknown', 4]
  ]
 );
 poll(['a', 'b'], [['a', 5]]);
 await flush();
 assert.equal(store.size, 2);
 assert.deepEqual(created[1].received, [2]);
 assert.deepEqual(created[0].received, []);
 gate.resolve();
 await flush();
 assert.deepEqual(created[0].received, [1, 5]);
});

test('повторный вход с прежним id не наследует сигналы и ошибки старой пары', async () => {
 const {poll, created, store, errors} = setup();
 poll(['a']);
 await flush();
 const gate = Promise.withResolvers();
 created[0].offer = () => gate.promise;
 poll(['a'], [['a', 1]]);
 poll([]);
 poll(['a'], [['a', 2]]);
 gate.reject(new Error('old'));
 await flush();
 assert.deepEqual(errors, []);
 assert.ok(created[0].closed);
 assert.deepEqual(created[0].received, []);
 assert.deepEqual(created[1].received, [2]);
 store.clear();
 assert.equal(store.size, 0);
 assert.ok(created[1].closed);
});

test('ошибка замены у вышедшего участника не откатывает дорожку всей комнаты', async () => {
 const {poll, created, store} = setup();
 poll(['a', 'b']);
 const gate = Promise.withResolvers();
 created[0].replaceTrack = () => gate.promise;
 const pending = store.replaceTrack('audio', null);
 poll(['b']);
 gate.reject(new Error('left'));
 await pending;
 created[1].replaceTrack = async () => {
  throw new Error('active');
 };
 await assert.rejects(store.replaceTrack('audio', null), /active/);
});

test('переполнение сбрасывает только зависшую пару', async () => {
 const {poll, created, store, errors} = setup();
 poll(
  ['a', 'b'],
  Array.from({length: 257}, (_, i) => ['a', i])
 );
 assert.equal(store.size, 1);
 assert.ok(created[0].closed);
 assert.equal(errors.length, 1);
 poll(['a', 'b'], [['a', 42]]);
 await flush();
 assert.deepEqual(created[2].received, [42]);
});

test('share audio negotiated only when both peers explicitly advertise capability', async () => {
 const decisions = [];
 const store = createPeerStore(
  (id, enabled) => {
   decisions.push([id, enabled]);
   return {async offer() {}, async receive() {}, async replaceTrack() {}, close() {}};
  },
  error => {
   throw error;
  }
 );
 store.dispatch('self', {peers: [{client: 'self'}, {client: 'new', presentationAudio: true}], signals: []});
 assert.deepEqual(decisions, [['new', false]]);
 store.clear();
 store.dispatch('self', {
  peers: [{client: 'self', presentationAudio: true}, {client: 'old'}, {client: 'new', presentationAudio: true}],
  signals: []
 });
 assert.deepEqual(decisions, [
  ['new', false],
  ['old', false],
  ['new', true]
 ]);
 store.clear();
 await flush();
});
