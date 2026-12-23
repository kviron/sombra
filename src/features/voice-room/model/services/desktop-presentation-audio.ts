type NativeAudio = {start: () => Promise<void>; read: () => Promise<ArrayBuffer>; stop: () => Promise<void>};

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const timeout = 2500;
async function within<T>(operation: Promise<T>, message: string): Promise<T> {
 let timer: ReturnType<typeof setTimeout>;
 try {
  return await Promise.race([
   operation,
   new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeout);
   })
  ]);
 } finally {
  clearTimeout(timer!);
 }
}

/** The graph has exactly one destination, the stream for transmission; never play locally. */
export async function desktopPresentationAudio(native: NativeAudio, isCurrent: () => boolean, workletUrl: string) {
 const context = new AudioContext({sampleRate: 48000});
 let node: AudioWorkletNode | undefined;
 let track: MediaStreamTrack | undefined;
 let armed = false;
 let ended = false;
 let awaiting = false;
 let postedAt = 0;
 let watchdog: ReturnType<typeof setInterval> | undefined;
 const stopNative = () => native.stop().catch(() => {});
 function close(notify = false) {
  if (ended) return;
  ended = true;
  clearInterval(watchdog);
  node?.port.close();
  node?.disconnect();
  if (track?.readyState === 'live') {
   track.stop();
   if (notify) track.dispatchEvent(new Event('ended'));
  }
  if (armed) void stopNative();
  void context.close().catch(() => {});
 }
 const active = () =>
  !ended &&
  context.state !== 'closed' &&
  isCurrent() &&
  (!track || (track.readyState === 'live' && context.state === 'running'));
 try {
  if (context.sampleRate !== 48000) throw new Error('Захват звука требует аудиорендера 48 кГц.');
  await within(Promise.all([context.audioWorklet.addModule(workletUrl), context.resume()]), 'Аудиорендер недоступен.');
  if (!active() || context.state !== 'running') throw new Error('Захват звука отменён или недоступен.');
  node = new AudioWorkletNode(context, 'sombra-presentation-audio', {
   numberOfInputs: 0,
   numberOfOutputs: 1,
   outputChannelCount: [2]
  });
  const output = context.createMediaStreamDestination();
  node.connect(output);
  track = output.stream.getAudioTracks()[0];
  if (!track) throw new Error('Не удалось создать дорожку звука демонстрации.');
  node.port.onmessage = ({data}) => {
   if (data === 'ready') awaiting = false;
  };
  node.onprocessorerror = () => close(true);
  // Cleanup may occur while native start is in flight. Its late acknowledgement must stop again.
  armed = true;
  const start = native.start();
  watchdog = setInterval(() => {
   if (!active()) close(true);
  }, 50);
  void start.then(
   () => {
    if (!active()) void stopNative();
   },
   () => {}
  );
  await within(start, 'Не удалось своевременно включить захват звука.');
  if (!active()) throw new Error('Захват звука отменён.');
  const result = track;
  void (async () => {
   try {
    while (active()) {
     const started = performance.now();
     if (awaiting && started - postedAt > timeout) throw new Error('Аудиорендер демонстрации остановился.');
     if (!awaiting) {
      const bytes = await within(native.read(), 'Время ожидания данных звука истекло.');
      if (!active()) break;
      if (bytes.byteLength % 8 !== 0 || bytes.byteLength > 5760 * 8)
       throw new Error('Некорректный блок звука демонстрации.');
      if (bytes.byteLength) {
       const floats = new Float32Array(bytes);
       awaiting = true;
       postedAt = performance.now();
       node!.port.postMessage(floats, [bytes]);
      }
     }
     await sleep(Math.max(5, 20 - (performance.now() - started)));
    }
   } catch {
    close(true);
   } finally {
    close(true);
   }
  })();
  return result;
 } catch (error) {
  close(true);
  throw error;
 }
}
