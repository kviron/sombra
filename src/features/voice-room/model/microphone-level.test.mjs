import {test} from 'node:test';
import assert from 'node:assert/strict';
import {microphoneLevel, microphoneSignal} from './microphone-level.ts';

test('silence and inaudible noise leave microphone meter empty', () => {
 assert.equal(microphoneLevel(new Float32Array(512)), 0);
 assert.equal(microphoneLevel(new Float32Array(512).fill(0.00001)), 0);
 assert.equal(microphoneLevel(new Float32Array()), 0);
});

test('meter follows RMS energy and microphone gain', () => {
 const tone = amplitude => Float32Array.from({length: 512}, (_, i) => amplitude * Math.sin((i * Math.PI) / 16));
 const quiet = microphoneLevel(tone(0.02)),
  loud = microphoneLevel(tone(0.2));
 assert(quiet > 0 && quiet < loud && loud < 1);
 assert(microphoneLevel(tone(0.02), 2) > quiet);
 assert.equal(microphoneLevel(tone(0.2), 0), 0);
 assert.equal(microphoneLevel(tone(2), 4), 1);
});

test('microphone test detects quiet speech and brief clipping after gain', () => {
 const samples = new Float32Array(512).fill(0.005);
 assert.equal(microphoneSignal(samples, 1), 'quiet');
 samples.fill(0.08);
 assert.equal(microphoneSignal(samples, 2), 'ok');
 samples[30] = -0.51;
 assert.equal(microphoneSignal(samples, 2), 'clipping');
});
