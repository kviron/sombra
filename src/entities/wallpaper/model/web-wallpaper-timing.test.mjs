import assert from 'node:assert/strict';
import test from 'node:test';
import {webWallpaperTimings} from './web-wallpaper-timing.ts';

test('Web FPS sample separates bridge and decode and excludes pauses', () => {
 const timing = webWallpaperTimings(3);
 assert.equal(timing.frame(1, 11, 17), undefined);
 timing.reset();
 assert.equal(timing.frame(1000, 1008, 1012), undefined);
 assert.equal(timing.frame(1020, 1028, 1032), undefined);
 assert.deepEqual(timing.frame(1040, 1048, 1052), {
  frames: 3,
  decodedFps: 50,
  averageBridgeMs: 8,
  averageDecodeMs: 4
 });
 assert.equal(timing.frame(1060, 1068, 1072), undefined);
});
