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

function fixture(t, share = false) {
 const original = [globalThis.RTCPeerConnection, globalThis.MediaStream];
 globalThis.RTCPeerConnection = Connection;
 globalThis.MediaStream = Stream;
 const streams = [];
 const shares = [];
 const peer = new PeerConnection({}, remote => streams.push(remote), share ? remote => shares.push(remote) : undefined);
 t.after(() => {
  peer.close();
  [globalThis.RTCPeerConnection, globalThis.MediaStream] = original;
 });
 return {peer, pc: peer.pc, streams, shares};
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

test('share audio is reserved separately from mic, replaced and detached independently', async t => {
 const {peer, pc} = fixture(t, true);
 const local = new Stream(),
  mic = {kind: 'audio'},
  share = {kind: 'audio'};
 local.addTrack(mic);
 peer.prepareOffer(local);
 const [first, video, third] = pc.transceivers;
 assert.equal(pc.transceivers.length, 3);
 assert.equal(first.sender.track, mic);
 assert.equal(video.sender.track, null);
 assert.equal(third.sender.track, null);
 await peer.replacePresentationAudio(share);
 assert.equal(third.sender.track, share);
 await peer.replaceTrack('audio', null);
 assert.equal(first.sender.track, null);
 assert.equal(third.sender.track, share);
 await peer.replacePresentationAudio(null);
 assert.equal(third.sender.track, null);
});

test('legacy voice accepts the microphone before the transceiver list is populated', t => {
 const {pc, streams} = fixture(t);
 const mic = {kind: 'audio'};
 pc.ontrack({track: mic, transceiver: {receiver: {track: mic}}});
 assert.equal(streams[0].getAudioTracks()[0], mic);
 for (const kind of ['audio', 'audio']) pc.addTransceiver(kind, {direction: 'sendrecv'});
 pc.ontrack({track: pc.transceivers[1].receiver.track, transceiver: pc.transceivers[1]});
 assert.equal(streams.length, 1);
});

test('unsupported or unexpected extra audio never duplicates mic', async t => {
 const {peer, pc} = fixture(t);
 const local = new Stream(),
  mic = {kind: 'audio'};
 local.addTrack(mic);
 for (const kind of ['audio', 'video', 'audio', 'audio']) pc.addTransceiver(kind, {direction: 'sendrecv'});
 await peer.prepareAnswer(local, () => ({kind: 'audio'}));
 assert.equal(pc.transceivers[0].sender.track, mic);
 assert.equal(pc.transceivers[2].direction, 'inactive');
 assert.equal(pc.transceivers[3].direction, 'inactive');
 assert.equal(pc.transceivers[2].sender.track, null);
 assert.equal(pc.transceivers[3].sender.track, null);
});

test('compatible answers attach only latest share track, and receive it independently', async t => {
 const {peer, pc, streams, shares} = fixture(t, true);
 const local = new Stream(),
  mic = {kind: 'audio'},
  share = {kind: 'audio'};
 local.addTrack(mic);
 for (const kind of ['audio', 'video', 'audio', 'audio']) pc.addTransceiver(kind, {direction: 'sendrecv'});
 await peer.prepareAnswer(local, () => share);
 assert.equal(pc.transceivers[0].sender.track, mic);
 assert.equal(pc.transceivers[2].sender.track, share);
 assert.equal(pc.transceivers[3].sender.track, null);
 const received = Object.assign(new EventTarget(), {kind: 'audio', readyState: 'live', muted: true});
 pc.ontrack({track: received, transceiver: pc.transceivers[2]});
 assert.equal(shares.at(-1), null);
 assert.equal(streams.length, 0);
 received.muted = false;
 received.dispatchEvent(new Event('unmute'));
 assert.equal(shares.at(-1).getAudioTracks()[0], received);
 assert.equal(peer.remote.getAudioTracks().length, 0);
 received.muted = true;
 received.dispatchEvent(new Event('mute'));
 assert.equal(shares.at(-1), null);
 peer.close();
 const updates = shares.length;
 received.muted = false;
 received.dispatchEvent(new Event('unmute'));
 assert.equal(shares.length, updates);
});
