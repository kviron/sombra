import {useState, type MouseEvent} from 'react';
import {openExternal} from '@/shared/api';
import {gifService} from '../model/services/gif-service';
import {useGifPreview, type ResolveGif} from '../model/use-gif-preview';

export function GifMessage({
 link,
 source,
 resolve = gifService.resolve,
 open = openExternal
}: {
 link: string;
 source: string;
 resolve?: ResolveGif;
 open?: (link: string) => Promise<void>;
}) {
 const {ref, visible, result} = useGifPreview(link, resolve);
 const [brokenVideo, setBrokenVideo] = useState(false);
 const unavailable = result === null || brokenVideo;
 const onOpen = (event: MouseEvent<HTMLAnchorElement>) => {
  event.preventDefault();
  void open(link).catch(() => {});
 };
 return (
  <div ref={ref} className="grid w-[260px] max-w-full gap-1">
   {result &&
    !brokenVideo &&
    (result.kind === 'clip' ? (
     visible ? (
      <video
       className="block h-auto w-full rounded-md"
       src={result.video}
       width={result.width || undefined}
       height={result.height || undefined}
       aria-label={result.title}
       controls
       muted
       playsInline
       preload="metadata"
       onError={() => setBrokenVideo(true)}
      />
     ) : (
      <div style={{aspectRatio: `${result.width || 1} / ${result.height || 1}`}} />
     )
    ) : (
     <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${result.title || 'GIF'} · ${source}`}
      onClick={onOpen}
      className="block rounded-md"
     >
      {visible ? (
       result.kind === 'meme' && result.image ? (
        <img
         className="block h-auto w-full rounded-md"
         src={result.image}
         alt={result.title}
         width={result.width || undefined}
         height={result.height || undefined}
         onError={() => setBrokenVideo(true)}
        />
       ) : (
        <video
         className="block h-auto w-full rounded-md"
         src={result.video}
         width={result.width || undefined}
         height={result.height || undefined}
         aria-label={result.title}
         autoPlay
         muted
         loop
         playsInline
         onError={() => setBrokenVideo(true)}
        />
       )
      ) : (
       <div style={{aspectRatio: `${result.width || 1} / ${result.height || 1}`}} />
      )}
     </a>
    ))}
   {(!result || brokenVideo) && (
    <a href={link} target="_blank" rel="noopener noreferrer" className="text-xs underline" onClick={onOpen}>
     {unavailable ? `Медиа недоступно · ${source}` : 'Загрузка…'}
    </a>
   )}
  </div>
 );
}
