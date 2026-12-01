import type {Sticker} from '@/shared/types';

const graphemes = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
const emoji = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
function normalizedWords(text: string) {
 const tokens: string[] = [];
 let words = '';
 const flush = () => {
  tokens.push(...(words.match(/[\p{L}\p{N}]+/gu) || []));
  words = '';
 };
 for (const {segment} of graphemes.segment(text.toLowerCase().replaceAll('ё', 'е').normalize('NFC'))) {
  if (emoji.test(segment)) {
   flush();
   tokens.push(segment.replace(/[\ufe0e\ufe0f]/gu, ''));
  } else words += segment;
 }
 flush();
 return tokens.join(' ');
}

export function findStickerSuggestions(draft: string, stickers: Sticker[], user: string, group?: string) {
 const text = normalizedWords(draft);
 if (!text || (text.length < 2 && !emoji.test(text))) return [];
 const matches = [];
 for (const sticker of stickers) {
  if (
   sticker.archived ||
   (sticker.group ? sticker.group !== group : sticker.owner !== user && sticker.packInstalled !== true)
  )
   continue;
  let longest = 0;
  for (const keyword of [sticker.name, ...(sticker.keywords || [])]) {
   const phrase = normalizedWords(keyword);
   if (phrase.length > longest && (text === phrase || text.endsWith(' ' + phrase))) longest = phrase.length;
  }
  if (longest) matches.push({sticker, length: longest, replaceDraft: longest === text.length});
 }
 return matches.sort((a, b) => b.length - a.length).slice(0, 12);
}
