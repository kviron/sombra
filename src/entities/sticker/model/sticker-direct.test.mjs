import assert from 'node:assert/strict';
import {test} from 'node:test';
import {directStickerPrompt} from './sticker-direct.ts';

test('direct mode accepts the exact command and preserves the description', () => {
 assert.equal(directStickerPrompt('/direct\nУдивлённая лиса\nПрозрачный фон'), 'Удивлённая лиса\nПрозрачный фон');
 assert.equal(directStickerPrompt(' /direct  '), '');
 assert.equal(directStickerPrompt('/directly лиса'), undefined);
 assert.equal(directStickerPrompt('обсудим /direct'), undefined);
});
