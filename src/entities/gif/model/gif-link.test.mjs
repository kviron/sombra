import test from 'node:test';
import assert from 'node:assert/strict';
import {gifPublication} from './gif-link.ts';

test('only standalone links from the configured GIF provider become previews', () => {
 const provider = {name: 'Example', linkPrefix: 'https://gif.example/gifs/'};
 const link = 'https://gif.example/gifs/cat-123';
 assert.equal(gifPublication(`  ${link}  `, provider), link);
 assert.equal(gifPublication(link), undefined);
 assert.equal(gifPublication(`Смотри ${link}`, provider), undefined);
 assert.equal(gifPublication(`${link}?tracking=1`, provider), undefined);
 assert.equal(gifPublication('https://gif.example.other.test/gifs/cat-123', provider), undefined);
});
