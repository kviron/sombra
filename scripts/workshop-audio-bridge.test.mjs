import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const renderer = readFileSync(new URL('../tools/workshop-web-runtime/RendererAudio.cs', import.meta.url), 'utf8');
const registration = renderer.match(/const string Init = """\r?\n([\s\S]+?)\r?\n\s*""";/)?.[1];

test('the isolated page receives a regular 128-value callback and a silent startup without audio permission', () => {
 assert.ok(registration);
 const frames = [];
 const window = {requestAnimationFrame: callback => frames.push(callback)};
 runInNewContext(registration, {window, requestAnimationFrame: window.requestAnimationFrame});
 assert.equal(window.__sombraRendererAudio(new Array(128).fill(0)), false);
 const received = [];
 window.wallpaperRegisterAudioListener(bins => received.push([...bins]));
 frames.shift()();
 assert.deepEqual(received, [new Array(128).fill(0)]);
 const stereo = new Array(128).fill(0);
 stereo[4] = 0.75;
 stereo[100] = 0.25;
 assert.equal(window.__sombraRendererAudio(stereo), true);
 assert.deepEqual(received.at(-1), stereo);
 window.wallpaperRegisterAudioListener(() => {
  throw new Error('Bad wallpaper callback');
 });
 frames.shift()();
 assert.doesNotThrow(() => window.__sombraRendererAudio(stereo));
 window.wallpaperRegisterAudioListener(undefined);
 assert.equal(window.__sombraRendererAudio(stereo), false);
 assert.equal(received.length, 2, 'The next registration replaces, rather than adds to, the old one.');
});
