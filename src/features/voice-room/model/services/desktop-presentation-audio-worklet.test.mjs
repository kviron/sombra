import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
function receiver() {
 let processor;
 const sent = [];
 class AudioWorkletProcessor {
  port = {
   postMessage(value) {
    sent.push(value);
   }
  };
 }
 runInNewContext(readFileSync(new URL('./desktop-presentation-audio-worklet.js', import.meta.url), 'utf8'), {
  AudioWorkletProcessor,
  Float32Array,
  registerProcessor(_, ctor) {
   processor = new ctor();
  }
 });
 return {
  sent,
  feed(samples) {
   processor.port.onmessage({data: new Float32Array(samples)});
  },
  render(n = 128) {
   const left = new Float32Array(n),
    right = new Float32Array(n);
   processor.process([], [[left, right]]);
   return [Array.from(left), Array.from(right)];
  }
 };
}
test('native stereo channels are kept separate; underrun filled with silence, no replay', () => {
 const r = receiver();
 r.feed([0.25, -0.25, 0.5, -0.5]);
 assert.deepEqual(r.render(4), [
  [0.25, 0.5, 0, 0],
  [-0.25, -0.5, 0, 0]
 ]);
 assert.deepEqual(r.render(1), [[0], [0]]);
 assert.deepEqual(r.sent, ['ready']);
});
test('new data discards old queued audio and repairs nonfinite samples', () => {
 const r = receiver();
 r.feed(new Float32Array(2 * 5760).fill(0.25));
 r.feed([0.5, -0.5, Infinity, NaN]);
 const [left, right] = r.render(5760);
 assert.equal(left.length, 5760);
 assert.deepEqual(left.slice(-2), [0.5, 0]);
 assert.deepEqual(right.slice(-2), [-0.5, 0]);
 assert.deepEqual(r.render(1), [[0], [0]]);
});
