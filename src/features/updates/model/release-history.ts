import bundledSnapshot from './release-history.snapshot.json' with {type: 'json'};

export const releasesPage = 'https://github.com/kviron/sombra/releases';
const apiUrl = 'https://api.github.com/repos/kviron/sombra/releases';
const CACHE_MS = 5 * 60 * 1000;
const PAGE_SIZE = 12;

export type Release = {id: number; tag: string; title: string; publishedAt?: string; prerelease: boolean};
type GithubRelease = {
 id?: unknown;
 tag_name?: unknown;
 name?: unknown;
 published_at?: unknown;
 draft?: unknown;
 prerelease?: unknown;
 body?: unknown;
};
type ReleasePage = {releases: Release[]; hasMore: boolean};

export function releaseUrl(tag: string) {
 return releasesPage + '/tag/' + encodeURIComponent(tag);
}

export function createReleaseHistory(
 request: typeof fetch = (...args) => fetch(...args),
 snapshot: readonly GithubRelease[] = bundledSnapshot
) {
 const pages = new Map<number, {expires: number; result: Promise<ReleasePage>}>();
 const bodies = new Map<number, {expires: number; result: Promise<string>}>();
 async function get(url: string) {
  const response = await request(url, {
   headers: {Accept: 'application/vnd.github+json'},
   signal: AbortSignal.timeout(12_000),
   credentials: 'omit',
   referrerPolicy: 'no-referrer'
  });
  if (!response.ok) throw new Error('GitHub: ' + response.status);
  return response;
 }

 function cached<T>(map: Map<number, {expires: number; result: Promise<T>}>, key: number, load: () => Promise<T>) {
  const current = map.get(key);
  if (current && current.expires > Date.now()) return current.result;
  const entry = {expires: Date.now() + CACHE_MS, result: load()};
  map.set(key, entry);
  void entry.result.catch(() => {
   if (map.get(key) === entry) map.delete(key);
  });
  return entry.result;
 }

 return {
  list(page: number) {
   return cached(pages, page, async () => {
    const offset = (page - 1) * PAGE_SIZE;
    const response = snapshot.length ? null : await get(apiUrl + '?per_page=' + PAGE_SIZE + '&page=' + page);
    const payload: unknown = response ? await response.json() : snapshot.slice(offset, offset + PAGE_SIZE);
    if (!Array.isArray(payload)) throw new Error('Некорректный список релизов GitHub.');
    const releases: Release[] = [];
    for (const item of payload as (GithubRelease | null)[]) {
     if (
      !item ||
      item.draft === true ||
      typeof item.tag_name !== 'string' ||
      !item.tag_name ||
      typeof item.id !== 'number' ||
      !Number.isSafeInteger(item.id) ||
      item.id < 1
     )
      continue;
     releases.push({
      id: item.id,
      tag: item.tag_name,
      title: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : item.tag_name,
      publishedAt: typeof item.published_at === 'string' ? item.published_at : undefined,
      prerelease: item.prerelease === true
     });
    }
    const hasMore = response
     ? /;\s*rel="next"/.test(response.headers.get('Link') ?? '')
     : snapshot.length > offset + PAGE_SIZE;
    return {releases, hasMore};
   });
  },
  notes(id: number) {
   return cached(bodies, id, async () => {
    const payload: unknown = snapshot.length
     ? snapshot.find(item => item.id === id)
     : await (await get(apiUrl + '/' + id)).json();
    if (!payload || typeof payload !== 'object') throw new Error('Некорректные заметки GitHub.');
    return 'body' in payload && typeof payload.body === 'string' ? payload.body.trim() : '';
   });
  }
 };
}

export const releaseHistory = createReleaseHistory();
