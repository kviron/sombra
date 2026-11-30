import {useState} from 'react';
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
 return (
  <div ref={ref} className="grid w-[260px] max-w-full gap-1">
   {result && !brokenVideo && visible && (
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
   )}
   <a
    href={link}
    target="_blank"
    rel="noopener noreferrer"
    className="text-xs underline"
    onClick={event => {
     event.preventDefault();
     void open(link).catch(() => {});
    }}
   >
    {result === null || brokenVideo ? `GIF недоступна · ${source}` : `GIF · ${source}`}
   </a>
  </div>
 );
}
