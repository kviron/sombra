import type {GifProvider} from '@/shared/types/gifs';

export function gifPublication(text: string, provider?: GifProvider) {
 const link = text.trim();
 if (!provider) return;
 const prefixes = new Set([provider.linkPrefix, ...Object.values(provider.linkPrefixes || {})]);
 for (const prefix of prefixes) {
  if (!prefix || !link.startsWith(prefix)) continue;
  const slug = link.slice(prefix.length);
  if (/^[A-Za-z0-9_-]{1,160}$/.test(slug)) return link;
 }
}
