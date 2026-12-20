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
   const sample = {
    pointerUs: i,
    captureUs: i * 10,
    postUs: i * 20,
    alphaUs: i * 5,
    dispatchUs: i * 6,
    copyUs: i * 7,
    scriptPostUs: i * 8,
    canvasUs: i * 30,
    ackUs: i * 40,
    requestUs: i * 50,
    idleUs: i * 60
   };
   stats.frame(960, 720, i * 45, i === 4 ? {...sample, ackUs: -1} : sample);
  }
  assert.deepEqual(events.at(-1), {
   fps: 22,
   width: 960,
   height: 720,
   backend: 'WGC',
   p95: {
    pointerUs: 20,
    captureUs: 200,
    postUs: 400,
    alphaUs: 100,
    dispatchUs: 120,
    copyUs: 140,
    scriptPostUs: 160,
    canvasUs: 600,
    ackUs: 800,
    requestUs: 1000,
    idleUs: 1200
   }
  });
  stats.reset();
  assert.equal(events.at(-1), null);
 } finally {
  stop();
 }
});

test('video counts the presentation counter delta rather than video callbacks', () => {
 const events = [];
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 const video = createWallpaperWebStats({closest: () => true}, 'Video');
 try {
  video.frame(3840, 2160, 0, undefined, 100);
  video.frame(3840, 2160, 500, undefined, 115);
  video.frame(3840, 2160, 510, undefined, 115);
  video.frame(3840, 2160, 1000, undefined, 130);
  assert.deepEqual(events.at(-1), {fps: 30, width: 3840, height: 2160, backend: 'Video'});
  video.reset();
  assert.equal(events.at(-1), null);
 } finally {
  stop();
 }
});

test('scene stats are opt-in, not reported for a staging frame, and clear when paused', async () => {
 const {reportSceneWallpaperStats, watchWallpaperStatsEnabled} = await import('./wallpaper-render-stats.ts');
 const active = {closest: () => true};
 const staged = {closest: () => false};
 const events = [];
 const enabled = [];
 const previous = globalThis.document;
 globalThis.document = {hidden: false};
 const unwatch = watchWallpaperStatsEnabled(value => enabled.push(value));
 const payload = {fps: 23, width: 1440, height: 900};
 reportSceneWallpaperStats(active, payload);
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 try {
  reportSceneWallpaperStats(staged, payload);
  reportSceneWallpaperStats(active, payload);
  reportSceneWallpaperStats(active);
  assert.deepEqual(events, [{...payload, backend: 'Scene'}, null]);
 } finally {
  stop();
  unwatch();
  globalThis.document = previous;
 }
 assert.deepEqual(enabled, [false, true, false]);
});

const measured = {
 pointerUs: 0,
 captureUs: 0,
 postUs: 0,
 alphaUs: 0,
 dispatchUs: 0,
 copyUs: 0,
 scriptPostUs: 0,
 canvasUs: 0,
 ackUs: 0,
 requestUs: 0,
 idleUs: 0
};

test('WGC input counts overwritten slot frames separately from acknowledged frames', () => {
 const events = [];
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 try {
  const stats = createWallpaperWebStats({closest: () => true}, 'WGC');
  for (let i = 0; i <= 18; i++) {
   stats.frame(960, 720, i * 50, {
    ...measured,
    producer: {epoch: 1, sequence: 1 + i * 3, receivedUs: i * 50_000, readbackUs: i * 100}
   });
  }
  assert.equal(events.at(-1).fps, 20);
  assert.deepEqual(events.at(-1).producer, {fps: 60, readbackP95Us: 1800});
 } finally {
  stop();
 }
});

test('producer readings do not span capture epochs and do not appear in PNG', () => {
 const events = [];
 const stop = subscribeWallpaperWebStats(value => events.push(value));
 try {
  const stats = createWallpaperWebStats({closest: () => true}, 'WGC');
  const stamp = i =>
   i < 10
    ? {epoch: 1, sequence: 1 + i * 7, receivedUs: i * 50_000, readbackUs: 9000}
    : {epoch: 3, sequence: 1 + (i - 10) * 2, receivedUs: (i - 10) * 50_000, readbackUs: 700};
  for (let i = 0; i <= 18; i++) {
   const producer = i === 15 ? {...stamp(i), receivedUs: NaN} : i === 17 ? {...stamp(16), readbackUs: 99999} : stamp(i);
   stats.frame(960, 720, i * 50, {...measured, producer});
  }
  assert.equal(events.at(-1).fps, 20);
  assert.deepEqual(events.at(-1).producer, {fps: 40, readbackP95Us: 700});
  stats.reset();
  for (let i = 0; i <= 18; i++) stats.frame(960, 720, 1000 + i * 50, measured);
  assert.equal(events.at(-1).producer, undefined);
  const png = createWallpaperWebStats({closest: () => true}, 'PNG');
  for (let i = 0; i <= 18; i++) png.frame(960, 720, 2000 + i * 50, {...measured, producer: stamp(i)});
  assert.equal(events.at(-1).producer, undefined);
 } finally {
  stop();
 }
});
