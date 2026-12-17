import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PeerConnection} from './index.ts';

class Stream {
 tracks = new Set();
 addTrack(track) {
  this.tracks.add(track);
 }
 removeTrack(track) {
  this.tracks.delete(track);
 }
 getTracks() {
  return [...this.tracks];
 }
 getAudioTracks() {
  return this.getTracks().filter(t => t.kind === 'audio');
 }
 getVideoTracks() {
  return this.getTracks().filter(t => t.kind === 'video');
 }
}

class Connection {
 transceivers = [];
 closes = 0;
 getTransceivers() {
  return this.transceivers;
 }
 addTransceiver(input, {direction}) {
  const track = typeof input === 'string' ? null : input;
  this.transceivers.push({
   direction,
   receiver: {track: {kind: track?.kind ?? input}},
   sender: {
    track,
    async replaceTrack(next) {
     this.track = next;
    }
   }
  });
 }
 close() {
  this.closes++;
 }
}

function fixture(t) {
 const original = [globalThis.RTCPeerConnection, globalThis.MediaStream];
 globalThis.RTCPeerConnection = Connection;
 globalThis.MediaStream = Stream;
 const streams = [];
 const peer = new PeerConnection({}, remote => streams.push(remote));
 t.after(() => {
  peer.close();
  [globalThis.RTCPeerConnection, globalThis.MediaStream] = original;
 });
 return {peer, pc: peer.pc, streams};
}

test('offer reserves both directions and a video sender can switch between camera and presentation', async t => {
 const {peer, pc} = fixture(t);
 const local = new Stream();
 const mic = {kind: 'audio'},
  camera = {kind: 'video'},
  screen = {kind: 'video'};
 local.addTrack(mic);
 peer.prepareOffer(local);
 const [audio, video] = pc.transceivers;
 assert.equal(audio.sender.track, mic);
 assert.equal(video.sender.track, null);
 await peer.replaceTrack('video', camera);
 assert.equal(video.sender.track, camera);
 await peer.replaceTrack('video', screen);
 assert.equal(video.sender.track, screen);
 await peer.replaceTrack('video', null);
 assert.equal(video.sender.track, null);
 assert.equal(audio.sender.track, mic);
});

test('answer attaches only available tracks, including camera without microphone', async t => {
 const {peer, pc} = fixture(t);
 const local = new Stream();
 const camera = {kind: 'video'};
 local.addTrack(camera);
 for (const kind of ['audio', 'video']) pc.addTransceiver(kind, {direction: 'recvonly'});
 await peer.prepareAnswer(local);
 assert.ok(pc.transceivers.every(t => t.direction === 'sendrecv'));
 assert.equal(pc.transceivers[0].sender.track, null);
 assert.equal(pc.transceivers[1].sender.track, camera);
});

test('a replacement receiver keeps stream identity and a late track cannot escape close', t => {
 const {peer, pc, streams} = fixture(t);
 const audio = {kind: 'audio'},
  video = {kind: 'video'};
 const ontrack = pc.ontrack;
 for (const track of [{kind: 'audio'}, video, audio]) ontrack({track});
 peer.close();
 peer.close();
 ontrack({track: {kind: 'video'}});
 assert.equal(pc.closes, 1);
 assert.equal(streams.length, 3);
 assert.ok(streams.every(stream => stream === peer.remote));
 assert.deepEqual(peer.remote.getTracks(), [video, audio]);
});
