import {tauri} from '@/shared/api';
import {webWallpaperTimings} from './web-wallpaper-timing';

type IdleFrame = {idle: true};
type NativeWgcTiming = Exclude<Awaited<ReturnType<typeof tauri.commands.wallpapers.readWebWgc>>, IdleFrame | null>;
export type WebPointerInput = {x: number; y: number; click?: boolean};
type FrameTiming = NativeWgcTiming & {canvasUs: number; ackUs: number};

export interface WebWallpaperTransport {
 draw(sample?: WebPointerInput, measure?: boolean, frameRate?: number): Promise<FrameTiming | IdleFrame | undefined>;
 extent(): {width: number; height: number};
 pause(value: boolean): Promise<void>;
 dispose(): void;
}

/** The authentic native buffer is only painted and acknowledged inside the trusted WebView. */
export function createWgcFrameTransport(token: string, canvas: HTMLCanvasElement): WebWallpaperTransport {
 const context = canvas.getContext('2d');
 type Handler = (event: {additionalData?: unknown; getBuffer: () => ArrayBuffer}) => void;
 const bridge = (
  window as Window & {
   chrome?: {
    webview?: {
     addEventListener: (name: string, handler: Handler) => void;
     removeEventListener: (name: string, handler: Handler) => void;
     releaseBuffer: (buffer: ArrayBuffer) => void;
    };
   };
  }
 ).chrome?.webview;
 if (!bridge || !context) throw new Error('Не удалось открыть поверхность веб-обоев.');

 let alive = true;
 let sequence = 0;
 let waitFrame:
  | {
     sequence: number;
     resolve: (canvasUs: number | undefined) => void;
     measure: boolean;
     reject: (error: unknown) => void;
    }
  | undefined;

 const shared: Handler = event => {
  const meta = event.additionalData as {
   kind?: string;
   token?: string;
   sequence?: number;
   width?: number;
   height?: number;
  } | null;
  if (meta?.kind !== 'sombra-wallpaper-rgba' || meta.token !== token) return;
  const pending = waitFrame;
  const matches = alive && pending !== undefined && meta.sequence === pending.sequence;
  let buffer: ArrayBuffer | undefined;
  let canvasUs: number;
  try {
   buffer = event.getBuffer();
   if (!matches) return;
   const {width, height} = meta;
   if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width * height * 4 !== buffer.byteLength ||
    buffer.byteLength > 64 * 1024 * 1024
   )
    throw new Error('Веб-рендерер вернул кадр неожиданного размера.');
   const start = pending.measure ? performance.now() : 0;
   if (context.canvas.width !== width) context.canvas.width = width;
   if (context.canvas.height !== height) context.canvas.height = height;
   context.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
   canvasUs = pending.measure ? (performance.now() - start) * 1000 : 0;
  } catch (reason) {
   if (matches) pending.reject(reason);
   return;
  } finally {
   if (buffer) {
    try {
     bridge.releaseBuffer(buffer);
    } catch {
     // Never ACK and reuse a buffer the browser failed to release.
     if (matches) pending.reject(new Error('Не удалось освободить кадр веб-обоев.'));
    }
   }
  }
  if (matches) pending.resolve(canvasUs);
 };
 bridge.addEventListener('sharedbufferreceived', shared);
 async function draw(sample?: WebPointerInput, measure = false, frameRate?: number) {
  if (!alive) return;
  if (waitFrame) throw new Error('Кадр веб-обоев уже обрабатывается.');
  const nextSeq = sequence;
  let timer = 0;
  try {
   const painted = new Promise<number | undefined>((resolve, reject) => {
    waitFrame = {sequence: nextSeq, resolve, reject, measure};
    timer = window.setTimeout(() => reject(new Error('Истекло время ожидания кадра веб-обоев.')), 5000);
   });
   const [native, canvasUs] = await Promise.all([
    tauri.commands.wallpapers.readWebWgc(token, nextSeq, sample, measure, frameRate).then(result => {
     if (result && 'idle' in result) waitFrame?.resolve(undefined);
     return result;
    }),
    painted
   ]);
   if (!alive) return;
   if (native && 'idle' in native) return native;
   if (canvasUs === undefined) throw new Error('Веб-рендерер не подтвердил кадр.');
   const ackStart = measure ? performance.now() : 0;
   await tauri.commands.wallpapers.ackWebWgc(token, nextSeq);
   sequence++;
   if (measure && native) return {...native, canvasUs, ackUs: (performance.now() - ackStart) * 1000};
  } finally {
   window.clearTimeout(timer);
   waitFrame = undefined;
  }
 }

 return {
  draw,
  extent: () => ({width: canvas.width, height: canvas.height}),
  pause: value => tauri.commands.wallpapers.pauseWebWgc(token, value),
  dispose() {
   if (!alive) return;
   alive = false;
   bridge.removeEventListener('sharedbufferreceived', shared);
   waitFrame?.reject(new Error('Показ кадра отменён.'));
  }
 };
}

/** The fallback owns its object URLs; no stale decode can replace a new layer. */
export function createPngFrameTransport(token: string, img: HTMLImageElement): WebWallpaperTransport {
 let timings: ReturnType<typeof webWallpaperTimings> | undefined;
 if (import.meta.env.DEV) {
  try {
   if (sessionStorage.getItem('sombra.workshop.webTiming') === '1') timings = webWallpaperTimings();
  } catch {
   // Metrics are optional even when the browser denies session storage.
  }
 }

 let alive = true;
 let shown: string | undefined;
 let loading: string | undefined;
 let drawing = false;
 const revoke = (url?: string) => {
  if (url) URL.revokeObjectURL(url);
 };

 return {
  async draw(sample) {
   if (!alive) return;
   if (drawing) throw new Error('Кадр веб-обоев уже обрабатывается.');
   drawing = true;
   try {
    const requestAt = timings ? performance.now() : 0;
    const bytes = await tauri.commands.wallpapers.readWebFrame(token, sample);
    const receivedAt = timings ? performance.now() : 0;
    if (!alive) return;
    loading = URL.createObjectURL(new Blob([bytes], {type: 'image/png'}));
    img.src = loading;
    await img.decode().catch(() => {
     throw new Error('Веб-рендерер вернул кадр, который не удалось декодировать.');
    });
    if (!alive) return;
    if (timings) {
     const report = timings.frame(requestAt, receivedAt, performance.now());
     if (report) console.debug('[sombra:workshop-web] frame timing', report);
    }
    revoke(shown);
    shown = loading;
    loading = undefined;

    return undefined;
   } finally {
    drawing = false;
   }
  },
  extent: () => ({width: img.naturalWidth, height: img.naturalHeight}),
  async pause(value) {
   await tauri.commands.wallpapers.pauseWebRuntime(token, value);
   timings?.reset();
  },
  dispose() {
   if (!alive) return;
   alive = false;
   img.removeAttribute('src');
   revoke(loading);
   revoke(shown);
  }
 };
}
