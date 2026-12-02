import {useState} from 'react';
import {ClipCard} from './clip-card';
import {gifService} from '../model/services/gif-service';
import {useGifPreview, type ResolveGif} from '../model/use-gif-preview';

export function GifMessage({
 link,
 source,
 resolve = gifService.resolve
}: {
 link: string;
 source: string;
 resolve?: ResolveGif;
}) {
 const {ref, visible, result} = useGifPreview(link, resolve);
 const [brokenMedia, setBrokenMedia] = useState(false);
 const unavailable = result === null || brokenMedia;
 const sticker = result?.kind === 'sticker';
 const aspectRatio = sticker
  ? '1'
  : result && result.width > 0 && result.height > 0
    ? `${result.width} / ${result.height}`
    : '4 / 3';
 const onError = () => setBrokenMedia(true);
 return (
  <div ref={ref} className={`grid max-w-full ${sticker ? 'w-32' : 'w-[260px]'}`}>
   {result && !unavailable ? (
    <div className="relative min-w-0" style={{aspectRatio}}>
     {visible &&
      (result.kind === 'clip' ? (
       <ClipCard item={result} className="absolute inset-0" onError={onError} />
      ) : result.image ? (
       <img
        className="absolute inset-0 block size-full rounded-md object-contain"
        src={result.image}
        alt={result.title || source}
        onError={onError}
       />
      ) : (
       <video
        className="absolute inset-0 block size-full rounded-md object-contain"
        src={result.video}
        aria-label={result.title || source}
        autoPlay
        muted
        loop
        playsInline
        onError={onError}
       />
      ))}
    </div>
   ) : (
    <span className="text-muted-foreground text-xs">{unavailable ? `Медиа недоступно · ${source}` : 'Загрузка…'}</span>
   )}
  </div>
 );
}
