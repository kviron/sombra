import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeWallpaperPause, shouldPauseWallpaper} from './playback-policy.ts';

test('legacy focus choice survives while previously unconditional hidden pause stays enabled', () => {
 assert.deepEqual(normalizeWallpaperPause(), {pauseWhenInactive: false, pauseWhenHidden: true});
 assert.deepEqual(normalizeWallpaperPause({pauseWhenInactive: true}), {pauseWhenInactive: true, pauseWhenHidden: true});
 assert.deepEqual(normalizeWallpaperPause({pauseWhenHidden: false}), {
  pauseWhenInactive: false,
  pauseWhenHidden: false
 });
});

test('visible unfocused and hidden states are independent; reduced motion always pauses', () => {
 for (const pauseWhenInactive of [false, true]) {
  for (const pauseWhenHidden of [false, true]) {
   const options = {pauseWhenInactive, pauseWhenHidden};
   assert.equal(shouldPauseWallpaper(options, {focused: true, hidden: false, reducedMotion: false}), false);
   assert.equal(
    shouldPauseWallpaper(options, {focused: false, hidden: false, reducedMotion: false}),
    pauseWhenInactive
   );
   assert.equal(shouldPauseWallpaper(options, {focused: true, hidden: true, reducedMotion: false}), pauseWhenHidden);
   assert.equal(
    shouldPauseWallpaper(options, {focused: false, hidden: true, reducedMotion: false}),
    pauseWhenInactive || pauseWhenHidden
   );
   assert.equal(shouldPauseWallpaper(options, {focused: true, hidden: false, reducedMotion: true}), true);
  }
 }
});
