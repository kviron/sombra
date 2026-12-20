import {test} from 'node:test';
import assert from 'node:assert/strict';
import {wallpaperPointer} from './web-wallpaper-pointer.ts';

const box = {left: 200, top: 100, width: 400, height: 200};
const image = {width: 800, height: 400};
const move = {isTrusted: true, pointerType: 'mouse', isPrimary: true, buttons: 0, clientX: 300, clientY: 250};

test('wallpaper movement uses CSS ratios regardless of display scale', () => {
 assert.deepEqual(wallpaperPointer(move, box, image), {x: 256, y: 767});
 assert.deepEqual(wallpaperPointer({...move, clientX: 200, clientY: 100}, box, image), {x: 0, y: 0});
 assert.deepEqual(wallpaperPointer({...move, clientX: 600, clientY: 300}, box, image), {x: 1023, y: 1023});
});
test('after resize the content coordinates account for object-cover cropping', () => {
 assert.deepEqual(wallpaperPointer({...move, clientX: 200}, box, {width: 1600, height: 400}), {x: 256, y: 767});
});
test('untrusted, non-mouse, drag, out-of-window and missing surfaces provide no sample', () => {
 for (const m of [{isTrusted:false}, {pointerType:'pen'}, {pointerType:'touch'}, {isPrimary:false}, {buttons:1}, {clientX:199}, {clientY:Infinity}])
  assert.equal(wallpaperPointer({...move,...m},box,image),undefined);
 assert.equal(wallpaperPointer(move,box,{...image,width:0}),undefined);
});
