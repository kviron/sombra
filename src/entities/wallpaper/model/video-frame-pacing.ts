// Shared presentation cadence: cap output without changing the source's playback speed.
export function nextWallpaperFrameTime(now: number, due: number, interval: number): number | undefined {
 // Small tolerance keeps nominal 30/60 Hz stable despite compositor clock jitter.
 if (due === Number.NEGATIVE_INFINITY) return now + interval;
 if (now + 0.75 < due) return undefined;
 return Math.max(due + interval, now + interval / 2);
}

export function wallpaperCanvasSize(width: number, height: number) {
 // Bound the cost of copying large frames. Auto mode never uses a canvas.
 const scale = Math.min(1, Math.sqrt((1920 * 1080) / (width * height)));
 return {width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale))};
}
