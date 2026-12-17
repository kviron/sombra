import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {test} from 'node:test';

// Проверяем реальные имена операций из api.ts без запуска Tauri или сетевых запросов.
const apiUrl = new URL('../../../../shared/api/api.ts', import.meta.url).href;
const transportUrl =
 'data:text/javascript,' +
 encodeURIComponent(`
 export const transport = {};
 export const request = (...args) => transport.request(...args);
 export const authenticate = undefined, logout = undefined;
`);
const {transport} = await import(transportUrl);

async function loadService() {
 const hooks = registerHooks({
  resolve(specifier, context, next) {
   if (specifier === '@/shared/api') return {shortCircuit: true, url: apiUrl};
   if (context.parentURL === apiUrl && specifier === './transport') return {shortCircuit: true, url: transportUrl};
   return next(specifier, context);
  }
 });
 try {
  return (await import('./signaling-service.ts')).signalingService;
 } finally {
  hooks.deregister();
 }
}

const signaling = await loadService();
const client = {room: 'room-a', client: 'connection-a'};
const poll = {...client, after: 0, refreshIce: true, muted: false, deaf: false};
const candidate = {candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0};

for (const [kind, payload] of [
 ['offer', {description: {type: 'offer', sdp: 'offer-sdp'}}],
 ['answer', {description: {type: 'answer', sdp: 'answer-sdp'}}],
 ['ICE', {candidate}],
 ['batch', {candidates: [candidate], connectionId: 'generation', iceVersion: 2}],
 ['запрос перезапуска ICE', {restart: 'generation', replace: true}]
]) {
 test(`send передаёт ${kind} один раз конкретному подключению`, async t => {
  transport.request = t.mock.fn(async () => ({}));
  const result = await signaling.send({...client, target: 'connection-b', payload});
  assert.equal(result, undefined);
  assert.deepEqual(
   transport.request.mock.calls.map(call => call.arguments),
   [['voice_signal', {...client, target: 'connection-b', payload}]]
  );
 });
}

test('poll одним запросом передаёт доступность и возвращает весь ответ комнаты', async t => {
 const response = {
  peers: [{client: 'connection-b', user: 'user-b'}],
  signals: [{id: 3, from: 'connection-b', payload: {candidate}}],
  cursor: 9,
  iceServers: [{urls: 'stun:example.org'}]
 };
 transport.request = t.mock.fn(async () => response);
 assert.deepEqual(await signaling.poll({...poll}), response);
 assert.deepEqual(
  transport.request.mock.calls.map(call => call.arguments),
  [['voice_poll', poll]]
 );
});

test('poll сохраняет курсор при пустом списке сигналов и не смешивает сессии', async t => {
 const next = {room: 'room-b', client: 'connection-c', after: 11, muted: true, deaf: true};
 transport.request = t.mock.fn(async (_, request) => ({
  peers: [],
  signals: [],
  iceServers: [],
  cursor: request.after + 7
 }));
 const results = await Promise.all([signaling.poll({...next}), signaling.poll({...poll})]);
 assert.deepEqual(
  results.map(result => result.cursor),
  [18, 7]
 );
 assert.deepEqual(
  transport.request.mock.calls.map(call => call.arguments),
  [
   ['voice_poll', next],
   ['voice_poll', poll]
  ]
 );
});

for (const [method, request] of [
 ['send', {...client, target: 'connection-b', payload: {candidate}}],
 ['poll', poll]
]) {
 test(`${method} возвращает исходную ошибку без повторного запроса`, async t => {
  const failure = new Error('offline');
  transport.request = t.mock.fn(async () => {
   throw failure;
  });
  await assert.rejects(signaling[method](request), error => error === failure);
  assert.equal(transport.request.mock.callCount(), 1);
 });
}
