import {MessageNotSentError} from '@assistant-ui/react';
import {useEffect, useRef, useState} from 'react';
import type {StickerAgentState} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

const RUNNING_STATUS_RECHECK_MS = 3000;

export function useStickerAgent(packId: string | undefined, chatId: string | undefined, revision: string | undefined) {
 const [thread, setThread] = useState<StickerAgentState | null | undefined>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(false);
 const request = useRef<{id: string; prompt: string; references: string[]; stickerIds: string[]} | null>(null);
 const newPack = useRef<string>(undefined);
 const responseOrder = useRef(0);
 const approval = useRef<{draftId: string; requestId: string} | undefined>(undefined);
 const running = thread?.status === 'running';

 useEffect(() => {
  if (busy || !packId) return;
  const pack = packId;
  const order = ++responseOrder.current;
  let active = true;
  let recheck: ReturnType<typeof setTimeout>;
  let checkingRunning = running;
  let refreshFailed = false;
  const isCurrent = () => active && order === responseOrder.current;

  async function refresh() {
   try {
    const state = await stickerAgentService.state(pack, chatId);
    if (!isCurrent()) return;
    setThread(state);
    if (refreshFailed) setError('');
    refreshFailed = false;
    checkingRunning = state?.status === 'running';
   } catch (error) {
    if (!isCurrent()) return;
    refreshFailed = true;
    setError(error instanceof Error ? error.message : String(error));
   }
   if (isCurrent() && checkingRunning) recheck = setTimeout(() => void refresh(), RUNNING_STATUS_RECHECK_MS);
  }

  void refresh();
  return () => {
   active = false;
   clearTimeout(recheck);
  };
 }, [busy, packId, chatId, revision, running]);

 async function run(action: () => Promise<StickerAgentState>) {
  if (pending.current) return false;
  pending.current = true;
  ++responseOrder.current;
  setBusy(true);
  setError('');
  try {
   setThread(await action());
   return true;
  } catch (error) {
   setError(error instanceof Error ? error.message : String(error));
   return false;
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 async function send(prompt: string, references: string[], stickerIds: string[], packName?: string) {
  if (!prompt || thread?.status === 'running' || (packId && thread === undefined)) throw new MessageNotSentError();
  const current = request.current;
  if (
   current?.prompt !== prompt ||
   current.references.join() !== references.join() ||
   current.stickerIds.join() !== stickerIds.join()
  ) {
   request.current = {id: crypto.randomUUID(), prompt, references, stickerIds};
  }
  const id = request.current!.id;
  const target = packId ?? (newPack.current ??= crypto.randomUUID());
  if (!(await run(() => stickerAgentService.start(target, chatId, prompt, id, references, stickerIds, packName)))) {
   throw new MessageNotSentError();
  }
  request.current = null;
  return target;
 }

 async function approve() {
  if (!packId || !thread?.proposedPrompt) return false;
  if (approval.current?.draftId !== thread.id) {
   approval.current = {draftId: thread.id, requestId: crypto.randomUUID()};
  }
  const {draftId, requestId} = approval.current;
  return run(() => stickerAgentService.approve(packId, chatId, draftId, requestId));
 }

 async function cancel() {
  if (packId && thread?.status === 'running') await run(() => stickerAgentService.cancel(packId, chatId, thread.id));
 }

 return {thread, busy, error, setError, send, approve, cancel};
}
