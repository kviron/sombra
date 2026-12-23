import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';

const renderer = readFileSync(new URL('../tools/workshop-web-runtime/RendererMedia.cs', import.meta.url), 'utf8');
const registration = renderer.match(/const string Init = """\r?\n([\s\S]+?)\r?\n\s*""";/)?.[1];

test('the official media callbacks receive single latest snapshots and clear on expiry or revocation', () => {
 assert.ok(registration);
 const microtasks = [];
 const timeouts = new Map();
 let seq = 0;
 const window = {};
 runInNewContext(registration, {
  window,
  queueMicrotask: cb => microtasks.push(cb),
  setTimeout: cb => {
   timeouts.set(++seq, cb);
   return seq;
  },
  clearTimeout: id => timeouts.delete(id)
 });
 const flush = () => {
  while (microtasks.length) microtasks.shift()();
 };
 const received = {properties: [], thumbnail: [], playback: [], status: []};
 const snapshot = {
  Enabled: true,
  State: 1,
  Title: '</script> "Track"',
  Artist: 'Artist',
  AlbumTitle: 'Album',
  Thumbnail: 'AAAA'
 };
 assert.equal(window.__sombraRendererMedia(), 0);
 window.wallpaperRegisterMediaPropertiesListener(event => received.properties.push({...event}));
 window.wallpaperRegisterMediaThumbnailListener(event => received.thumbnail.push(event.thumbnail));
 window.wallpaperRegisterMediaPlaybackListener(event => received.playback.push(event.state));
 window.wallpaperRegisterMediaStatusListener(event => received.status.push(event.enabled));
 flush();
 assert.deepEqual(received.status, [false]);
 assert.deepEqual(received.playback, [0]);
 assert.equal(received.properties.at(-1).title, '');
 assert.equal(received.thumbnail.at(-1), 'data:image/png;base64,');
 assert.equal(window.__sombraRendererMedia(snapshot, 1500), 15);
 assert.equal(received.properties.at(-1).title, snapshot.Title);
 assert.equal(received.properties.at(-1).albumTitle, snapshot.AlbumTitle);
 assert.equal(received.properties.at(-1).genres, '');
 assert.equal(received.thumbnail.at(-1), 'data:image/png;base64,AAAA');
 assert.deepEqual(received.status, [false, true]);
 assert.deepEqual(received.playback, [0, 1]);
 assert.equal(window.__sombraRendererMedia({...snapshot, State: 2}, 1200), 15);
 assert.deepEqual(received.playback, [0, 1, 2]);
 assert.equal(received.properties.length, 2, 'identical property payload is not rendered twice');
 let late;
 window.wallpaperRegisterMediaPropertiesListener(event => {
  late = event.title;
 });
 flush();
 assert.equal(late, snapshot.Title);
 assert.equal(timeouts.size, 1, 'a newer snapshot replaces its watchdog');
 for (const expire of timeouts.values()) expire();
 assert.equal(late, '');
 assert.deepEqual(received.status, [false, true, false]);
 assert.deepEqual(received.playback, [0, 1, 2, 0]);
 window.wallpaperRegisterMediaThumbnailListener(null);
 assert.equal(window.__sombraRendererMedia(snapshot, 1500), 13);
 assert.equal(window.__sombraRendererMedia(null), 13);
 assert.equal(late, '');
 assert.equal(timeouts.size, 0);
 assert.equal(received.properties.length, 2, 'registration replaces the prior callback');
});
