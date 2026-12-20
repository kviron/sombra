import {test} from 'node:test';
import assert from 'node:assert/strict';
import {groupScope, parseSelection, sniff} from './selection.ts';

test('wallpaper scope separates server, account and group', () => {
 const key = groupScope('one', 'me', 'g');
 assert.notEqual(key, groupScope('two', 'me', 'g'));
 assert.notEqual(key, groupScope('one', 'other', 'g'));
 assert.notEqual(key, groupScope('one', 'me', 'other'));
 assert.notEqual(groupScope('a', 'b:c', 'd'), groupScope('a:b', 'c', 'd'));
});
test('wallpaper validates cache references and passive file signatures', () => {
 assert.equal(
  parseSelection('{"mode":"custom","asset":{"id":"../x","source":"desktop","mime":"image/png"}}'),
  undefined
 );
 assert.deepEqual(parseSelection('{"mode":"none"}'), {mode: 'none'});
 assert.equal(sniff(Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])), 'image/png');
 assert.equal(sniff(Uint8Array.from([26, 69, 223, 163])), 'video/webm');
 assert.equal(sniff(new TextEncoder().encode('<html>')), undefined);
});
