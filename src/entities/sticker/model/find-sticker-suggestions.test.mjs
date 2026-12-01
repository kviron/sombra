import {test} from 'node:test';
import assert from 'node:assert/strict';
import {findStickerSuggestions} from './find-sticker-suggestions.ts';
const sticker = keywords => ({id: 's', name: 'Привет', owner: 'me', keywords});

test('emoji keys suggest the sticker and replace a lone emoji', () => {
 for (const emoji of ['👋', '❤️', '❤', '👩‍💻', '🇷🇺', '👍🏽', '1️⃣']) {
  const found = findStickerSuggestions(emoji, [sticker([emoji])], 'me');
  assert.equal(found.length, 1, emoji);
  assert.equal(found[0].replaceDraft, true);
 }
 assert.equal(findStickerSuggestions('❤', [sticker(['❤️'])], 'me').length, 1);
});
test('emoji after text preserves text; complete graphemes do not match components', () => {
 assert.equal(findStickerSuggestions('добрый день👋', [sticker(['👋'])], 'me')[0].replaceDraft, false);
 assert.equal(findStickerSuggestions('👩‍💻', [sticker(['👩'])], 'me').length, 0);
 assert.equal(findStickerSuggestions('👍🏽', [sticker(['👍'])], 'me').length, 0);
});
test('words, eligibility and suffix matching keep working', () => {
 assert.equal(findStickerSuggestions('Ну, ПРИВЕТ!', [sticker(['привет'])], 'me').length, 1);
 assert.equal(findStickerSuggestions('а', [sticker(['а'])], 'me').length, 0);
 assert.equal(findStickerSuggestions('👋', [{...sticker(['👋']), owner: 'other'}], 'me').length, 0);
 assert.equal(findStickerSuggestions('👋', [{...sticker(['👋']), archived: true}], 'me').length, 0);
});
