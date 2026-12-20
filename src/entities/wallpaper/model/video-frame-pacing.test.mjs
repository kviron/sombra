import assert from 'node:assert/strict';
import test from 'node:test';
import {nextWallpaperFrameTime, wallpaperCanvasSize} from './video-frame-pacing.ts';

function samples(sourceRate, limit) {
 let due = Number.NEGATIVE_INFINITY;
 let draws = 0;
 for (let frame = 0; frame < sourceRate * 4; frame++) {
  const time = (frame * 1000) / sourceRate + (frame % 2 ? 0.2 : 0);
  const next = nextWallpaperFrameTime(time, due, 1000 / limit);
  if (next !== undefined) {
   draws++;
   due = next;
  }
 }
 return draws;
}

test('wallpaper output skips frames when the source exceeds the chosen maximum', () => {
 for (const limit of [15, 30, 60]) assert.equal(samples(120, limit), limit * 4);
 assert.equal(samples(24, 60), 96);
 assert.equal(samples(60, 30), 120);
});

test('a 60 FPS cap keeps its phase with fractional refresh ticks', () => {
 for (const refresh of [60, 120, 144]) assert.equal(samples(refresh, 60), 240);
 assert.equal(nextWallpaperFrameTime(16, 0, 0), 16);
});

test('a late callback does not lead to catch-up repaints', () => {
 const afterStall = nextWallpaperFrameTime(1000, 50, 1000 / 30);
 assert.equal(nextWallpaperFrameTime(1008, afterStall, 1000 / 30), undefined);
});

test('large canvas copies have bounded pixels and keep the source aspect ratio', () => {
 assert.deepEqual(wallpaperCanvasSize(640, 360), {width: 640, height: 360});
 assert.deepEqual(wallpaperCanvasSize(3840, 2160), {width: 1920, height: 1080});
 assert.deepEqual(wallpaperCanvasSize(2160, 3840), {width: 1080, height: 1920});
});
