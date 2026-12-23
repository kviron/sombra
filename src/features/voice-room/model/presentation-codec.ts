// WebCodecs only probes capabilities when an actual local video track is negotiated.
export function createVideoCodecPolicy(probe = probeHardwareH264) {
 let pending: Promise<boolean> | undefined,
  confirmed = false;
 return {
  forFirstDescription(hasLocalVideo: boolean): boolean | Promise<boolean> {
   if (!hasLocalVideo) return confirmed;
   return (pending ??= probe().then(
    supported => (confirmed = supported),
    () => false
   ));
  }
 };
}
export const videoCodecPolicy = createVideoCodecPolicy();

async function probeHardwareH264() {
 if (typeof VideoEncoder === 'undefined') return false;
 try {
  const result = await Promise.race([
   VideoEncoder.isConfigSupported({
    codec: 'avc1.42E02A',
    width: 1920,
    height: 1080,
    bitrate: 8000000,
    framerate: 60,
    hardwareAcceleration: 'prefer-hardware',
    latencyMode: 'realtime'
   }),
   new Promise<undefined>(resolve => setTimeout(resolve, 2500))
  ]);
  return !!result?.supported;
 } catch {
  return false;
 }
}
export function preferH264(transceiver: RTCRtpTransceiver) {
 try {
  const codecs = RTCRtpReceiver.getCapabilities('video')?.codecs;
  if (!codecs?.some(codec => codec.mimeType.toLowerCase() === 'video/h264')) return;
  const rank = (codec: RTCRtpCodec) => (codec.mimeType.toLowerCase() === 'video/h264' ? 0 : 1);
  transceiver.setCodecPreferences([...codecs].sort((a, b) => rank(a) - rank(b)));
 } catch {
  // Some WebViews expose codecs that cannot be used in a preference list. Keep the default order.
 }
}

export function outgoingVideo(stats: RTCStatsReport) {
 for (const item of stats.values()) {
  if (item.type !== 'outbound-rtp' || item.kind !== 'video' || !item.frameWidth || !item.frameHeight) continue;
  const codec = stats.get(item.codecId)?.mimeType?.split('/')[1];
  const encoder = item.powerEfficientEncoder === true ? 'GPU' : item.powerEfficientEncoder === false ? 'ПО' : undefined;
  const fps = typeof item.framesPerSecond === 'number' ? Math.round(item.framesPerSecond) + ' к/с' : undefined;
  return [codec, encoder, item.frameWidth + '×' + item.frameHeight, fps].filter(Boolean).join(' · ');
 }
}
