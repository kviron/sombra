import assert from 'node:assert/strict';
import test from 'node:test';
import {verifiedMediaBlob} from './attachment-media.ts';
import {encodeVoiceWave, isVoiceMessage, voiceMessageName, wavePeaks, VOICE_SAMPLE_RATE} from './voice-message.ts';

test('voice messages save real mono PCM with a finite duration and a waveform from their samples', async () => {
 const buffers = [
  Float32Array.of(0, 0, 0.25, -0.25, 0.5, -0.5, -1, 1),
  Float32Array.of(0, 0, 0.25, -0.25, 0.5, -0.5, -1, 1)
 ];
 const blob = encodeVoiceWave(buffers);
 const bytes = await blob.arrayBuffer();
 const header = new DataView(bytes);
 assert.equal(blob.type, 'audio/wav');
 const name = voiceMessageName();
 const serverFile = {name, mime: 'application/octet-stream', data: Buffer.from(bytes).toString('base64')};
 const received = verifiedMediaBlob(serverFile, {...serverFile, id: 'file', size: bytes.byteLength}, 'audio');
 assert.equal(received.type, 'audio/wav');
 assert.equal(header.getUint16(22, true), 1);
 assert.equal(header.getUint32(24, true), VOICE_SAMPLE_RATE);
 assert.equal(header.getUint32(40, true), 16);
 assert.equal(header.getInt16(56, true), -32768);
 assert.equal(header.getInt16(58, true), 32767);
 assert.deepEqual(
  wavePeaks(bytes, 4).map(n => Math.round(n * 100)),
  [0, 25, 50, 100]
 );
 assert.deepEqual(wavePeaks(new ArrayBuffer(44)), []);
});

test('name for a recorded WAV is recognized independently of attachment mime', () => {
 const name = voiceMessageName(new Date('2026-11-30T00:00:00.012Z'));
 assert.equal(name, 'Голосовое сообщение 2026-11-30 00-00-00-012Z.wav');
 assert.equal(isVoiceMessage(name), true);
 assert.equal(isVoiceMessage('Voice note.mp3'), false);
});
test('a voice recording can reject an empty or inaudibly quiet signal before upload', () => {
 const options = {requireSignal: true};
 assert.throws(() => encodeVoiceWave([Float32Array.of(0, 0, 0)], options), /сигнал/i);
 assert.throws(() => encodeVoiceWave([Float32Array.of(0.00001, -0.00001)], options), /сигнал/i);
 assert.equal(encodeVoiceWave([Float32Array.of(0.05, -0.05)], options).type, 'audio/wav');
});
test('applies the microphone gain before clipping and checking the WAV signal', async () => {
 const channels = [Float32Array.of(0.25, -0.75)];
 const half = await encodeVoiceWave(channels, {gain: 0.5}).arrayBuffer();
 assert.equal(new DataView(half).getInt16(44, true), 4096);
 const amplified = await encodeVoiceWave(channels, {gain: 2}).arrayBuffer();
 assert.equal(new DataView(amplified).getInt16(46, true), -32768);
 assert.throws(() => encodeVoiceWave(channels, {gain: 0, requireSignal: true}), /сигнал/i);
});
