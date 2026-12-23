import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createLiveKitLocalAudio} from './livekit-local-audio.ts';

function fixture() {
 let muted = false,
  stopped = false;
 const events = [];
 const audio = createLiveKitLocalAudio({
  stopped: () => stopped,
  muted: () => muted,
  publish: async track => {
   events.push('publish');
   return {
    mediaStreamTrack: track,
    mute: async function () {
     this.mediaStreamTrack.enabled = false;
     events.push('mute');
    },
    unmute: async function () {
     this.mediaStreamTrack.enabled = true;
     events.push('unmute');
    },
    replaceTrack: async function (next) {
     this.mediaStreamTrack = next;
     events.push('replace');
    }
   };
  },
  unpublish: async pub => {
   assert.equal(pub.mediaStreamTrack.enabled, false);
   events.push('unpublish');
  }
 });
 return {
  audio,
  events,
  mute: value => {
   muted = value;
  },
  stop: () => {
   stopped = true;
  }
 };
}

test('removing microphone unpublishes, reconnecting microphone publishes once', async () => {
 const {audio, events} = fixture();
 await audio.replace({enabled: true});
 await audio.replace(null);
 assert.equal(audio.publication, undefined);
 await audio.replace({enabled: true});
 assert.deepEqual(events, ['publish', 'unmute', 'unpublish', 'publish', 'unmute']);
});

test('queued replacement observes latest mute, operations retain order', async () => {
 const {audio, events, mute} = fixture();
 await audio.replace({enabled: true});
 const next = {enabled: true};
 const replacement = audio.replace(next);
 mute(true);
 await Promise.all([replacement, audio.syncMute()]);
 assert.equal(next.enabled, false);
 assert.equal(audio.publication.mediaStreamTrack, next);
 assert.deepEqual(events, ['publish', 'unmute', 'mute', 'replace', 'mute', 'mute']);
});

test('stopped call cannot publish queued input', async () => {
 const {audio, stop, events} = fixture();
 const pending = audio.replace({enabled: true});
 stop();
 await pending;
 assert.deepEqual(events, []);
});

test('failed publish does not poison retry queue', async () => {
 let fail = true;
 const audio = createLiveKitLocalAudio({
  stopped: () => false,
  muted: () => false,
  publish: async track => {
   if (fail) throw Error('publish failed');
   return {mediaStreamTrack: track, mute: async () => {}, unmute: async () => {}, replaceTrack: async () => {}};
  },
  unpublish: async () => {}
 });
 await assert.rejects(audio.replace({enabled: true}));
 fail = false;
 await audio.replace({enabled: true});
 assert.ok(audio.publication);
});

test('mute while async replacement runs remains muted after replacement completes', async () => {
 let desired = false;
 let complete;
 let started;
 const entered = new Promise(resolve => {
  started = resolve;
 });
 const hold = new Promise(resolve => {
  complete = resolve;
 });
 const audio = createLiveKitLocalAudio({
  stopped: () => false,
  muted: () => desired,
  publish: async track => ({
   mediaStreamTrack: track,
   mute: async function () {
    this.mediaStreamTrack.enabled = false;
   },
   unmute: async function () {
    this.mediaStreamTrack.enabled = true;
   },
   replaceTrack: async function (next) {
    started();
    await hold;
    this.mediaStreamTrack = next;
   }
  }),
  unpublish: async () => {}
 });
 await audio.replace({enabled: true});
 const next = {enabled: true};
 const replacement = audio.replace(next);
 await entered;
 desired = true;
 const mute = audio.syncMute();
 complete();
 await Promise.all([replacement, mute]);
 assert.equal(next.enabled, false);
});
