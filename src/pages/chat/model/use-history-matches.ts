import {useEffect, useState, useRef} from 'react';
import {conversationMaterials, messageService} from '@/entities/message';
import type {ChatMessage, User} from '@/shared/types';
import {filterMessages, parseMessageSearch} from './chat-rules';
import {HISTORY_PAGE_LIMIT_MAX} from './chat-history-rules';

type Matches = {key: string; rows: ChatMessage[]; status: 'loading' | 'done' | 'error'};

// Search older pages separately so a search doesn't mount the entire history in the main transcript.
export function useHistoryMatches(
 account: string,
 channel: string,
 before: string | undefined,
 query: string | null,
 users: User[] | undefined
) {
 const latestUsers = useRef(users);
 latestUsers.current = users;
 const key = JSON.stringify([account, channel, before, query]);
 const [result, setResult] = useState<Matches>();
 const [attempt, retry] = useState(0);
 const enabled = !!(account && channel && before && query !== null);
 useEffect(() => {
  if (!enabled || !before || query === null) {
   setResult(undefined);
   return;
  }
  let stopped = false;
  async function scan(cursor: string, search: string) {
   const visited = new Set<string>();
   let rows: ChatMessage[] = [];
   setResult({key, rows, status: 'loading'});
   try {
    while (!stopped) {
     if (visited.has(cursor)) throw Error('Повтор страницы истории');
     visited.add(cursor);
     const page = await messageService.page({
      channel,
      before: cursor,
      limit: HISTORY_PAGE_LIMIT_MAX,
      ...(search ? parseMessageSearch(search) : {materials: true})
     });
     if (stopped) return;
     // A pre-filter server returns an ordinary page. Check each result locally as well.
     const matches = search
      ? filterMessages({messages: page.messages, search, users: latestUsers.current ?? []})
      : page.messages.filter(row => conversationMaterials([row], channel).length);
     rows = [...matches, ...rows];
     if (!page.hasMore) {
      setResult({key, rows, status: 'done'});
      return;
     }
     if (!page.nextBefore) throw Error('Нет курсора истории');
     if (matches.length) setResult({key, rows, status: 'loading'});
     cursor = page.nextBefore;
    }
   } catch {
    if (!stopped) setResult({key, rows, status: 'error'});
   }
  }
  const timer = setTimeout(() => void scan(before, query), query ? 300 : 0);
  return () => {
   stopped = true;
   clearTimeout(timer);
  };
 }, [enabled, attempt, key, channel, before, query]);
 const current = enabled && result?.key === key ? result : undefined;
 return {
  rows: current?.rows,
  status: enabled ? (current?.status ?? 'loading') : 'done',
  retry: () => retry(a => a + 1)
 };
}
