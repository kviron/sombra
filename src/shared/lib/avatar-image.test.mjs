import assert from 'node:assert/strict';
import {afterEach, test} from 'node:test';
import {avatarBackgrounds, clipboardAvatar, emojiAvatar} from './avatar-image.ts';

const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
afterEach(() => {
 for (const [key, descriptor] of [
  ['navigator', navigatorDescriptor],
  ['document', documentDescriptor]
 ]) {
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else delete globalThis[key];
 }
});

function clipboard(read) {
 Object.defineProperty(globalThis, 'navigator', {configurable: true, value: {clipboard: {read}}});
}

test('clipboard image input explains the keyboard/file fallback when read is unavailable', async () => {
 clipboard(undefined);
 await assert.rejects(clipboardAvatar(), /Ctrl\+V/);
});

test('clipboard image input skips text and preserves the supported image MIME and bytes', async () => {
 const blob = new Blob(['image bytes'], {type: 'image/webp'});
 clipboard(async () => [
  {
   types: ['text/plain'],
   getType() {
    throw new Error('Text should be skipped');
   }
  },
  {
   types: ['text/html', 'image/webp'],
   async getType(type) {
    assert.equal(type, 'image/webp');
    return blob;
   }
  }
 ]);
 const file = await clipboardAvatar();
 assert.ok(file instanceof File);
 assert.equal(file.type, 'image/webp');
 assert.equal(await file.text(), 'image bytes');
});

test('clipboard without supported images and denied permissions remain visible failures', async () => {
 clipboard(async () => [{types: ['text/plain']}]);
 await assert.rejects(clipboardAvatar(), /нет изображения/);
 clipboard(async () => {
  throw new Error('Permission denied');
 });
 await assert.rejects(clipboardAvatar(), /Permission denied/);
});

test('emoji avatar draws a square PNG with both gradient and custom solid color backgrounds', () => {
 const stops = [];
 const draws = [];
 const context = {
  createLinearGradient: () => ({addColorStop: (...args) => stops.push(args)}),
  fillRect: (...args) => draws.push(args),
  fillText: (...args) => draws.push(args)
 };
 const canvas = {
  getContext: () => context,
  toDataURL: mime => {
   assert.equal(mime, 'image/png');
   return 'data:image/png;base64,avatar';
  }
 };
 Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {
   createElement: tag => {
    assert.equal(tag, 'canvas');
    return canvas;
   }
  }
 });
 assert.equal(emojiAvatar('🌙', avatarBackgrounds[0]), 'data:image/png;base64,avatar');
 assert.equal(canvas.width, 256);
 assert.equal(canvas.height, 256);
 assert.deepEqual(stops, [
  [0, avatarBackgrounds[0][0]],
  [1, avatarBackgrounds[0][1]]
 ]);
 assert.deepEqual(draws, [
  [0, 0, 256, 256],
  ['🌙', 128, 139]
 ]);
 stops.length = 0;
 emojiAvatar('⭐', ['#123456']);
 assert.deepEqual(stops, [
  [0, '#123456'],
  [1, '#123456']
 ]);
});

test('emoji avatar reports an unavailable canvas context', () => {
 Object.defineProperty(globalThis, 'document', {
  configurable: true,
  value: {createElement: () => ({getContext: () => null})}
 });
 assert.throws(() => emojiAvatar('⭐', avatarBackgrounds[0]), /Не удалось создать аватар/);
});
