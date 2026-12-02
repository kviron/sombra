import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readRoomMusicVolume, saveRoomMusicVolume} from './room-music-volume.ts';

test('громкость музыки по умолчанию составляет 20%, а выбранная громкость сохраняется', t => {
 const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
 const values = new Map();
 Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
   getItem: key => values.get(key) ?? null,
   setItem: (key, value) => values.set(key, value)
  }
 });
 t.after(() => {
  if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
  else delete globalThis.localStorage;
 });

 assert.equal(readRoomMusicVolume(), 20);
 saveRoomMusicVolume(70);
 assert.equal(readRoomMusicVolume(), 70);
 saveRoomMusicVolume(0);
 assert.equal(readRoomMusicVolume(), 0);
});
