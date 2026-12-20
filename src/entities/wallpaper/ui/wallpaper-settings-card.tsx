import {useId, type ReactNode} from 'react';
import {Film, Image as WallpaperIcon, LoaderCircle} from 'lucide-react';
import {Card, CardContent} from '@/shared/ui/card';

export function WallpaperSettingsCard({
 title,
 selection,
 thumbnail,
 video,
 busy,
 actions,
 details,
 error,
 message
}: {
 title: string;
 selection: string;
 thumbnail?: string;
 video?: boolean;
 busy?: boolean;
 actions: ReactNode;
 details?: ReactNode;
 error?: string;
 message?: string;
}) {
 const heading = useId();
 return (
  <Card
   role="region"
   aria-labelledby={heading}
   size="sm"
   className="glass-panel border-glass-line gap-2 border bg-transparent ring-0"
  >
   <CardContent className="flex min-w-0 flex-wrap items-center justify-between gap-2">
    <header className="flex min-w-0 items-center gap-2.5">
     <span
      className="bg-muted/40 border-glass-line text-foreground grid h-8 w-12 shrink-0 place-items-center overflow-hidden rounded-md border"
      aria-hidden="true"
     >
      {thumbnail ? (
       <img alt="" src={thumbnail} className="size-full object-cover" />
      ) : busy ? (
       <LoaderCircle className="size-4 motion-safe:animate-spin" />
      ) : video ? (
       <Film className="size-4" />
      ) : (
       <WallpaperIcon className="size-4" />
      )}
     </span>
     <div className="min-w-0">
      <h3 id={heading} className="text-sm font-semibold">
       {title}
      </h3>
      <p className="text-muted-foreground text-xs">{selection}</p>
     </div>
    </header>
    <div className="flex flex-wrap items-center gap-1">{actions}</div>
   </CardContent>
   {details && (
    <CardContent>
     <div className="border-glass-line grid min-w-0 gap-1 border-t pt-2">{details}</div>
    </CardContent>
   )}
   {busy && (
    <span role="status" className="sr-only">
     Обработка обоев…
    </span>
   )}
   {error ? (
    <CardContent className="text-destructive text-sm" role="alert">
     {error}
    </CardContent>
   ) : message ? (
    <CardContent className="text-muted-foreground text-xs" role="status">
     {message}
    </CardContent>
   ) : undefined}
  </Card>
 );
}
