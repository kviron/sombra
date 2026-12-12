import {captureTrack, mediaError} from './voice-capture';
import {
 physicalMicrophoneTrack,
 normalizeMicVolume,
 saveMediaPreferences,
 watchMicrophoneEnd,
 setCapturedTrackEnabled,
 stopCapturedTrack,
 type MediaPreferences
} from './voice-input';
import {
 microphoneSource,
 replaceLocalTrack,
 stopMicrophoneGain,
 type Call,
 type TrackKind,
 type VoiceRuntime
} from './voice-call';
import type {VoiceStore} from './voice-store';
import {microphoneGain} from './voice-settings-rules';
import {desktopPresentation} from './services/desktop-presentation';
import {presentationCaptureQuality} from './presentation-quality';

export type PresentationSource =
 {type: 'window' | 'monitor'} | {type: 'desktop'; sourceId: string} | {type: 'camera'; deviceId: string};

export function createVoiceMedia(
 store: VoiceStore,
 runtime: VoiceRuntime,
 microphoneOpened: (track: MediaStreamTrack, preferences: MediaPreferences, call: Call) => void
) {
 const stateActions = store.getState().actions;
 function watchInput(c: Call, track: MediaStreamTrack) {
  c.stopInputWatch?.();
  c.microphone = track;
  stateActions.setMicrophoneLost(false);
  const stopEnd = watchMicrophoneEnd(track, () => {
   if (runtime.call === c && c.microphone === track) {
    stateActions.setMicrophoneLost(true);
    c.trace?.('microphone_ended');
   }
  });
  const raw = physicalMicrophoneTrack(track);
  const muted = () => c.trace?.('microphone_track_muted');
  const unmuted = () => c.trace?.('microphone_track_unmuted');
  raw.addEventListener('mute', muted);
  raw.addEventListener('unmute', unmuted);
  c.stopInputWatch = () => {
   stopEnd();
   raw.removeEventListener('mute', muted);
   raw.removeEventListener('unmute', unmuted);
  };
 }
 const setLocal = stateActions.setLocal;
 async function changeMedia(c: Call, action: () => Promise<void>) {
  if (runtime.pending || c.changingMedia) return;
  c.changingMedia = true;
  stateActions.beginOperation();
  try {
   await action();
  } catch (e) {
   if (!c.stop) stateActions.setError(mediaError(e));
  } finally {
   c.changingMedia = false;
   if (runtime.call === c && !c.stop) {
    stateActions.finishOperation();
    if (c.presentation?.track.readyState === 'ended') void stopPresentation();
   }
  }
 }
 async function startPresentation(source: PresentationSource) {
  const c = runtime.call;
  if (!c || c.audioOnly || c.presentation) return false;
  let started = false;
  await changeMedia(c, async () => {
   const preferences = store.getState().preferences;
   const quality = presentationCaptureQuality(preferences.presentationQuality);
   const videoQuality = {
    width: {ideal: quality.width, max: quality.width},
    height: {ideal: quality.height, max: quality.height},
    frameRate: {ideal: quality.frameRate, max: quality.frameRate}
   };
   let track: MediaStreamTrack | undefined;
   if (source.type === 'camera') {
    track = await captureTrack('video', {...preferences, camera: source.deviceId}, undefined, videoQuality);
   } else if (source.type === 'desktop') {
    track = await desktopPresentation.capture(source.sourceId, quality, () => runtime.call === c && !c.stop);
   } else {
    if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Захват экрана недоступен в этой сборке Sombra.');
    try {
     const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {displaySurface: source.type, ...videoQuality},
      audio: false
     });
     [track] = stream.getVideoTracks();
     const surface = track?.getSettings().displaySurface;
     if (!track || (surface && surface !== source.type)) {
      stream.getTracks().forEach(stopCapturedTrack);
      throw new Error(source.type === 'window' ? 'Выберите окно приложения.' : 'Выберите целый экран.');
     }
    } catch (error) {
     if (error instanceof DOMException && error.name === 'NotAllowedError') return;
     throw error;
    }
   }
   track.contentHint = preferences.presentationQuality.profile === 'motion' ? 'motion' : 'detail';
   const restoreCamera = store.getState().camera;
   if (!(await replaceLocalTrack(c, 'video', track, setLocal))) return;
   c.presentation = {track, restoreCamera};
   track.addEventListener(
    'ended',
    () => {
     if (runtime.call === c && c.presentation?.track === track) void stopPresentation();
    },
    {once: true}
   );
   stateActions.setCamera(false);
   stateActions.setPresenting(true);
   started = true;
  });
  return started;
 }
 async function stopPresentation() {
  const c = runtime.call;
  const presentation = c?.presentation;
  if (!c || !presentation) return;
  await changeMedia(c, async () => {
   // Stop sharing immediately, even when the camera needs time to reopen.
   stopCapturedTrack(presentation.track);
   c.presentation = undefined;
   stateActions.setPresenting(false);
   if (!(await replaceLocalTrack(c, 'video', null, setLocal)) || !presentation.restoreCamera) return;
   const camera = await captureTrack('video', store.getState().preferences);
   if (await replaceLocalTrack(c, 'video', camera, setLocal)) stateActions.setCamera(true);
  });
 }
 async function toggleCamera(signal?: AbortSignal, canApply = () => true) {
  const c = runtime.call;
  if (!c || c.audioOnly || c.presentation || signal?.aborted) return;
  await changeMedia(c, async () => {
   const enabled = !c.stream.getVideoTracks().length;
   c.trace?.('camera_toggle_requested', {enabled});
   const track = enabled ? await captureTrack('video', store.getState().preferences) : null;
   if (signal?.aborted || !canApply()) {
    if (track) stopCapturedTrack(track);
    return;
   }
   if (await replaceLocalTrack(c, 'video', track, setLocal)) {
    stateActions.setCamera(!!track);
    c.trace?.(track ? 'camera_on' : 'camera_off');
   }
  });
 }
 function setMicVolume(value: number) {
  value = normalizeMicVolume(value);
  runtime.preferredMicVolume = value;
  const preferences = store.getState().preferences;
  if (preferences.micVolume !== value) {
   const next = {...preferences, micVolume: value};
   stateActions.setPreferences(next);
   saveMediaPreferences(next);
  }
  const c = runtime.call;
  if (!c?.microphone) {
   stateActions.setMicVolume(value);
   return;
  }
  if (c.micGain) {
   const previous = c.micGain.gain.gain.value;
   c.micGain.gain.gain.value = microphoneGain(value);
   stateActions.setMicVolume(value);
   if (previous !== c.micGain.gain.gain.value)
    c.trace?.('microphone_volume_changed', {percent: value, gainFactor: c.micGain.gain.gain.value});
   return;
  }
  void changeMedia(c, async () => {
   await applyMicVolume(c, value);
   if (c.micGain && !c.stop)
    c.trace?.('microphone_volume_changed', {
     percent: runtime.preferredMicVolume,
     gainFactor: c.micGain.gain.gain.value
    });
  });
 }
 async function applyMicVolume(c: Call, value: number, input = c.microphone) {
  if (!input) return;
  const context = new AudioContext();
  let graph: Call['micGain'];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
   const gain = context.createGain(),
    output = context.createMediaStreamDestination();
   gain.gain.value = microphoneGain(value);
   const source = microphoneSource(context, gain, input);
   gain.connect(output);
   graph = {context, source, gain, track: output.stream.getAudioTracks()[0]};
   graph.track.enabled = input.enabled;
   c.micGain = graph;
   stateActions.setMicVolume(value);
   // A suspended context must never hold up admission to the voice room.
   await Promise.race([
    context.resume(),
    new Promise<never>((_, reject) => {
     timeout = setTimeout(() => reject(new Error('Не удалось запустить усиление микрофона.')), 500);
    })
   ]);
   if (!c.stop) await replaceLocalTrack(c, 'audio', graph.track, setLocal, {keepPrevious: true});
  } catch (error) {
   if (!c.stop) {
    c.micGain = undefined;
    if (graph) stopMicrophoneGain(graph);
    else void context.close();
    stateActions.setMicVolume(runtime.preferredMicVolume);
   }
   throw error;
  } finally {
   clearTimeout(timeout);
  }
 }
 function savePreferences<K extends keyof MediaPreferences>(key: K, value: MediaPreferences[K], signal?: AbortSignal) {
  if (signal?.aborted) return;
  if (store.getState().preferences[key] === value && !(key === 'mic' && store.getState().microphoneLost)) return;
  function save() {
   const previous = store.getState().preferences;
   const next = {...previous, [key]: value};
   stateActions.setPreferences(next);
   saveMediaPreferences(next);
   if (previous[key] === value) return;
   if (key === 'volume') c?.trace?.('output_volume_changed', {percent: value});
   if (key === 'noise' || key === 'echo' || key === 'relay')
    c?.trace?.('voice_preference_changed', {setting: key, value});
   if (key === 'mic' || key === 'speaker' || key === 'camera')
    c?.trace?.('voice_device_changed', {device: key, usesDefault: value === '' || value === 'default'});
  }
  const c = runtime.call;
  if (key === 'volume') {
   save();
   return;
  }
  if (runtime.pending || c?.changingMedia) return;
  let kind: TrackKind | undefined;
  if (key === 'mic' || key === 'echo' || key === 'noise') kind = 'audio';
  else if (key === 'camera' && !c?.presentation && c?.stream.getVideoTracks().length) kind = 'video';
  if (!c || !kind) {
   save();
   return;
  }
  const trackKind = kind;
  return changeMedia(c, async () => {
   const preferences = {...store.getState().preferences, [key]: value};
   const track = await captureTrack(trackKind, preferences, undefined, undefined, input => {
    if (!c.stop && !signal?.aborted) microphoneOpened(input, preferences, c);
   });
   if (signal?.aborted || c.stop) {
    stopCapturedTrack(track);
    return;
   }
   if (trackKind === 'audio' && !c.microphone) {
    const {muted, deaf} = store.getState().availability;
    setCapturedTrackEnabled(track, !muted && !deaf);
    try {
     await applyMicVolume(c, runtime.preferredMicVolume, track);
    } catch (error) {
     stopCapturedTrack(track);
     throw error;
    }
    if (c.stop) {
     stopCapturedTrack(track);
     return;
    }
    watchInput(c, track);
    save();
   } else if (trackKind === 'audio' && c.micGain && c.microphone) {
    const graph = c.micGain;
    try {
     setCapturedTrackEnabled(track, graph.track.enabled);
     const source = microphoneSource(graph.context, graph.gain, track);
     graph.source.disconnect();
     graph.source = source;
    } catch (error) {
     stopCapturedTrack(track);
     throw error;
    }
    stopCapturedTrack(c.microphone);
    watchInput(c, track);
    c.trace?.('audio_capture_replaced', {outputTrackChanged: false});
    save();
   } else if (await replaceLocalTrack(c, trackKind, track, setLocal)) {
    if (trackKind === 'audio') {
     watchInput(c, track);
     c.trace?.('audio_capture_replaced', {outputTrackChanged: true});
    }
    save();
   }
  });
 }

 return {
  watchInput,
  applyMicVolume,
  actions: {setMicVolume, savePreferences, toggleCamera, startPresentation, stopPresentation}
 };
}
