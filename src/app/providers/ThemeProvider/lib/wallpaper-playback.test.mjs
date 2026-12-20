import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
const require = createRequire(import.meta.url);
const ts = require('typescript');
const exported = ts.transpileModule(readFileSync(new URL('./wallpaper-playback.ts', import.meta.url), 'utf8'), {
 compilerOptions: {module: ts.ModuleKind.CommonJS}
}).outputText;
const key = 'sombra.wallpaper.playback.v1';
function open(saved, unreadable = false) {
 const module = {exports: {}};
 const observed = {};
 runInNewContext(exported, {
  module,
  exports: module.exports,
  require(name) {
   if (name === 'react') return {useSyncExternalStore: (_subscribe, current) => current()};
   if (name === '@/entities/wallpaper')
    return {
     normalizeWallpaperPause: value => ({
      pauseWhenInactive: value?.pauseWhenInactive === true,
      pauseWhenHidden: value?.pauseWhenHidden !== false
     })
    };
   throw Error(name);
  },
  localStorage: {
   getItem(name) {
    assert.equal(name, key);
    if (unreadable) throw Error('disabled storage');
    return saved;
   },
   setItem(name, payload) {
    assert.equal(name, key);
    observed.payload = JSON.parse(payload);
   }
  }
 });
 return {state: module.exports.useWallpaperPlayback, save: module.exports.setWallpaperPlayback, observed};
}
test('new playback defaults to audio on, with no unsolicited storage write', () => {
 const prefs = open(null);
 assert.equal(prefs.state().audioReactive, true);
 assert.equal(prefs.observed.payload, undefined);
});
test('existing explicit off survives updates and a reload', () => {
 const prefs = open('{"audioReactive":false,"brightness":52}');
 assert.equal(prefs.state().audioReactive, false);
 prefs.save({...prefs.state(), frameRate: 60});
 assert.deepEqual(
  [open(JSON.stringify(prefs.observed.payload)).state().audioReactive, prefs.observed.payload.brightness],
  [false, 52]
 );
});
test('explicit on is kept; legacy, invalid and unreadable records do not become an opt-in', () => {
 assert.equal(open('{"audioReactive":true}').state().audioReactive, true);
 for (const saved of ['{}', '{"brightness":93}', '{"audioReactive":"true"}', '[', 'null'])
  assert.equal(open(saved).state().audioReactive, false);
 assert.equal(open(null, true).state().audioReactive, false);
});

test('media metadata defaults on only with no saved playback record', () => {
 const fresh = open(null);
 assert.equal(fresh.state().mediaMetadata, true);
 assert.equal(fresh.observed.payload, undefined);
 for (const saved of ['{}', '{"audioReactive":true}', '{"mediaMetadata":"true"}', '[', 'null'])
  assert.equal(open(saved).state().mediaMetadata, false);
 assert.equal(open(null, true).state().mediaMetadata, false);
});

test('both explicit media choices survive unrelated edits and reload independently of audio', () => {
 for (const mediaMetadata of [false, true]) {
  const prefs = open(JSON.stringify({mediaMetadata, audioReactive: !mediaMetadata}));
  assert.equal(prefs.state().mediaMetadata, mediaMetadata);
  prefs.save({...prefs.state(), frameRate: 60});
  assert.equal(prefs.observed.payload.mediaMetadata, mediaMetadata);
  const reloaded = open(JSON.stringify(prefs.observed.payload)).state();
  assert.equal(reloaded.mediaMetadata, mediaMetadata);
  assert.equal(reloaded.audioReactive, !mediaMetadata);
  assert.equal(reloaded.frameRate, 60);
 }
});
