import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWallpaperWebStats, subscribeWallpaperWebStats} from './wallpaper-render-stats.ts';

test('a rolling sample reports confirmed frames and actual extent only for the presented layer', () => {
 const visible = {closest: () => true};
 const staged = {closest: () => false};
 const events = [];
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 try {
  const wgc = createWallpaperWebStats(visible, 'WGC');
  createWallpaperWebStats(staged, 'PNG').frame(10, 10, 0);
  for (let i = 0; i <= 30; i++) wgc.frame(1920, 1080, i * (1000 / 30));
  assert.deepEqual(events, [null, {fps: 30, width: 1920, height: 1080, backend: 'WGC'}]);
  const png = createWallpaperWebStats({closest: () => true}, 'PNG');
  png.frame(960, 540, 1200);
  assert.equal(events.at(-1), null);
  wgc.reset();
  assert.equal(events.length, 3);
  png.reset();
  assert.equal(events.length, 4);
 } finally {
  stop();
 }
});
