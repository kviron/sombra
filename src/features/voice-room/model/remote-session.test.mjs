import {test} from 'node:test';
import assert from 'node:assert/strict';
import {remoteChannel, remoteSession, videoPoint} from './remote-session.ts';

test('bind only the matching user and connected device in the active one-to-one call', () => {
 const channel = {};
 const peer = {user: 'friend', client: 'client'};
 const state = {
  room: 'call',
  remote: {id: 'client', user: 'friend', channel},
  connections: {client: 'connected'},
  peers: [peer]
 };
 assert.equal(remoteChannel(state, 'call'), channel);
 assert.equal(remoteChannel(state, 'other'), undefined);
 for (const change of [
  {audioOnly: true},
  {connections: {}},
  {peers: [peer, peer]},
  {peers: []},
  {peers: [{...peer, user: 'other'}]},
  {peers: [{...peer, client: 'new'}]}
 ])
  assert.equal(remoteChannel({...state, ...change}, 'call'), undefined);
});
function pair(t, allow = async () => 'local-secret') {
 const actions = [],
  stopped = [],
  packets = [];
 const a = new EventTarget(),
  b = new EventTarget();
 for (const [sender, target] of [
  [a, b],
  [b, a]
 ]) {
  sender.readyState = 'open';
  sender.bufferedAmount = 0;
  sender.send = data => {
   packets.push(data);
   queueMicrotask(() => target.dispatchEvent(new MessageEvent('message', {data})));
  };
 }
 const emergency = Promise.withResolvers();
 const native = {
  waitStop: () => emergency.promise,
  allow,
  async stop(key) {
   stopped.push(key);
  },
  async input(key, action) {
   actions.push({key, action});
  }
 };
 const states = {};
 const host = remoteSession(a, 'system', native, phase => (states.host = phase));
 const viewer = remoteSession(b, undefined, native, phase => (states.viewer = phase));
 t.after(() => {
  host.close();
  viewer.close();
 });
 return {host, viewer, a, b, states, packets, actions, stopped, emergency};
}
const tick = () => new Promise(resolve => setImmediate(resolve));
const action = {type: 'key', key: 'Я'};

test('control requires local permission, stops on revoke and never sends the local grant', async t => {
 const {host, viewer, b, states, packets, actions, stopped} = pair(t);
 await tick();
 assert.equal(states.viewer, 'available');
 viewer.request();
 await tick();
 assert.equal(states.host, 'request');
 const request = JSON.parse(packets.at(-1));
 const input = JSON.stringify({...request, type: 'input', action});
 b.send(input);
 await tick();
 assert.deepEqual(actions, []);
 await host.allow();
 await tick();
 assert.equal(states.viewer, 'control');
 viewer.input(action);
 await tick();
 assert.deepEqual(actions, [{key: 'local-secret', action}]);
 host.stop();
 await tick();
 b.send(input);
 await tick();
 assert.equal(actions.length, 1);
 assert.deepEqual(stopped, ['local-secret']);
 assert.equal(states.viewer, 'available');
 assert.ok(packets.every(packet => !packet.includes('local-secret')));
 host.close();
 await tick();
 assert.equal(states.viewer, 'idle');
});

test('emergency stop revokes an idle grant without waiting for input', async t => {
 const {host, viewer, states, actions, emergency} = pair(t);
 await tick();
 viewer.request();
 await tick();
 await host.allow();
 await tick();
 assert.equal(states.host, 'hosting');
 emergency.resolve();
 await tick();
 assert.equal(states.host, 'idle');
 assert.equal(states.viewer, 'available');
 viewer.input(action);
 await tick();
 assert.deepEqual(actions, []);
});

test('closing the channel during native consent revokes the late result', async t => {
 const late = Promise.withResolvers();
 const {host, viewer, a, stopped, packets} = pair(t, () => late.promise);
 await tick();
 viewer.request();
 await tick();
 const pending = host.allow();
 a.dispatchEvent(new Event('close'));
 late.resolve('expired');
 await pending;
 assert.deepEqual(stopped, ['expired']);
 assert.ok(!packets.some(packet => JSON.parse(packet).type === 'grant'));
});

test('decline and malformed messages never enable input', async t => {
 const {host, viewer, b, states, actions} = pair(t);
 await tick();
 viewer.request();
 await tick();
 host.stop();
 await tick();
 for (const msg of ['', '{', 'null', 'x'.repeat(513), '{"type":"input"}']) b.send(msg);
 await tick();
 assert.equal(states.viewer, 'available');
 assert.deepEqual(actions, []);
});
test('ignore letterbox padding and map the video center', () => {
 assert.equal(videoPoint(800, 800, 1920, 1080, 300, 30), undefined);
 assert.equal(videoPoint(800, 400, 400, 400, 100, 200), undefined);
 assert.deepEqual(videoPoint(800, 800, 1920, 1080, 400, 400), {x: 0.5, y: 0.5});
 assert.equal(videoPoint(800, 400, 0, 0, 0, 0), undefined);
});
