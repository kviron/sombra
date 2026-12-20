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

test('WGC timing reports p95 from the active sample and excludes invalid values', () => {
 const stats = createWallpaperWebStats({closest: () => true}, 'WGC');
 const events = [];
 assert.equal(stats.enabled(), false);
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 try {
  assert.equal(stats.enabled(), true);
  for (let i = 0; i <= 20; i++) {
   const sample = {pointerUs: i, captureUs: i * 10, postUs: i * 20, canvasUs: i * 30, ackUs: i * 40};
   stats.frame(960, 720, i * 45, i === 4 ? {...sample, ackUs: -1} : sample);
  }
  assert.deepEqual(events.at(-1), {
   fps: 22,
   width: 960,
   height: 720,
   backend: 'WGC',
   p95: {pointerUs: 20, captureUs: 200, postUs: 400, canvasUs: 600, ackUs: 800}
  });
  stats.reset();
  assert.equal(events.at(-1), null);
 } finally {
  stop();
 }
});
