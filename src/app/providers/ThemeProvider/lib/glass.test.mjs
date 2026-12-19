import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_GLASS_TINT, parseGlassTint} from './glass.ts';
test('glass tint keeps zero and bounds stored values', () => {
 assert.equal(parseGlassTint('0'), 0);
 assert.equal(parseGlassTint('42'), 42);
 assert.equal(parseGlassTint('200'), 100);
 assert.equal(parseGlassTint('-1'), 0);
 for (const raw of [null, '', 'not-a-number', 'Infinity']) assert.equal(parseGlassTint(raw), DEFAULT_GLASS_TINT);
});
