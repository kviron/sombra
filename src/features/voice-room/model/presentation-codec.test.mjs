import {test} from 'node:test';
import assert from 'node:assert/strict';
import {preferH264, outgoingVideo, hardwareH264} from './presentation-codec.ts';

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
 assert.equal(await hardwareH264(), false);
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
