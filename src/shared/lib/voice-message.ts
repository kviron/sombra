export const VOICE_SAMPLE_RATE = 24_000;
export const VOICE_LIMIT_MS = 120_000;
const WAV_HEADER_BYTES = 44;

export function voiceMessageName(date = new Date()) {
 return 'Голосовое сообщение ' + date.toISOString().replace('T', ' ').replace(/[:.]/g, '-') + '.wav';
}

export const isVoiceMessage = (name: string) =>
 /^Голосовое сообщение \d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}-\d{3}Z\.wav$/.test(name);

export function encodeVoiceWave(channels: ReadonlyArray<Float32Array>, {requireSignal = false, gain = 1} = {}) {
 const frames = Math.min(channels[0]?.length ?? 0, (VOICE_SAMPLE_RATE * VOICE_LIMIT_MS) / 1000);
 const bytes = new ArrayBuffer(WAV_HEADER_BYTES + frames * 2);
 const view = new DataView(bytes);
 const text = (offset: number, value: string) => {
  for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
 };
 text(0, 'RIFF');
 view.setUint32(4, bytes.byteLength - 8, true);
 text(8, 'WAVEfmt ');
 view.setUint32(16, 16, true);
 view.setUint16(20, 1, true);
 view.setUint16(22, 1, true);
 view.setUint32(24, VOICE_SAMPLE_RATE, true);
 view.setUint32(28, VOICE_SAMPLE_RATE * 2, true);
 view.setUint16(32, 2, true);
 view.setUint16(34, 16, true);
 text(36, 'data');
 view.setUint32(40, frames * 2, true);
 let peak = 0;
 for (let i = 0; i < frames; i++) {
  let sum = 0;
  for (const channel of channels) sum += channel[i];
  const sample = Math.max(-1, Math.min(1, (sum / channels.length) * gain));
  const pcm = Math.round(sample * (sample < 0 ? 32768 : 32767));
  peak = Math.max(peak, Math.abs(pcm));
  view.setInt16(WAV_HEADER_BYTES + i * 2, pcm, true);
 }
 // 32 PCM steps at 16 bits are about -60 dBFS.
 if (requireSignal && peak < 32) throw new Error('Микрофон не записал сигнал. Проверьте устройство в настройках.');
 return new Blob([bytes], {type: 'audio/wav'});
}

/** This layout matches the WAVs recorded by Sombra. Other layouts retain the regular seek bar. */
export function wavePeaks(bytes: ArrayBuffer, bars = 52) {
 if (bytes.byteLength < WAV_HEADER_BYTES) return [];
 const view = new DataView(bytes);
 if (
  view.getUint32(0) !== 0x52494646 ||
  view.getUint32(8) !== 0x57415645 ||
  view.getUint32(12) !== 0x666d7420 ||
  view.getUint32(16, true) !== 16 ||
  view.getUint16(20, true) !== 1 ||
  view.getUint16(22, true) !== 1 ||
  view.getUint16(34, true) !== 16 ||
  view.getUint32(36) !== 0x64617461
 )
  return [];
 const frames = Math.min(view.getUint32(40, true), bytes.byteLength - WAV_HEADER_BYTES) >> 1;
 if (!frames) return [];
 return Array.from({length: Math.min(bars, frames)}, (_, index) => {
  const count = Math.min(bars, frames);
  const start = Math.floor((index * frames) / count),
   end = Math.floor(((index + 1) * frames) / count);
  let peak = 0;
  for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(view.getInt16(WAV_HEADER_BYTES + i * 2, true)));
  return peak / 32768;
 });
}
