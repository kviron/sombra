import test from 'node:test';
import assert from 'node:assert/strict';
import {gifPublication} from './gif-link.ts';
const provider = {
 name: 'KLIPY',
 linkPrefix: 'https://klipy.com/gifs/',
 linkPrefixes: {
  gif: 'https://klipy.com/gifs/',
  clip: 'https://klipy.com/clips/',
  meme: 'https://klipy.com/static-memes/'
 }
};
test('clips and memes use provider publication links without treating arbitrary links as media', () => {
 for (const prefix of Object.values(provider.linkPrefixes)) {
  assert.equal(gifPublication(prefix + 'hello-1', provider), prefix + 'hello-1');
  for (const suffix of ['../foo', 'a?key=secret', 'a/b', 'a#hash', ''])
   assert.equal(gifPublication(prefix + suffix, provider), undefined);
 }
 assert.equal(
  gifPublication('https://klipy.com/clips/hi', {name: 'KLIPY', linkPrefix: provider.linkPrefix}),
  undefined
 );
});
