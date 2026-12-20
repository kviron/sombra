import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
 DEFAULT_GLASS_BLUR,
 DEFAULT_GLASS_TINT,
 MAX_GLASS_BLUR,
 parseGlassBlur,
 parseGlassColor,
 parseGlassTint
} from './glass.ts';
test('glass tint keeps zero and bounds stored values', () => {
 assert.equal(parseGlassTint('0'), 0);
 assert.equal(parseGlassTint('42'), 42);
 assert.equal(parseGlassTint('200'), 100);
 assert.equal(parseGlassTint('-1'), 0);
 for (const raw of [null, '', 'not-a-number', 'Infinity']) assert.equal(parseGlassTint(raw), DEFAULT_GLASS_TINT);
});

test('glass blur restores the old default and keeps zero within bounds', () => {
 assert.equal(parseGlassBlur('0'), 0);
 assert.equal(parseGlassBlur('7.6'), 8);
 assert.equal(parseGlassBlur('100'), MAX_GLASS_BLUR);
 assert.equal(parseGlassBlur('-5'), 0);
 for (const raw of [null, '', '12px', 'Infinity']) assert.equal(parseGlassBlur(raw), DEFAULT_GLASS_BLUR);
});

test('glass color has an explicit neutral and rejects CSS expressions', () => {
 assert.equal(parseGlassColor('#39Ab89'), '#39ab89');
 for (const raw of [null, '', 'red', '#39a', 'var(--primary)', '#ffffff80']) assert.equal(parseGlassColor(raw), null);
});
