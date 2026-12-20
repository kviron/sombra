/** Bounded, opt-in and content-free. Decoded fps is not GPU paint fps. */
export function webWallpaperTimings(size = 120) {
 let count = 0;
 let firstDecoded = 0;
 let bridge = 0;
 let decode = 0;

 function reset() {
  count = bridge = decode = 0;
 }

 function frame(requestAt: number, receivedAt: number, decodedAt: number) {
  if (!count) firstDecoded = decodedAt;
  count++;
  bridge += receivedAt - requestAt;
  decode += decodedAt - receivedAt;
  if (count < size) return;
  const interval = decodedAt - firstDecoded;
  const result = {
   frames: count,
   decodedFps: interval > 0 ? ((count - 1) * 1000) / interval : undefined,
   averageBridgeMs: bridge / count,
   averageDecodeMs: decode / count
  };
  reset();
  return result;
 }

 return {frame, reset};
}
