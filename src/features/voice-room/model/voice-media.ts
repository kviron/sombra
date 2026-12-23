import {retryMicrophone, watchMissingMicrophone} from './microphone-recovery.ts';
import {captureTrack, mediaError} from './voice-capture';
import {
 physicalMicrophoneTrack,
 normalizeMicVolume,
 saveMediaPreferences,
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
import {captureDisplay} from './services/display-capture';
import {presentationCaptureQuality} from './presentation-quality';

export type PresentationSource =
 | {type: 'window' | 'monitor'}
 | {type: 'desktop'; sourceId: string; withAudio?: boolean}
 | {type: 'camera'; deviceId: string};

export function createVoiceMedia(
 store: VoiceStore,
 runtime: VoiceRuntime,
 microphoneOpened: (track: MediaStreamTrack, preferences: MediaPreferences, call: Call) => void
) {
 const stateActions = store.getState().actions;
 function watchMissingInput(c: Call, error?: unknown) {
  c.stopInputWatch?.();
  c.stopInputWatch = undefined;
  if (error && !retryMicrophone(error, false)) return;
  c.stopInputWatch = watchMissingMicrophone(store, () => {
   if (runtime.call !== c || c.stop) return;
   const preferences = store.getState().preferences;
   void changeMedia(c, () => changeInput(c, preferences, undefined, true));
  });
 }

 function watchInput(c: Call, track: MediaStreamTrack) {
  c.stopInputWatch?.();
  c.microphone = track;
  stateActions.setMicrophoneLost(false);
  const ended = () => {
   if (runtime.call === c && c.microphone === track) {
    stateActions.setMicrophoneLost(true);
    c.trace?.('microphone_ended');
    watchMissingInput(c);
   }
  };
  const raw = physicalMicrophoneTrack(track);
  const muted = () => c.trace?.('microphone_track_muted');
  const unmuted = () => c.trace?.('microphone_track_unmuted');
  const controller = new AbortController();
  const {signal} = controller;
  raw.addEventListener('mute', muted, {signal});
  raw.addEventListener('unmute', unmuted, {signal});
  raw.addEventListener('ended', ended, {signal});
  c.stopInputWatch = () => controller.abort();
  if (raw.readyState === 'ended') ended();
 }
 const setLocal = stateActions.setLocal;
 async function changeMedia(c: Call, action: () => Promise<void>) {
  if (runtime.pending || c.changingMedia) return;
  c.changingMedia = true;
  stateActions.beginOperation();
  try {
   await action();
  } catch (e) {
   if (!c.stop && (e as DOMException)?.name !== 'AbortError') stateActions.setError(mediaError(e));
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
   const quality = presentationCaptureQuality(
    preferences.presentationQuality,
    source.type === 'monitor' || source.type === 'window'
   );
   const videoQuality = {
    width: {ideal: quality.width, max: quality.width},
    height: {ideal: quality.height, max: quality.height},
    frameRate: {ideal: quality.frameRate, max: quality.frameRate}
   };
   let track: MediaStreamTrack | undefined;
   let shareAudio: MediaStreamTrack | undefined;
   const current = () => runtime.call === c && !c.stop;
   if (source.type === 'desktop' && source.withAudio && (!c.presentationAudioSupported || !c.replacePresentationAudio))
    throw new Error('Для звука демонстрации обновите сервер. Можно показать только изображение.');
   if (source.type === 'camera') {
    track = await captureTrack('video', {...preferences, camera: source.deviceId}, () => !c.stop, {videoQuality});
   } else if (source.type === 'desktop') {
    if (source.withAudio) {
     const result = await desktopPresentation.captureWithAudio(source.sourceId, quality, current);
     track = result.video;
     shareAudio = result.audio;
    } else track = await desktopPresentation.capture(source.sourceId, quality, current);
   } else {
    track = await captureDisplay(source.type, videoQuality);
    if (!track) return;
   }
   track.contentHint = preferences.presentationQuality.profile === 'motion' ? 'motion' : 'detail';
   const restoreCamera = store.getState().camera;
   if (shareAudio) {
    // Publish silence first: no application sound may leave before video is installed.
    shareAudio.enabled = false;
    try {
     if (!current() || shareAudio.readyState !== 'live' || track.readyState !== 'live')
      throw new Error('Источник демонстрации недоступен.');
     c.presentationAudio = shareAudio;
     await c.replacePresentationAudio!(shareAudio);
     if (!current() || shareAudio.readyState !== 'live' || !(await replaceLocalTrack(c, 'video', track, setLocal)))
      throw new Error('Демонстрация прервана.');
     if (!current() || shareAudio.readyState !== 'live' || track.readyState !== 'live')
      throw new Error('Демонстрация прервана.');
     shareAudio.enabled = true;
    } catch (error) {
     shareAudio.stop();
     track.stop();
     if (c.presentationAudio === shareAudio) {
      c.presentationAudio = undefined;
      await c.replacePresentationAudio?.(null).catch(() => {});
     }
     if (current() && c.stream.getVideoTracks().includes(track)) {
      await replaceLocalTrack(c, 'video', null, setLocal).catch(() => {});
      if (current()) stateActions.setCamera(false);
     }
     throw error;
    }
   } else if (!(await replaceLocalTrack(c, 'video', track, setLocal))) return;
   c.presentation = {track, restoreCamera};
   shareAudio?.addEventListener(
    'ended',
    () => {
     if (current() && c.presentation?.track === track) {
      track.stop();
      void stopPresentation();
     }
    },
    {once: true}
   );
   track.addEventListener(
    'ended',
    () => {
     if (runtime.call === c && c.presentation?.track === track) void stopPresentation();
    },
    {once: true}
   );
   stateActions.setCamera(false);
   store.setState({
    monitor:
     source.type === 'monitor'
      ? 'system'
      : source.type === 'desktop' && source.sourceId.startsWith('monitor:')
        ? source.sourceId
        : undefined
   });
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
   const audio = c.presentationAudio;
   c.presentationAudio = undefined;
   audio?.stop();
   stopCapturedTrack(presentation.track);
   if (audio) await c.replacePresentationAudio?.(null).catch(() => {});
   c.presentation = undefined;
   store.setState({monitor: undefined});
   stateActions.setPresenting(false);
   if (!(await replaceLocalTrack(c, 'video', null, setLocal)) || !presentation.restoreCamera) return;
   const camera = await captureTrack('video', store.getState().preferences, () => !c.stop);
   if (await replaceLocalTrack(c, 'video', camera, setLocal)) stateActions.setCamera(true);
  });
 }
 async function toggleCamera(signal?: AbortSignal, canApply = () => true) {
  const c = runtime.call;
  if (!c || c.audioOnly || c.presentation || signal?.aborted) return;
  await changeMedia(c, async () => {
   const enabled = !c.stream.getVideoTracks().length;
   c.trace?.('camera_toggle_requested', {enabled});
   const track = enabled ? await captureTrack('video', store.getState().preferences, () => !c.stop, {signal}) : null;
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
 function syncInput(c: Call, track: MediaStreamTrack) {
  const {muted, deaf} = store.getState().availability;
  const enabled = !muted && !deaf;
  setCapturedTrackEnabled(track, enabled);
  if (c.micGain) c.micGain.track.enabled = enabled;
  c.setTransportMuted?.(!enabled);
 }

 async function attachInput(c: Call, track: MediaStreamTrack) {
  const {muted, deaf} = store.getState().availability;
  setCapturedTrackEnabled(track, !muted && !deaf);
  if (!c.microphone) {
   await applyMicVolume(c, runtime.preferredMicVolume, track);
  } else if (c.micGain) {
   const graph = c.micGain;
   const source = microphoneSource(graph.context, graph.gain, track);
   graph.source.disconnect();
   graph.source = source;
   stopCapturedTrack(c.microphone);
   c.trace?.('audio_capture_replaced', {outputTrackChanged: false});
  } else {
   if (!(await replaceLocalTrack(c, 'audio', track, setLocal))) return;
   c.trace?.('audio_capture_replaced', {outputTrackChanged: true});
  }
  if (c.stop) return;
  syncInput(c, track);
  watchInput(c, track);
 }

 async function changeInput(c: Call, preferences: MediaPreferences, signal?: AbortSignal, recovery = false) {
  let track: MediaStreamTrack | undefined;
  try {
   track = await captureTrack('audio', preferences, () => !c.stop, {
    onMicrophoneOpened: input => microphoneOpened(input, preferences, c),
    signal
   });
   if (c.stop || signal?.aborted) {
    stopCapturedTrack(track);
    return;
   }
   await attachInput(c, track);
   if (c.stop) stopCapturedTrack(track);
  } catch (error) {
   if (track && c.microphone !== track) stopCapturedTrack(track);
   if (!c.stop && !signal?.aborted && store.getState().microphoneLost) {
    // A failed manual switch must not re-open a previously selected microphone.
    if (preferences.mic !== store.getState().preferences.mic || !retryMicrophone(error, recovery)) {
     c.stopInputWatch?.();
     c.stopInputWatch = undefined;
    } else if (!c.stopInputWatch) watchMissingInput(c);
    // Otherwise preserve a devicechange queued while this capture was in progress.
   }
   throw error;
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
   if (trackKind === 'audio') {
    await changeInput(c, preferences, signal);
    if (!c.stop && !signal?.aborted) save();
    return;
   }
   const track = await captureTrack('video', preferences, () => !c.stop, {signal});
   if (signal?.aborted) {
    stopCapturedTrack(track);
    return;
   }
   if (await replaceLocalTrack(c, 'video', track, setLocal)) save();
  });
 }

 return {
  watchInput,
  watchMissingInput,
  applyMicVolume,
  actions: {setMicVolume, savePreferences, toggleCamera, startPresentation, stopPresentation}
 };
}
