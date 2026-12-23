import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preferH264, outgoingVideo, createVideoCodecPolicy} from './presentation-codec.ts';

test('keep fallback codecs and report measured encoding', async t => {
 const codecs = ['video/VP8', 'video/H264', 'video/rtx'].map(mimeType => ({mimeType}));
 t.after(() => {
  delete globalThis.RTCRtpReceiver;
  delete globalThis.VideoEncoder;
 });
 globalThis.RTCRtpReceiver = {getCapabilities: () => ({codecs})};
 globalThis.VideoEncoder = {
  isConfigSupported: async () => {
   throw Error('unavailable');
  }
 };
 const policy = createVideoCodecPolicy();
 const warm = policy.forFirstDescription(true);
 assert.equal(policy.forFirstDescription(true), warm);
 assert.equal(await warm, false);
 let ordered;
 preferH264({setCodecPreferences: list => (ordered = list)});
 assert.deepEqual(ordered, [codecs[1], codecs[0], codecs[2]]);
 const stats = new Map([
  ['codec', codecs[1]],
  [
   'video',
   {
    type: 'outbound-rtp',
    kind: 'video',
    frameWidth: 1920,
    frameHeight: 1080,
    framesPerSecond: 55,
    codecId: 'codec',
    powerEfficientEncoder: true
   }
  ]
 ]);
 assert.equal(outgoingVideo(stats), 'H264 · GPU · 1920×1080 · 55 к/с');
});

test('only explicit video initiates a probe; voice never waits and can reuse a confirmed result', async () => {
 let count = 0,
  release;
 const policy = createVideoCodecPolicy(() => {
  count++;
  return new Promise(resolve => (release = resolve));
 });
 assert.equal(policy.forFirstDescription(false), false);
 assert.equal(count, 0);
 const pending = policy.forFirstDescription(true);
 assert.equal(policy.forFirstDescription(false), false);
 assert.equal(count, 1);
 release(true);
 assert.equal(await pending, true);
 assert.equal(policy.forFirstDescription(false), true);
 assert.equal(count, 1);
});
