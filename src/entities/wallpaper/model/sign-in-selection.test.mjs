import test from 'node:test';
import assert from 'node:assert/strict';
import {allowedSignInWallpaper, desktopAppWallpaperId, signInWallpaperOwner} from './sign-in-selection.ts';

const id = 'a'.repeat(32);
const known = JSON.stringify(['https://first.example.test/api', 'me']);
const unknown = JSON.stringify(['https://first.example.test/api', 'other']);
const otherServer = JSON.stringify(['https://second.example.test/api', 'me']);
const media = {id, mime: 'video/webm', source: 'desktop'};
const wallpaper = JSON.stringify({mode: 'custom', asset: media});
const owner = JSON.stringify({scope: known, assetId: id});
const approved = {scope: known, wallpaper, owner, hidden: false};

test('a sign-in wallpaper is tied to both a server and selected profile', () => {
 assert.equal(allowedSignInWallpaper(approved), wallpaper);
 for (const scope of [undefined, unknown, otherServer]) {
  assert.equal(allowedSignInWallpaper({...approved, scope}), null);
 }
 assert.equal(allowedSignInWallpaper({...approved, hidden: true}), null);
});

test('replacement, reset or invalid cache references cannot inherit an old claim', () => {
 for (const next of [
  null,
  JSON.stringify({mode: 'none'}),
  JSON.stringify({mode: 'custom', asset: {...media, id: 'b'.repeat(32)}}),
  JSON.stringify({mode: 'custom', asset: {...media, id: 'path/to/file.mp4'}}),
  JSON.stringify({mode: 'custom', asset: {...media, url: 'https://other.example.test/video', id: 'remote-file'}}),
  JSON.stringify({mode: 'custom', asset: {...media, source: 'web'}})
 ]) {
  assert.equal(allowedSignInWallpaper({...approved, wallpaper: next}), null);
 }
 assert.equal(desktopAppWallpaperId(wallpaper), id);
 assert.equal(signInWallpaperOwner('not-json'), undefined);
});
