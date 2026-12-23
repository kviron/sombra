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
function pair(t, allow = async () => 'local-secret', source = 'monitor:1') {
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
 const host = remoteSession(a, source, native, phase => (states.host = phase));
 const viewer = remoteSession(b, undefined, native, phase => (states.viewer = phase));
 t.after(() => {
  host.close();
  viewer.close();
 });
 return {host, viewer, a, b, states, packets, actions, stopped, emergency, native};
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

test('unverified system and window sources are never offered for remote control', async t => {
 for (const source of ['system', 'window:1']) {
  let allowed = 0;
  const {host, viewer, states} = pair(
   t,
   async () => {
    allowed++;
    return 'secret';
   },
   source
  );
  await tick();
  viewer.request();
  await host.allow();
  assert.equal(allowed, 0);
  assert.equal(states.viewer ?? 'idle', 'idle');
 }
});

test('expired pending consent rejects a late native grant and replayed request', async t => {
 t.mock.timers.enable({apis: ['Date', 'setTimeout']});
 const late = Promise.withResolvers();
 const {host, viewer, states, packets, stopped, b} = pair(t, () => late.promise);
 await tick();
 viewer.request();
 await tick();
 const originalRequest = packets.at(-1);
 const pending = host.allow();
 t.mock.timers.tick(30_001);
 late.resolve('expired-grant');
 await pending;
 await tick();
 b.send(originalRequest);
 await tick();
 assert.equal(states.host, 'idle');
 assert.equal(states.viewer, 'available');
 assert.deepEqual(stopped, ['expired-grant']);
 assert.ok(!packets.some(pkt => JSON.parse(pkt).type === 'grant'));
});

test('invalid input and channel error revoke the current grant and never execute input', async t => {
 const {host, viewer, states, packets, b, a, actions, stopped} = pair(t);
 await tick();
 viewer.request();
 await tick();
 const request = JSON.parse(packets.at(-1));
 await host.allow();
 await tick();
 b.send(JSON.stringify({...request, type: 'input', action: {type: 'pointer', x: 10, y: 0, button: 'left'}}));
 await tick();
 assert.equal(actions.length, 0);
 assert.equal(states.host, 'idle');
 assert.equal(stopped.length, 1);
 viewer.request();
 await tick();
 await host.allow();
 await tick();
 a.dispatchEvent(new Event('error'));
 await tick();
 assert.equal(stopped.length, 2);
 viewer.input(action);
 await tick();
 assert.equal(actions.length, 0);
});

test('resuming a visible presentation requires fresh consent, old session input is rejected', async t => {
 const {host, viewer, a, b, states, packets, actions, stopped, native} = pair(t);
 await tick();
 viewer.request();
 await tick();
 const request = JSON.parse(packets.at(-1));
 await host.allow();
 await tick();
 host.close();
 viewer.close();
 await tick();
 assert.deepEqual(stopped, ['local-secret']);
 const newHost = remoteSession(a, 'monitor:1', native, phase => (states.host = phase));
 const newViewer = remoteSession(b, undefined, native, phase => (states.viewer = phase));
 t.after(() => {
  newHost.close();
  newViewer.close();
 });
 await tick();
 b.send(JSON.stringify({...request, type: 'input', action}));
 await tick();
 assert.equal(actions.length, 0);
 assert.equal(states.viewer, 'available');
 newViewer.request();
 await tick();
 assert.equal(states.host, 'request');
 assert.equal(actions.length, 0);
});
