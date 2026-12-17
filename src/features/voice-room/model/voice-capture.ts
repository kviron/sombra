import {requestTrack} from './track-request.ts';
import {recordDesktopDiagnostic} from '@/shared/api/diagnostics';
import {refreshCapturedDevice} from '@/shared/lib/media-devices';
import {captureVoiceStream, stopCapturedTrack, type MediaPreferences} from './voice-input';
import type {TrackKind} from './voice-call';
export function mediaError(e: unknown) {
 const name = (e as DOMException).name;
 return name === 'NotAllowedError'
  ? 'Разрешите доступ к микрофону или камере в настройках приложения и Windows.'
  : name === 'NotFoundError'
    ? 'Устройство не найдено. Подключите микрофон или камеру.'
    : name === 'NotReadableError'
      ? 'Устройство занято другим приложением. Освободите его и повторите.'
      : (e as Error).message || 'Не удалось подключить устройство.';
}
function videoConstraints(p: MediaPreferences) {
 return {deviceId: p.camera ? {exact: p.camera} : undefined, width: {ideal: 1280}, height: {ideal: 720}};
}
async function captureDevice(
 kind: TrackKind,
 preferences: MediaPreferences,
 shouldReport = () => true,
 videoQuality?: MediaTrackConstraints,
 onMicrophoneOpened?: (track: MediaStreamTrack) => void
) {
 try {
  const stream =
   kind === 'audio'
    ? await captureVoiceStream(preferences, false, onMicrophoneOpened)
    : await navigator.mediaDevices.getUserMedia({video: {...videoConstraints(preferences), ...videoQuality}});
  const track = stream.getTracks().find(t => t.kind === kind);
  if (track && track.readyState === 'live') {
   if (shouldReport()) refreshCapturedDevice(track);
   return track;
  }
  stream.getTracks().forEach(stopCapturedTrack);
  throw new DOMException('Устройство не найдено', 'NotFoundError');
 } catch (error) {
  if (shouldReport())
   recordDesktopDiagnostic(
    kind === 'audio' ? 'voice_microphone' : 'voice_camera',
    (error as DOMException).name === 'NotAllowedError' ? 'device_permission' : 'device_error'
   );
  throw error;
 }
}

export async function captureTrack(
 kind: TrackKind,
 preferences: MediaPreferences,
 isCurrent: () => boolean,
 {
  onMicrophoneOpened,
  signal,
  videoQuality
 }: {
  onMicrophoneOpened?: (track: MediaStreamTrack) => void;
  signal?: AbortSignal;
  videoQuality?: MediaTrackConstraints;
 } = {}
) {
 try {
  return await requestTrack(
   active =>
    captureDevice(kind, preferences, active, videoQuality, track => {
     if (active()) onMicrophoneOpened?.(track);
    }),
   stopCapturedTrack,
   isCurrent,
   signal
  );
 } catch (error) {
  if (kind === 'audio' && (error as DOMException)?.name === 'TimeoutError' && isCurrent())
   recordDesktopDiagnostic('voice_output', 'input_device_failed');
  throw error;
 }
}
