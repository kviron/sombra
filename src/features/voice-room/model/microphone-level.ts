/** RMS in dBFS: silence stays empty; normal speech is visible without clipping. */
export function microphoneLevel(samples: Float32Array, gain = 1) {
 if (!samples.length || gain <= 0) return 0;
 let energy = 0;
 for (const sample of samples) energy += sample * sample;
 const rms = Math.sqrt(energy / samples.length) * gain;
 if (!Number.isFinite(rms) || rms <= 0.001) return 0;
 return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 60));
}

/** Track peak overload separately from RMS so short, clipped syllables remain visible. */
export function microphoneSignal(samples: Float32Array, gain: number) {
 if (samples.some(sample => Math.abs(sample * gain) >= 1)) return 'clipping';
 return microphoneLevel(samples, gain) < 0.4 ? 'quiet' : 'ok';
}
