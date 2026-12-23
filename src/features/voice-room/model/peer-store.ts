import type {VoicePoll, VoiceSignalPayload} from '@/shared/types';
import type {TrackKind} from './voice-call';

type Link = {
 offer(): Promise<void>;
 receive(payload: VoiceSignalPayload): Promise<void>;
 replaceTrack(kind: TrackKind, track: MediaStreamTrack | null): Promise<void>;
 replacePresentationAudio?(track: MediaStreamTrack | null): Promise<void>;
 close(): void;
};
type Peer = {link: Link; pending: VoiceSignalPayload[]; busy: boolean};
const queueLimit = 256;

// Ресурсы принадлежат звонку. Состояние для интерфейса уже хранит VoiceStore.
export function createPeerStore(
 createLink: (id: string, presentationAudio: boolean) => Link,
 onError: (error: unknown) => void
) {
 const peers = new Map<string, Peer>();

 function remove(id: string, peer: Peer) {
  peers.delete(id);
  peer.pending.length = 0;
  peer.link.close();
 }

 // Переговоры последовательны для одной пары. Опрос комнаты не ждёт ответов WebRTC.
 async function drain(id: string, peer: Peer) {
  if (peer.busy) return;
  peer.busy = true;
  try {
   await peer.link.offer();
   while (peers.get(id) === peer && peer.pending.length) {
    const payload = peer.pending.shift()!;
    await peer.link.receive(payload);
   }
  } catch (error) {
   if (peers.get(id) === peer) onError(error);
  } finally {
   peer.busy = false;
  }
 }

 function dispatch(client: string, data: VoicePoll) {
  const ids = new Set(data.peers.map(peer => peer.client));
  const ownCapability = data.peers.some(p => p.client === client && p.presentationAudio === true);
  ids.delete(client);
  for (const [id, peer] of peers) if (!ids.has(id)) remove(id, peer);
  for (const id of ids) {
   if (!peers.has(id))
    peers.set(id, {
     link: createLink(id, ownCapability && data.peers.some(p => p.client === id && p.presentationAudio === true)),
     pending: [],
     busy: false
    });
  }
  for (const {from, payload} of data.signals) {
   const peer = peers.get(from);
   if (!peer) continue;
   if (peer.pending.length >= queueLimit) {
    remove(from, peer);
    onError(new Error('Переполнена очередь сигналов участника.'));
    continue;
   }
   peer.pending.push(payload);
  }
  for (const [id, peer] of peers) void drain(id, peer);
 }

 async function replaceTrack(kind: TrackKind, track: MediaStreamTrack | null) {
  const snapshot = [...peers];
  const results = await Promise.allSettled(snapshot.map(([, peer]) => peer.link.replaceTrack(kind, track)));
  for (const [index, result] of results.entries()) {
   const [id, peer] = snapshot[index];
   if (result.status === 'rejected' && peers.get(id) === peer) throw result.reason;
  }
 }

 async function replacePresentationAudio(track: MediaStreamTrack | null) {
  const snapshot = [...peers];
  const results = await Promise.allSettled(snapshot.map(([, peer]) => peer.link.replacePresentationAudio?.(track)));
  for (const [index, result] of results.entries()) {
   const [id, peer] = snapshot[index];
   if (result.status === 'rejected' && peers.get(id) === peer) throw result.reason;
  }
 }

 function clear() {
  for (const [id, peer] of peers) remove(id, peer);
 }

 return {
  dispatch,
  replaceTrack,
  replacePresentationAudio,
  clear,
  get size() {
   return peers.size;
  }
 };
}
