import {tauri} from '@/shared/api';
import type {ChatState} from '@/shared/types';
import type {GameOverlayAction} from '@/shared/types/game-overlay';
import type {OverlayBridgeOptions} from './game-overlay-projection';

function base64Frame(bytes: ArrayBuffer) {
 const input = new Uint8Array(bytes);
 let text = '';
 for (let offset = 0; offset < input.length; offset += 16384)
  text += String.fromCharCode(...input.subarray(offset, offset + 16384));
 return btoa(text);
}
const normalizedVolume = (value: number, max: number) => {
 if (!Number.isInteger(value) || value < 0 || value > max) throw new Error('Недопустимая громкость.');
 return value;
};

export async function overlayVoiceAction(
 action: Extract<GameOverlayAction, {room: string}>,
 {state, voice, music, setUserVolume}: OverlayBridgeOptions & {state: ChatState},
 ensureSession: () => void
) {
 if (!('room' in action) || !voice.room || action.room !== voice.room) throw new Error('Голосовая комната изменилась.');
 if (action.type === 'presentation-sources') return tauri.commands.presentation.sources();
 if (action.type === 'presentation-preview') {
  const bytes = await tauri.commands.presentation.preview(action.sourceId);
  ensureSession();
  return base64Frame(bytes);
 }
 if (action.type === 'presentation-quality') {
  const quality = action.quality;
  if (
   !['motion', 'detail', 'custom'].includes(quality.profile) ||
   ![480, 720, 1080, 1440].includes(quality.height) ||
   ![5, 12, 24, 30, 60].includes(quality.frameRate)
  )
   throw new Error('Недопустимое качество демонстрации.');
  voice.savePreferences('presentationQuality', quality);
  return;
 }
 if (action.type === 'presentation-start') return voice.startPresentation(action.source);
 if (action.type === 'voice') {
  if (action.op === 'mic') voice.toggleMic();
  if (action.op === 'deaf') voice.toggleDeaf();
  if (action.op === 'leave') voice.leave();
  if (action.op === 'stop-present') await voice.stopPresentation();
  return;
 }
 if (action.type === 'volume') {
  if (action.user === state.me.id) voice.setMicVolume(normalizedVolume(action.volume, 200));
  else if (state.voicePresence?.[voice.room]?.some(member => member.user === action.user))
   setUserVolume(action.user, normalizedVolume(action.volume, 200));
  return;
 }
 if (action.type === 'music') {
  if (action.op === 'add' && (!action.url || !/^https?:\/\//i.test(action.url) || action.url.length > 2048))
   throw new Error('Укажите ссылку на музыку.');
  await music.command(action.op, action.url, action.limit);
  return;
 }
 if (action.type === 'music-volume') {
  music.setVolume(normalizedVolume(action.volume, 100));
  return;
 }
 if (action.type === 'music-audio') {
  if (action.op === 'retry') music.retryAudio();
  else music.enableAudio();
 }
}
