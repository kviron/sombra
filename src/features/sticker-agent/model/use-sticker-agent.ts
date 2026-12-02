import {useEffect, useRef, useState} from 'react';
import {prepareReference} from '@/entities/sticker';
import type {StickerAgentState} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

export function useStickerAgent(packId: string, revision: string | undefined) {
 const [thread, setThread] = useState<StickerAgentState | null | undefined>();
 const [draft, setDraft] = useState('');
 const [references, setReferences] = useState<string[]>([]);
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(false);
 const request = useRef<{id: string; prompt: string} | null>(null);
 const responseOrder = useRef(0);

 useEffect(() => {
  const order = ++responseOrder.current;
  let active = true;
  void stickerAgentService.state(packId).then(
   state => {
    if (active && order === responseOrder.current) setThread(state);
   },
   error => {
    if (active && order === responseOrder.current) {
     setThread(current => current ?? null);
     setError(String(error instanceof Error ? error.message : error));
    }
   }
  );
  return () => {
   active = false;
  };
 }, [packId, revision]);

 const running = thread?.status === 'running';

 async function applyResponse(response: Promise<StickerAgentState>) {
  const order = ++responseOrder.current;
  const state = await response;
  if (order === responseOrder.current) setThread(state);
 }

 async function run(action: () => Promise<void>) {
  if (pending.current) return;
  pending.current = true;
  setBusy(true);
  setError('');
  try {
   await action();
  } catch (error) {
   setError(error instanceof Error ? error.message : String(error));
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 function attach(files: File[]) {
  if (!files.length || running) return;
  return run(async () => {
   if (files.length + references.length > 3) throw new Error('Можно приложить до трёх референсов.');
   const images = await Promise.all(files.map(prepareReference));
   setReferences([...references, ...images]);
   request.current = null;
  });
 }

 function removeReference(index: number) {
  setReferences(items => items.filter((_, position) => position !== index));
  request.current = null;
 }

 function send() {
  const prompt = draft.trim();
  if (!prompt || running || thread === undefined) return;
  return run(async () => {
   if (request.current?.prompt !== prompt) request.current = {id: crypto.randomUUID(), prompt};
   await applyResponse(stickerAgentService.start(packId, prompt, request.current.id, references));
   request.current = null;
   setDraft('');
   setReferences([]);
  });
 }

 function confirm() {
  if (thread?.status !== 'review') return;
  return run(() => applyResponse(stickerAgentService.confirm(packId, thread.id)));
 }

 return {
  thread,
  draft,
  setDraft,
  disabled: busy || running || thread === undefined,
  busy,
  error,
  send,
  confirm,
  references,
  attach,
  removeReference
 };
}
