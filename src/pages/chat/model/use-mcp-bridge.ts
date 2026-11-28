import {useEffect, useRef, useState} from 'react';
import {Channel, tauri, type McpConnection, type McpReply, type McpRequest} from '@/shared/api/tauri';
import type {ChatState} from '@/shared/types';
import type {Voice} from '@/features/voice-room';
import {runMcpVoiceTool} from './mcp-voice-tools';

const toolErrors = new Set([
 'already_in_call',
 'busy',
 'camera_change_failed',
 'camera_permission_required',
 'camera_unavailable',
 'device_unavailable',
 'disabled',
 'invalid_arguments',
 'join_failed',
 'no_active_call',
 'probe_already_running',
 'probe_finished',
 'probe_not_found',
 'room_unavailable',
 'setting_change_failed',
 'stale_call',
 'unknown_tool'
]);

export function useMcpBridge(chat: ChatState | null, voice: Voice) {
 const supported = tauri.isTauri();
 const account = chat?.me.id;
 const latest = useRef({chat, voice});
 latest.current = {chat, voice};
 const grant = useRef<string | null>(null);
 const [cameraGrant, setCameraGrant] = useState<string | null>(null);
 const [readyAccount, setReadyAccount] = useState<string>();
 const [connected, setConnected] = useState<{account: string; connection: McpConnection}>();
 const [busyAccount, setBusyAccount] = useState<string>();
 const [error, setError] = useState('');
 const currentBridge = useRef<string | null>(null);
 const ready = !!account && readyAccount === account;
 const connection = connected?.account === account ? (connected?.connection ?? null) : null;
 const busy = !!account && busyAccount === account;

 useEffect(() => {
  if (!supported || !account) return;
  const id = crypto.randomUUID();
  currentBridge.current = id;
  const controllers = new Map<string, AbortController>();
  const inspection = latest.current.voice.inspection;
  const channel = new Channel<McpRequest>();
  channel.onmessage = request => {
   if (currentBridge.current !== id) return;
   if (request.name === 'disabled') {
    controllers.get(request.instance)?.abort();
    controllers.delete(request.instance);
    inspection.reset();
    grant.current = null;
    setCameraGrant(null);
    setConnected(undefined);
    return;
   }
   let controller = controllers.get(request.instance);
   if (!controller) {
    controller = new AbortController();
    controllers.set(request.instance, controller);
   }
   const {signal} = controller;
   void (async () => {
    if (!(await tauri.commands.mcp.claim(request)) || signal.aborted) return;
    const {chat, voice} = latest.current;
    let reply: McpReply;
    try {
     if (chat?.me.id !== account || currentBridge.current !== id) throw new Error('disabled');
     const data = await runMcpVoiceTool(request, chat, voice, callId => grant.current === callId, signal);
     reply = {kind: 'success', data};
    } catch (reason) {
     const known = reason instanceof Error && toolErrors.has(reason.message);
     reply = {kind: 'failure', code: known ? reason.message : 'tool_failed'};
    }
    if (!signal.aborted) await tauri.commands.mcp.reply(request, reply);
   })().catch(() => {});
  };
  const subscribed = tauri.commands.mcp.subscribe(id, channel);
  void subscribed.then(
   () => {
    if (currentBridge.current === id) setReadyAccount(account);
   },
   () => {
    if (currentBridge.current === id) setError('Не удалось подключить инструменты к окну Sombra.');
   }
  );
  return () => {
   currentBridge.current = null;
   channel.onmessage = () => {};
   controllers.forEach(controller => controller.abort());
   inspection.reset();
   grant.current = null;
   void subscribed.then(() => tauri.commands.mcp.unsubscribe(id)).catch(() => {});
  };
 }, [account, supported]);

 async function setEnabled(enabled: boolean) {
  if (!account || !ready || busy) return;
  const id = currentBridge.current;
  setBusyAccount(account);
  setError('');
  try {
   const current = await tauri.commands.mcp.setEnabled(enabled);
   if (currentBridge.current === id) setConnected(current ? {account, connection: current} : undefined);
  } catch {
   if (currentBridge.current === id) setError('Не удалось переключить локальный MCP-сервер.');
  } finally {
   if (currentBridge.current === id) setBusyAccount(undefined);
  }
 }
 const callId = voice.inspection.callId();
 function setCameraAllowed(enabled: boolean) {
  const next = enabled && connection && callId && !voice.audioOnly ? callId : null;
  grant.current = next;
  setCameraGrant(next);
 }
 return {
  supported,
  ready,
  connection,
  busy,
  error,
  canAllowCamera: !!callId && !!voice.room && !voice.audioOnly,
  cameraAllowed: !!callId && cameraGrant === callId,
  setEnabled,
  setCameraAllowed
 };
}
