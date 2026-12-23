import {test} from 'node:test';
import assert from 'node:assert/strict';
import {playbackGainCurve, playbackNormalizedGain} from './playback-gain.ts';

test('quiet signals retain linear gain and loud signals stay within full scale', () => {
 const curve = playbackGainCurve();
 const sample = (x, volume) => curve[Math.round(((x * playbackNormalizedGain(volume) + 1) * (curve.length - 1)) / 2)];
 assert.equal(sample(0.5, 0), 0);
 assert.ok(Math.abs(sample(0.125, 100) - 0.125) < 0.002);
 assert.ok(Math.abs(sample(0.125, 200) - 0.25) < 0.002);
 assert.ok(sample(0.8, 200) > 0.8 && sample(0.8, 200) < 0.99);
 assert.ok(sample(1, 200) > sample(0.8, 200));
 assert.ok(Math.abs(sample(-1, 400)) < 0.99);
 assert.equal(playbackNormalizedGain(Infinity), 0);
});
