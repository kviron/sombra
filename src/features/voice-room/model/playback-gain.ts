// Maximum monitor gain matches the local microphone test (400%); participant gain is at most 200%.
const MAX_GAIN = 4;
const KNEE = 0.8;
const CEILING = 0.98;

export function playbackNormalizedGain(volume: number) {
 return Number.isFinite(volume) ? Math.min(MAX_GAIN, Math.max(0, volume / 100)) / MAX_GAIN : 0;
}

/** Linear up to the knee; smooth monotonic limiting above it. Input is normalized by MAX_GAIN. */
export function playbackGainCurve() {
 const curve = new Float32Array(4097);
 for (let index = 0; index < curve.length; index++) {
  const x = ((2 * index) / (curve.length - 1) - 1) * MAX_GAIN;
  const magnitude = Math.abs(x);
  curve[index] =
   Math.sign(x) *
   (magnitude <= KNEE ? magnitude : KNEE + (CEILING - KNEE) * (1 - Math.exp(-(magnitude - KNEE) / (CEILING - KNEE))));
 }
 return curve;
}
