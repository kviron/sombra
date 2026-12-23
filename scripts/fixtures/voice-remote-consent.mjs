import {remoteSession} from '../../src/features/voice-room/model/remote-session';

// Only the wire is real. Never call Tauri, SendInput, capture APIs or a public ICE server.
export async function checkAttendedConsent(Peer, until) {
 const a = new Peer({iceServers: []}),
  b = new Peer({iceServers: []});
 let host,
  viewer,
  received = [],
  grants = 0,
  revoked = 0;
 const remote = new Promise(resolve => {
  b.ondatachannel = e => resolve(e.channel);
 });
 const local = a.createDataChannel('sombra-remote-v1');
 const negotiate = async (from, to, description) => {
  await from.setLocalDescription(description);
  await until(() => from.iceGatheringState === 'complete', 'Local ICE gathering did not finish');
  await to.setRemoteDescription(from.localDescription);
 };
 const native = {
  async allow() {
   grants++;
   return 'local-mock-grant';
  },
  async stop() {
   revoked++;
  },
  waitStop: () => new Promise(() => {}),
  async input(key, action) {
   if (key !== 'local-mock-grant') throw Error('Wrong local grant');
   received.push(action);
  }
 };
 let h, v;
 try {
  await negotiate(a, b, await a.createOffer());
  await negotiate(b, a, await b.createAnswer());
  const peer = await remote;
  await until(() => local.readyState === 'open' && peer.readyState === 'open', 'Local control channel failed');
  host = remoteSession(local, 'monitor:a', native, phase => {
   h = phase;
  });
  viewer = remoteSession(peer, undefined, native, phase => {
   v = phase;
  });
  await until(() => v === 'available', 'Presentation not advertised');
  viewer.request();
  await until(() => h === 'request', 'Host did not receive request');
  viewer.input({type: 'pointer', button: 'move', x: 0.5, y: 0.5});
  if (received.length || grants) throw Error('Input without host consent');
  await host.allow();
  await until(() => v === 'control', 'Viewer missed local consent');
  viewer.input({type: 'pointer', button: 'move', x: 0.5, y: 0.5});
  await until(() => received.length === 1, 'Consented action not delivered to fake receiver');
  host.stop();
  await until(() => v === 'available' && revoked === 1, 'Host revocation did not reach viewer');
  viewer.input({type: 'pointer', button: 'move', x: 0.3, y: 0.3});
  host.close();
  await until(() => v === 'idle', 'Stopped presentation still advertised');
  if (grants !== 1 || received.length !== 1) throw Error('A revoked action was applied');
  return true;
 } finally {
  host?.close();
  viewer?.close();
  a.close();
  b.close();
 }
}
