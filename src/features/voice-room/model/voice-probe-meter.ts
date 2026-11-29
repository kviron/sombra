import workletUrl from './voice-probe-worklet.js?url';

export const signalThreshold = 10 ** (-50 / 20);
type AudioStage = 'capture' | 'post_noise' | 'outgoing' | `decoded:${number}` | `player:${number}`;
type Point = {
 track: MediaStreamTrack;
 source: MediaStreamAudioSourceNode;
 analyser: AnalyserNode;
 worklet?: AudioWorkletNode;
 peak?: number;
 fallbackAfter: number;
};

export function createVoiceProbeMeter(emit: (event: string, data: Record<string, unknown>) => void) {
 let audio: AudioContext | undefined;
 let module: Promise<void> | undefined;
 let generation = 0;
 const points = new Map<AudioStage, Point>();

 function release(point: Point) {
  point.source.disconnect();
  point.analyser.disconnect();
  point.worklet?.port.close();
  point.worklet?.disconnect();
 }

 function observe(stage: AudioStage, track?: MediaStreamTrack, continuous = false) {
  const previous = points.get(stage);
  if (previous?.track === track) return;
  if (previous) {
   release(previous);
   points.delete(stage);
  }
  if (!track || track.readyState !== 'live') return;
  try {
   const context = (audio ??= new AudioContext());
   const source = context.createMediaStreamSource(new MediaStream([track]));
   const analyser = context.createAnalyser();
   analyser.fftSize = 512;
   source.connect(analyser);
   const point: Point = {track, source, analyser, fallbackAfter: continuous ? performance.now() + 100 : 0};
   points.set(stage, point);
   const trackGeneration = ++generation;
   if (!continuous) emit('audio_stage_attached', {stage, trackGeneration});
   void context.resume().catch(() => {});
   module ??= context.audioWorklet.addModule(workletUrl);
   void module
    .then(() => {
     if (points.get(stage) !== point) return;
     const worklet = new AudioWorkletNode(context, 'sombra-voice-probe', {
      processorOptions: {threshold: signalThreshold, continuous}
     });
     point.worklet = worklet;
     worklet.port.onmessage = ({data}) => {
      if (points.get(stage) !== point || track.readyState !== 'live') return;
      if (continuous) {
       if (data.event === 'audio_window' && Number.isFinite(data.rms)) point.peak = Math.max(point.peak ?? 0, data.rms);
       return;
      }
      if (data.event === 'audio_first_frame') emit(data.event, {stage, trackGeneration});
      if (data.event === 'audio_first_signal' && Number.isFinite(data.rms)) {
       emit(data.event, {stage, trackGeneration, rms: data.rms, thresholdDbfs: -50});
       source.disconnect(worklet);
       worklet.disconnect();
       worklet.port.close();
       point.worklet = undefined;
      }
     };
     worklet.onprocessorerror = () => {
      if (points.get(stage) === point) emit('audio_frame_measurement_unavailable', {stage, trackGeneration});
     };
     // The processor writes no output. A destination keeps it rendering without audible feedback.
     source.connect(worklet).connect(context.destination);
    })
    .catch(() => {
     if (points.get(stage) === point) emit('audio_frame_measurement_unavailable', {stage, trackGeneration});
    });
  } catch {
   emit('audio_frame_measurement_unavailable', {stage});
  }
 }

 function level(stage: AudioStage) {
  const point = points.get(stage);
  if (!point || point.track.readyState !== 'live' || audio?.state !== 'running') return null;
  if (point.peak !== undefined) {
   const peak = point.peak;
   point.peak = undefined;
   return peak;
  }
  if (performance.now() < point.fallbackAfter) return null;
  const samples = new Float32Array(point.analyser.fftSize);
  point.analyser.getFloatTimeDomainData(samples);
  return Math.sqrt(samples.reduce((energy, sample) => energy + sample * sample, 0) / samples.length);
 }

 return {
  observe,
  level,
  read: () => ({
   inputRms: level('capture'),
   afterNoiseRms: level('post_noise'),
   outgoingRms: level('outgoing'),
   contextState: audio?.state ?? 'unavailable'
  }),
  dispose() {
   points.forEach(release);
   points.clear();
   if (audio) void audio.close().catch(() => {});
  }
 };
}
