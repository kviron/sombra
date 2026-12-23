import {useEffect, useMemo, useRef, useState} from 'react';
import {recordDesktopDiagnostic} from '@/shared/api/diagnostics';
import {playbackStalled} from './voice-diagnostics';
import {playbackGainCurve, playbackNormalizedGain} from './playback-gain';

type PlaybackGain = {
 context: AudioContext;
 source: MediaStreamAudioSourceNode;
 gain: GainNode;
 output: MediaStreamAudioDestinationNode;
 engaged: boolean;
 dispose: () => void;
};

type Options = {
 stream: MediaStream;
 volume: number;
 speaker?: string;
 audioOnly: boolean;
};

/**
 * Воспроизведение одного потока: автозапуск, усиление громкости выше 100% и выбор динамиков.
 * Состояние принадлежит конкретному элементу, поэтому это хук модели, а не общее хранилище:
 * в комнате одновременно звучат несколько потоков и общий флаг «заблокировано» их смешал бы.
 */
export function useMediaPlayback({stream, volume, speaker, audioOnly}: Options) {
 const ref = useRef<HTMLMediaElement>(null);
 const [blocked, setBlocked] = useState(false),
  [error, setError] = useState('');
 const processing = useRef<PlaybackGain | null>(null),
  [gainError, setGainError] = useState('');
 // Receiver streams can gain/replace audio without changing their MediaStream identity.
 const [, refreshAudio] = useState(0);
 const tracks = audioOnly ? stream.getAudioTracks() : stream.getVideoTracks();
 const track = tracks.find(track => track.readyState === 'live');
 useEffect(() => {
  const sync = () => refreshAudio(value => value + 1);
  stream.addEventListener('addtrack', sync);
  stream.addEventListener('removetrack', sync);
  return () => {
   stream.removeEventListener('addtrack', sync);
   stream.removeEventListener('removetrack', sync);
  };
 }, [stream]);
 // Removing a stage tile must never detach the call's audio track.
 const [restart, setRestart] = useState(0);
 const input = useMemo(() => new MediaStream(track ? [track] : []), [track]);
 useEffect(() => {
  if (!audioOnly || !track) return;
  const retry = () => {
   const element = ref.current;
   if (!element || element.muted || !element.volume || track.readyState !== 'live') return;
   recordDesktopDiagnostic('voice_output', 'playback_failed');
   setRestart(value => value + 1);
  };
  stream.addEventListener(playbackStalled, retry);
  return () => stream.removeEventListener(playbackStalled, retry);
 }, [audioOnly, stream, track]);
 function playbackFailed(failure: unknown) {
  if (failure instanceof DOMException && failure.name === 'AbortError') return;
  if (speaker !== undefined)
   recordDesktopDiagnostic(
    'voice_playback',
    failure instanceof DOMException && failure.name === 'NotAllowedError' ? 'autoplay_blocked' : 'playback_error'
   );
  setBlocked(true);
 }
 useEffect(() => {
  const element = ref.current!;
  let active = true;
  element.srcObject = input;
  const play = () => {
   void element.play().then(
    () => {
     if (active) setBlocked(false);
    },
    failure => {
     if (active) playbackFailed(failure);
    }
   );
  };
  const receiver = audioOnly ? input.getAudioTracks()[0] : undefined;
  const retryWhenReceiving = () => {
   if (active && element.paused && !element.error && receiver?.readyState === 'live' && !receiver.muted) play();
  };
  receiver?.addEventListener('unmute', retryWhenReceiving);
  if (receiver) element.addEventListener('pause', retryWhenReceiving);
  play();
  return () => {
   active = false;
   receiver?.removeEventListener('unmute', retryWhenReceiving);
   element.removeEventListener('pause', retryWhenReceiving);
   element.srcObject = null;
   const graph = processing.current;
   if (graph) {
    processing.current = null;
    graph.dispose();
   }
  };
 }, [input, restart]);
 useEffect(() => {
  const element = ref.current!;
  setGainError('');
  let context: AudioContext | undefined;
  if (volume <= 100 && processing.current) {
   const graph = processing.current;
   processing.current = null;
   if (graph.engaged) {
    element.srcObject = input;
    void element.play().catch(playbackFailed);
   }
   graph.dispose();
  }
  if (volume > 100 && !processing.current && input.getAudioTracks().length) {
   try {
    context = new AudioContext();
    const source = context.createMediaStreamSource(input),
     gain = context.createGain(),
     limiter = context.createWaveShaper(),
     output = context.createMediaStreamDestination();
    // Stateless soft knee avoids clipping without lookahead or processing delay.
    limiter.curve = playbackGainCurve();
    source.connect(gain).connect(limiter).connect(output);
    const audioContext = context;
    const fallback = () => {
     if (processing.current !== graph) return;
     processing.current = null;
     if (graph.engaged) {
      element.srcObject = input;
      element.volume = 1;
      void element.play().catch(playbackFailed);
     }
     graph.dispose();
     if (speaker !== undefined) recordDesktopDiagnostic('voice_output', 'playback_failed');
     setGainError('Не удалось усилить звук. Обычная громкость сохранена.');
    };
    const stateChanged = () => {
     if (graph.engaged && audioContext.state !== 'running') fallback();
    };
    const graph: PlaybackGain = {
     context: audioContext,
     source,
     gain,
     output,
     engaged: false,
     dispose() {
      clearTimeout(timer);
      audioContext.removeEventListener('statechange', stateChanged);
      source.disconnect();
      gain.disconnect();
      limiter.disconnect();
      output.stream.getTracks().forEach(track => track.stop());
      void audioContext.close().catch(() => {});
     }
    };
    // Keep direct sound until the graph is ready; a blocked autoplay context must not silence the receiver.
    const timer = setTimeout(fallback, 500);
    processing.current = graph;
    audioContext.addEventListener('statechange', stateChanged);
    void audioContext.resume().then(() => {
     if (processing.current !== graph) return;
     if (audioContext.state !== 'running') {
      fallback();
      return;
     }
     graph.engaged = true;
     element.srcObject = new MediaStream([...input.getVideoTracks(), ...output.stream.getAudioTracks()]);
     element.volume = 1;
     return element.play().then(() => {
      clearTimeout(timer);
      if (processing.current === graph) setBlocked(false);
     }, fallback);
    }, fallback);
   } catch {
    const graph = processing.current;
    processing.current = null;
    if (graph) graph.dispose();
    else if (context) void context.close().catch(() => {});
    if (speaker !== undefined) recordDesktopDiagnostic('voice_output', 'playback_failed');
    setGainError('Не удалось усилить звук. Обычная громкость сохранена.');
   }
  }
  const graph = processing.current;
  if (graph) graph.gain.gain.value = playbackNormalizedGain(volume);
  element.volume = graph?.engaged ? 1 : Math.max(0, Math.min(1, volume / 100));
 }, [input, volume, restart]);
 useEffect(() => {
  const element = ref.current!;
  let active = true;
  setError('');
  if (speaker !== undefined) {
   const sink = speaker === 'default' ? '' : speaker;
   if (element.setSinkId) {
    void element.setSinkId(sink).catch(failure => {
     if (active) {
      recordDesktopDiagnostic(
       'voice_speaker',
       failure.name === 'NotAllowedError' ? 'device_permission' : 'device_error'
      );
      setError('Не удалось выбрать динамики. Проверьте настройки.');
     }
    });
   } else if (sink) {
    recordDesktopDiagnostic('voice_output', 'output_device_failed');
    setError('Выбор динамиков недоступен в этом режиме.');
   }
  }
  return () => {
   active = false;
  };
 }, [speaker]);
 async function resumePlayback() {
  try {
   const element = ref.current;
   if (element?.error && element.srcObject) {
    const playbackStream = element.srcObject;
    element.srcObject = null;
    element.srcObject = playbackStream;
   }
   await Promise.all([element?.play(), processing.current?.context.resume()]);
   setBlocked(false);
  } catch (failure) {
   playbackFailed(failure);
  }
 }
 const attach = (element: HTMLMediaElement | null) => {
  ref.current = element;
 };
 const onError = () => playbackFailed(ref.current?.error);
 return {attach, element: ref, blocked, message: error || gainError, resume: resumePlayback, onError};
}
