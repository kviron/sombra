import {test} from 'node:test';
import assert from 'node:assert/strict';
import {verifyVoiceWasm} from './voice-wasm.ts';

test('rejects HTML fallback and truncated files before starting RNNoise worklet', () => {
 assert.throws(() => verifyVoiceWasm(new TextEncoder().encode('<!doctype html>').buffer), /формат/);
 assert.throws(() => verifyVoiceWasm(new Uint8Array([0, 97, 115, 109]).buffer), /формат/);
});

test('keeps a valid WASM binary unchanged', () => {
 const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]).buffer;
 assert.equal(verifyVoiceWasm(bytes), bytes);
});
