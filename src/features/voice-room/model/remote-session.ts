import type {VoiceState} from './voice-store';
import type {RemoteInput} from '@/shared/types/presentation';

export function remoteChannel(
 voice: Pick<VoiceState, 'remote' | 'room' | 'audioOnly' | 'peers' | 'connections'>,
 room: string
) {
 const peer = voice.peers[0];
 const remote = voice.remote;
 return remote &&
  room === voice.room &&
  !voice.audioOnly &&
  voice.peers.length === 1 &&
  peer.user === remote.user &&
  peer.client === remote.id &&
  voice.connections[remote.id] === 'connected'
  ? remote.channel
  : undefined;
}

type Native = {
 allow: (source: string) => Promise<string>;
 stop: (token: string) => Promise<void>;
 waitStop: (token: string) => Promise<void>;
 input: (token: string, action: RemoteInput) => Promise<void>;
};
export type RemotePhase = 'idle' | 'available' | 'waiting' | 'request' | 'hosting' | 'control';
export function remoteSession(
 channel: RTCDataChannel,
 source: string | undefined,
 native: Native,
 update: (phase: RemotePhase, error?: string) => void
) {
 let phase: RemotePhase = 'idle';
 let share = source ? crypto.randomUUID() : '';
 let grant = '',
  token = '';
 let done = false,
  busy = false;
 let pending = 0;
 let expiry: ReturnType<typeof setTimeout>;
 function send(type: string, action?: RemoteInput) {
  if (channel.readyState !== 'open' || channel.bufferedAmount > 16384) return false;
  try {
   channel.send(JSON.stringify({type, share, grant, action}));
   return true;
  } catch {
   return false;
  }
 }
 function set(next: RemotePhase, error?: string) {
  clearTimeout(expiry);
  phase = next;
  update(next, error);
  if (next === 'waiting' || next === 'request') expiry = setTimeout(() => stop(), 30000);
  if (next === 'hosting' || next === 'control') expiry = setTimeout(() => stop(), 600000);
 }
 function stop(error?: string) {
  if (done) return;
  if (token) void native.stop(token).catch(() => {});
  token = '';
  if (share) send('stop');
  grant = '';
  set(source || !share ? 'idle' : 'available', error);
 }
 async function allow() {
  if (phase !== 'request' || done || !source || busy) return;
  const requested = grant;
  busy = true;
  try {
   const key = await native.allow(source);
   if (done || phase !== 'request' || requested !== grant) {
    await native.stop(key);
    return;
   }
   token = key;
   if (!send('grant')) {
    stop();
    return;
   }
   set('hosting');
   void native.waitStop(key).then(
    () => {
     if (token === key) stop();
    },
    () => {
     if (token === key) stop('Не удалось подключить экстренное отключение. Доступ закрыт.');
    }
   );
  } catch (e) {
   if (!done && requested === grant) stop(String(e));
  } finally {
   busy = false;
  }
 }
 function receive({data}: MessageEvent) {
  if (done || typeof data !== 'string' || data.length > 512) return;
  let m;
  try {
   m = JSON.parse(data);
  } catch {
   return;
  }
  if (!m || typeof m.share !== 'string' || m.share.length > 36 || typeof m.grant !== 'string' || m.grant.length > 36)
   return;
  if (m.type === 'sync' && source) {
   send('available');
   return;
  }
  if (!source && m.type === 'available' && m.share.length === 36 && share !== m.share) {
   share = m.share;
   grant = '';
   set('available');
   return;
  }
  if (!share || m.share !== share) return;
  if (!source && m.type === 'closed') {
   share = '';
   grant = '';
   set('idle');
   return;
  }
  if (source && m.type === 'request' && phase === 'idle' && m.grant.length === 36) {
   grant = m.grant;
   set('request');
   return;
  }
  if (!grant || m.grant !== grant) return;
  if (m.type === 'stop') {
   stop();
   return;
  }
  if (!source && m.type === 'grant' && phase === 'waiting') {
   set('control');
   return;
  }
  if (source && m.type === 'input' && phase === 'hosting' && token) {
   if (pending >= 4) {
    if (m.action?.button !== 'move') stop('Ввод остановлен из-за задержки.');
    return;
   }
   const key = token;
   pending++;
   void native
    .input(key, m.action)
    .catch(e => {
     if (token === key) stop(String(e));
    })
    .finally(() => {
     pending--;
    });
  }
 }
 function close() {
  if (done) return;
  stop();
  if (source) send('closed');
  done = true;
  clearTimeout(expiry);
  channel.removeEventListener('message', receive);
  channel.removeEventListener('close', close);
 }
 channel.addEventListener('message', receive);
 channel.addEventListener('close', close);
 send(source ? 'available' : 'sync');
 return {
  allow,
  stop,
  close,
  request() {
   if (phase !== 'available' || done) return;
   grant = crypto.randomUUID();
   if (send('request')) set('waiting');
  },
  input(action: RemoteInput) {
   if (!done && phase === 'control' && !send('input', action)) stop();
  }
 };
}

export function videoPoint(w: number, h: number, vw: number, vh: number, x: number, y: number) {
 if (Math.min(w, h, vw, vh) <= 0) return;
 const scale = Math.min(w / vw, h / vh);
 const u = (x - (w - vw * scale) / 2) / (vw * scale),
  v = (y - (h - vh * scale) / 2) / (vh * scale);
 if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return {x: u, y: v};
}
