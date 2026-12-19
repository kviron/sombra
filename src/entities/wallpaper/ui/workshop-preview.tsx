import {useEffect, useRef, useState} from 'react';
import {Image, Maximize2, X} from 'lucide-react';
import {Dialog} from 'radix-ui';
import {tauri} from '@/shared/api';
import type {CatalogItem} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {assetLimit, sniff} from '../model/selection';

const previewBox =
 'bg-muted/50 text-muted-foreground grid aspect-video w-full place-items-center overflow-hidden rounded-md';
const motionPreference = '(prefers-reduced-motion: reduce)';

export function LocalWorkshopPreview({item, fallback}: {item: CatalogItem; fallback?: string | null}) {
 const anchor = useRef<HTMLDivElement>(null);
 const [src, setSrc] = useState<string>();
 useEffect(() => {
  const node = anchor.current;
  if (!node || !item.previewMime) return;
  let active = true;
  let url: string | undefined;
  const load = () => {
   void tauri.commands.wallpapers
    .previewCatalog(item.id)
    .then(bytes => {
     if (!active) return;
     url = URL.createObjectURL(new Blob([bytes], {type: item.previewMime ?? undefined}));
     setSrc(url);
    })
    .catch(() => {});
  };
  const observer = new IntersectionObserver(entries => {
   if (!active || !entries.some(entry => entry.isIntersecting)) return;
   observer.disconnect();
   load();
  });
  observer.observe(node);
  return () => {
   active = false;
   observer.disconnect();
   if (url) URL.revokeObjectURL(url);
  };
 }, [item.id, item.previewMime]);
 return (
  <div ref={anchor}>
   <WorkshopPreview
    src={src ?? fallback}
    title={item.title}
    hasPoster={!!item.previewMime}
    videoId={item.kind === 'video' && item.importKind === 'video' ? item.id : undefined}
   />
  </div>
 );
}

function Poster({src, grid = false}: {src?: string | null; grid?: boolean}) {
 return src ? (
  <PosterImage key={src} src={src} grid={grid} />
 ) : (
  <Image className="text-muted-foreground size-5" aria-hidden />
 );
}

function PosterImage({src, grid}: {src: string; grid: boolean}) {
 const [failed, setFailed] = useState(false);
 return failed ? (
  <Image className="text-muted-foreground size-5" aria-hidden />
 ) : (
  <img
   alt=""
   src={src}
   onError={() => setFailed(true)}
   loading={grid ? 'lazy' : undefined}
   decoding="async"
   referrerPolicy="no-referrer"
   className={grid ? 'size-full object-cover' : 'max-h-[72dvh] w-full rounded-md object-contain'}
   draggable={false}
  />
 );
}

function LivePreview({id, poster}: {id: string; poster?: string | null}) {
 const [reduced, setReduced] = useState(() => matchMedia(motionPreference).matches);
 useEffect(() => {
  const motion = matchMedia(motionPreference);
  const sync = () => setReduced(motion.matches);
  sync();
  motion.addEventListener('change', sync);
  return () => motion.removeEventListener('change', sync);
 }, []);
 return reduced ? (
  <div className={previewBox + ' max-h-[72dvh]'}>
   <Poster src={poster} />
  </div>
 ) : (
  <VideoFromCatalog id={id} poster={poster} />
 );
}

function VideoFromCatalog({id, poster}: {id: string; poster?: string | null}) {
 const [result, setResult] = useState<{url: string} | {error: true}>();
 const [decoded, setDecoded] = useState(false);
 useEffect(() => {
  let active = true;
  let url: string | undefined;
  void tauri.commands.wallpapers
   .previewCatalog(id, false, true)
   .then(bytes => {
    if (!active) return;
    const mime = sniff(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
    if (bytes.byteLength > assetLimit || (mime !== 'video/mp4' && mime !== 'video/webm'))
     throw new Error('Unsupported preview');
    url = URL.createObjectURL(new Blob([bytes], {type: mime}));
    setResult({url});
   })
   .catch(() => {
    if (active) setResult({error: true});
   });
  return () => {
   active = false;
   if (url) URL.revokeObjectURL(url);
  };
 }, [id]);
 return (
  <div className={previewBox + ' relative max-h-[72dvh]'}>
   {!decoded || !result || 'error' in result ? <Poster src={poster} /> : null}
   {result && 'url' in result && (
    <MotionPreview
     key={result.url}
     url={result.url}
     ready={() => setDecoded(true)}
     onError={() => {
      URL.revokeObjectURL(result.url);
      setResult({error: true});
     }}
    />
   )}
   {!result && (
    <p className="sr-only" role="status">
     Загружаю видео…
    </p>
   )}
   {result && 'error' in result && (
    <p
     className="bg-background/85 text-foreground absolute right-2 bottom-2 left-2 rounded-md p-2 text-xs"
     role="status"
    >
     Видео не удалось воспроизвести. {poster ? 'Показано изображение.' : 'У проекта нет изображения для предпросмотра.'}
    </p>
   )}
  </div>
 );
}

function MotionPreview({url, ready, onError}: {url: string; ready: () => void; onError: () => void}) {
 const ref = useRef<HTMLVideoElement>(null);
 useEffect(() => {
  const video = ref.current;
  if (!video) return;
  const sync = () => {
   if (document.hidden || matchMedia(motionPreference).matches) video.pause();
   else void video.play().catch(() => {});
  };
  video.src = url;
  sync();
  document.addEventListener('visibilitychange', sync);
  return () => {
   document.removeEventListener('visibilitychange', sync);
   video.pause();
   video.removeAttribute('src');
   video.load();
  };
 }, [url]);
 return (
  <video
   ref={ref}
   muted
   loop
   playsInline
   preload="metadata"
   data-workshop-video-preview
   onLoadedData={ready}
   onError={onError}
   className="pointer-events-none absolute inset-0 size-full object-contain"
  />
 );
}

export function WorkshopPreview({
 src,
 title,
 videoId,
 hasPoster = false
}: {
 src?: string | null;
 title: string;
 videoId?: string;
 hasPoster?: boolean;
}) {
 const [open, setOpen] = useState(false);
 if (!src && !hasPoster && !videoId)
  return (
   <div className={previewBox}>
    <Poster />
   </div>
  );
 return (
  <Dialog.Root open={open} onOpenChange={setOpen}>
   <Dialog.Trigger
    type="button"
    aria-label={'Посмотреть обои: ' + title}
    className={previewBox + ' group focus-visible:outline-ring relative cursor-zoom-in focus-visible:outline-2'}
   >
    <Poster src={src} grid />
    <span className="bg-background/80 text-foreground group-hover:bg-background absolute right-2 bottom-2 rounded-md p-1.5">
     <Maximize2 className="size-3.5" aria-hidden />
    </span>
   </Dialog.Trigger>
   <Dialog.Portal>
    <DialogBackdrop className="z-[160]" />
    <DialogSurface className="border-glass-line text-foreground fixed top-1/2 left-1/2 z-[161] grid w-[min(94vw,840px)] -translate-1/2 gap-3 rounded-xl border p-3">
     <div className="flex items-center justify-between gap-2">
      <Dialog.Title className="min-w-0 text-sm font-semibold break-words">{title}</Dialog.Title>
      <Dialog.Close asChild>
       <Button type="button" size="icon-sm" variant="ghost" aria-label="Закрыть превью">
        <X />
       </Button>
      </Dialog.Close>
     </div>
     <Dialog.Description className="sr-only">Предпросмотр обоев</Dialog.Description>
     {open && videoId ? <LivePreview key={videoId} id={videoId} poster={src} /> : <Poster src={src} />}
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
