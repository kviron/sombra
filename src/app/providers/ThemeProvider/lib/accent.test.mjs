import assert from 'node:assert/strict';
import {test} from 'node:test';
import {getAccentColor, getAccentForeground, normalizeAccentColor} from './accent.ts';

test('normalizes custom colors and preserves the existing preset in both themes', () => {
 assert.equal(normalizeAccentColor(' 58C7A5 '), '#58c7a5');
 assert.equal(normalizeAccentColor('#58c7'), null);
 assert.equal(getAccentColor('default', 'dark'), null);
 assert.equal(getAccentColor('blue', 'light'), '#1d4ed8');
 assert.equal(getAccentColor('blue', 'dark'), '#93b9ff');
 assert.equal(getAccentColor('#58c7a5', 'light'), '#58c7a5');
 assert.equal(getAccentColor('#58c7a5', 'dark'), '#58c7a5');
});

test('picks readable text for light, dark, and intermediate accents', () => {
 assert.equal(getAccentForeground('#c0affc'), '#000000');
 assert.equal(getAccentForeground('#6d28d9'), '#ffffff');
 assert.equal(getAccentForeground('#767676'), '#000000');
 assert.equal(getAccentForeground('#757575'), '#ffffff');
});
