import {useEffect, useState} from 'react';
import {microphoneLevel, microphoneSignal} from './microphone-level';
import {watchMicrophoneEnd} from './voice-input';

/** Meter owns only its analysis graph; the settings model owns capture tracks. */
export function useMicrophoneLevel(stream: MediaStream, gain: number, onEnd: () => void) {
 const [signal, setSignal] = useState<ReturnType<typeof microphoneSignal>>();
 const [level, setLevel] = useState(0);
 const [error, setError] = useState('');
 useEffect(() => {
  const track = stream.getAudioTracks()[0];
  if (!track) return;
  const unwatch = watchMicrophoneEnd(track, onEnd);
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let silent: GainNode | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let active = true;
  setError('');
  try {
   context = new AudioContext();
   source = context.createMediaStreamSource(stream);
   analyser = context.createAnalyser();
   analyser.fftSize = 512;
   silent = context.createGain();
   silent.gain.value = 0;
   source.connect(analyser).connect(silent).connect(context.destination);
   const samples = new Float32Array(analyser.fftSize);
   let displayed = 0;
   let lastSpeech = performance.now(),
    clipUntil = 0;
   setSignal(undefined);
   const read = () => {
    analyser!.getFloatTimeDomainData(samples);
    const now = performance.now();
    const current = microphoneSignal(samples, gain);
    if (current === 'clipping') clipUntil = now + 1200;
    if (current !== 'quiet') lastSpeech = now;
    if (now < clipUntil) setSignal('clipping');
    else if (current === 'ok') setSignal('ok');
    else if (now - lastSpeech > 1800) setSignal('quiet');
    displayed = Math.max(microphoneLevel(samples, gain), displayed * 0.8);
    setLevel(displayed < 0.01 ? 0 : displayed);
   };
   void context.resume().catch(() => {
    if (active) setError('Не удалось запустить индикатор микрофона.');
   });
   timer = setInterval(read, 50);
  } catch {
   setError('Индикатор уровня микрофона недоступен.');
  }
  return () => {
   active = false;
   unwatch();
   clearInterval(timer);
   source?.disconnect();
   analyser?.disconnect();
   silent?.disconnect();
   if (context) void context.close().catch(() => {});
  };
 }, [stream, gain, onEnd]);
 return {level, error, signal};
}
