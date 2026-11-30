import type {GifProvider} from '@/shared/types/gifs';

export function gifPublication(text: string, provider?: GifProvider) {
 const link = text.trim();
 if (!provider || !link.startsWith(provider.linkPrefix)) return;
 const slug = link.slice(provider.linkPrefix.length);
 if (/^[A-Za-z0-9_-]{1,160}$/.test(slug)) return link;
}
