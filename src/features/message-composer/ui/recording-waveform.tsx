import {useEffect, useRef} from 'react';

// Observe only. The microphone remains owned by VoiceMessageButton.
export function RecordingWaveform({stream, gain}: {stream: MediaStream; gain: number}) {
 const ref = useRef<HTMLCanvasElement>(null);
 useEffect(() => {
  const canvas = ref.current;
  const drawing = canvas?.getContext('2d');
  if (!canvas || !drawing || typeof AudioContext === 'undefined') return;
  let context: AudioContext | undefined;
  let timer: number | undefined;
  try {
   context = new AudioContext();
   const source = context.createMediaStreamSource(stream),
    analyser = context.createAnalyser();
   source.connect(analyser);
   analyser.fftSize = 2048;
   const data = new Float32Array(analyser.fftSize);
   const peaks = new Float32Array(40);
   drawing.fillStyle = getComputedStyle(canvas).color;
   timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (const n of data) peak = Math.max(peak, Math.abs(n));
    peaks.copyWithin(0, 1);
    peaks[peaks.length - 1] = Math.min(1, Math.sqrt(peak * gain));
    drawing.clearRect(0, 0, canvas.width, canvas.height);
    peaks.forEach((v, i) => {
     const h = Math.max(2, v * 32);
     drawing.fillRect(i * 5, 16 - h / 2, 3, h);
    });
   }, 65);
  } catch {
   /* Recording also works without a level meter. */
  }
  return () => {
   clearInterval(timer);
   void context?.close().catch(() => {});
  };
 }, [gain, stream]);
 return <canvas aria-hidden ref={ref} width={200} height={32} className="h-6 min-w-0 flex-1" />;
}
