/* global document */
// Only enabled by the local-SFU runner. Exercise signal loss without touching the
// physical network, WebRTC media connections, input devices, or production endpoints.
export function watchLoopbackSignals() {
 const NativeSocket = globalThis.WebSocket;
 const sockets = [];
 globalThis.WebSocket = class extends NativeSocket {
  constructor(url, protocols) {
   super(url, protocols);
   const target = new URL(url);
   if (target.hostname === '127.0.0.1' && target.pathname.startsWith('/rtc')) sockets.push(this);
  }
 };
 return async (audio, until) => {
  const live = sockets.filter(s => s.readyState === NativeSocket.OPEN);
  if (live.length !== 2) throw new Error('Expected two local SFU signaling clients');
  const start = sockets.length;
  live[0].close(4000, 'local-test-signal-loss');
  await until(
   () => sockets.slice(start).some(s => s.readyState === NativeSocket.OPEN),
   'No replacement LiveKit signal connection',
   500
  );
  const elements = [...document.querySelectorAll('audio')];
  if (elements.length !== 2) throw new Error('Duplicate or missing audio outputs');
  const probes = elements.map(element => {
   const source = audio.createMediaStreamSource(element.srcObject);
   const analyser = audio.createAnalyser();
   source.connect(analyser);
   return {element, source, analyser};
  });
  try {
   await until(
    () =>
     probes.every(({element, analyser}) => {
      if (element.paused || element.muted) return false;
      const data = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(data);
      return data.some(v => Math.abs(v) > 0.01);
     }),
    'Remote audio not playing after local SFU signaling recovery',
    250
   );
   return true;
  } finally {
   probes.forEach(({source, analyser}) => {
    source.disconnect();
    analyser.disconnect();
   });
   globalThis.WebSocket = NativeSocket;
  }
 };
}
