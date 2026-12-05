import {MessageNotSentError} from '@assistant-ui/react';
import {useEffect, useRef, useState} from 'react';
import type {StickerAgentState} from '@/shared/types';
import {stickerAgentService} from './services/sticker-agent-service';

const RUNNING_STATUS_RECHECK_MS = 3000;

export function useStickerAgent(packId: string, chatId: string | undefined, revision: string | undefined) {
 const [thread, setThread] = useState<StickerAgentState | null | undefined>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(false);
 const request = useRef<{id: string; prompt: string; references: string[]} | null>(null);
 const responseOrder = useRef(0);
 const approval = useRef<{draftId: string; requestId: string} | undefined>(undefined);
 const running = thread?.status === 'running';

 useEffect(() => {
  if (busy) return;
  const order = ++responseOrder.current;
  let active = true;
  let recheck: ReturnType<typeof setTimeout>;
  let checkingRunning = running;
  let refreshFailed = false;
  const isCurrent = () => active && order === responseOrder.current;

  async function refresh() {
   try {
    const state = await stickerAgentService.state(packId, chatId);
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

 async function send(prompt: string, references: string[]) {
  if (!prompt || thread?.status === 'running' || thread === undefined) throw new MessageNotSentError();
  const current = request.current;
  if (current?.prompt !== prompt || current.references.join() !== references.join()) {
   request.current = {id: crypto.randomUUID(), prompt, references};
  }
  const id = request.current!.id;
  if (!(await run(() => stickerAgentService.start(packId, chatId, prompt, id, references)))) {
   throw new MessageNotSentError();
  }
  request.current = null;
 }

 function confirm(stickerIndex: number) {
  if (thread?.status !== 'review') return;
  return run(() => stickerAgentService.confirm(packId, chatId, thread.id, stickerIndex));
 }

 async function approve() {
  if (!thread?.proposedPrompt) return false;
  if (approval.current?.draftId !== thread.id) {
   approval.current = {draftId: thread.id, requestId: crypto.randomUUID()};
  }
  const {draftId, requestId} = approval.current;
  return run(() => stickerAgentService.approve(packId, chatId, draftId, requestId));
 }

 async function cancel() {
  if (thread?.status === 'running') await run(() => stickerAgentService.cancel(packId, chatId, thread.id));
 }

 return {thread, busy, error, setError, send, confirm, approve, cancel};
}
