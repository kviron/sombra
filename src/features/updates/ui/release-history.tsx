import {useEffect, useState} from 'react';
import {ExternalLink, Tag} from 'lucide-react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {openExternal} from '@/shared/api';
import {Button} from '@/shared/ui/button';
import {
 Trace,
 TraceCollapsible,
 TraceCollapsibleContent,
 TraceCollapsibleTrigger,
 TraceDescription,
 TraceIcon,
 TraceLine,
 TraceTitle
} from '@/shared/ui/trace';
import {releaseHistory, releasesPage, releaseUrl, type Release} from '../model/release-history';

const dates = new Intl.DateTimeFormat('ru-RU', {dateStyle: 'medium'});

function ExternalReleaseLink({href, children}: {href: string; children: React.ReactNode}) {
 return (
  <a
   href={href}
   target="_blank"
   rel="noreferrer"
   className="text-primary underline underline-offset-2"
   onClick={event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void openExternal(href).catch(() => {});
   }}
  >
   {children}
  </a>
 );
}

type HistoryActions = {action: (release: Release) => React.ReactNode};
function ReleaseRow({release, action}: {release: Release} & HistoryActions) {
 const [open, setOpen] = useState(false);
 const [notes, setNotes] = useState<string>();
 const [failed, setFailed] = useState(false);
 const [attempt, setAttempt] = useState(0);
 const date = Date.parse(release.publishedAt ?? '');
 const url = releaseUrl(release.tag);

 useEffect(() => {
  if (!open || notes !== undefined) return;
  let current = true;
  void releaseHistory.notes(release.id).then(
   body => {
    if (current) setNotes(body);
   },
   () => {
    if (current) setFailed(true);
   }
  );
  return () => {
   current = false;
  };
 }, [attempt, notes, open, release.id]);

 return (
  <TraceCollapsible
   open={open}
   onOpenChange={next => {
    if (next) setFailed(false);
    setOpen(next);
   }}
  >
   <TraceCollapsibleTrigger className="hover:bg-muted/60 w-full justify-between gap-3 px-2 py-2.5">
    <TraceLine className="w-full">
     <TraceIcon>
      <Tag />
     </TraceIcon>
     <TraceTitle className="text-foreground font-medium">{release.title}</TraceTitle>
     {release.prerelease && <span className="text-muted-foreground shrink-0 text-xs">Предрелиз</span>}
     {Number.isFinite(date) && (
      <TraceDescription className="ml-auto hidden text-xs sm:inline">
       <time dateTime={release.publishedAt}>{dates.format(date)}</time>
      </TraceDescription>
     )}
    </TraceLine>
   </TraceCollapsibleTrigger>
   <TraceCollapsibleContent className="text-sm">
    {failed ? (
     <div className="flex flex-wrap items-center gap-2">
      <p role="status">Не удалось загрузить список изменений.</p>
      <Button
       variant="outline"
       size="sm"
       onClick={() => {
        setFailed(false);
        setAttempt(value => value + 1);
       }}
      >
       Повторить
      </Button>
     </div>
    ) : notes === undefined ? (
     <p role="status">Загружаем список изменений…</p>
    ) : notes ? (
     <div className="release-notes text-foreground/90 overflow-x-auto">
      <Markdown
       skipHtml
       remarkPlugins={[remarkGfm]}
       components={{
        a: ({href, children}) => {
         if (href) {
          try {
           const target = new URL(href, url);
           if (/^https?:$/.test(target.protocol))
            return <ExternalReleaseLink href={target.href}>{children}</ExternalReleaseLink>;
          } catch {
           // A malformed link in release notes remains readable as text.
          }
         }
         return <>{children}</>;
        },
        img: () => null
       }}
      >
       {notes}
      </Markdown>
     </div>
    ) : (
     <p>В GitHub нет описания этой версии.</p>
    )}
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
     <ExternalReleaseLink href={url}>
      Релиз на GitHub <ExternalLink aria-hidden="true" className="inline size-3" />
     </ExternalReleaseLink>
     {action(release)}
    </div>
   </TraceCollapsibleContent>
  </TraceCollapsible>
 );
}

export function UpdateReleaseHistory({action}: HistoryActions) {
 const [releases, setReleases] = useState<Release[]>([]);
 const [nextPage, setNextPage] = useState<number | null>(1);
 const [busy, setBusy] = useState(true);
 const [failed, setFailed] = useState(false);
 const [requestedPage, setRequestedPage] = useState(1);
 const [attempt, setAttempt] = useState(0);

 useEffect(() => {
  let current = true;
  void releaseHistory.list(requestedPage).then(
   page => {
    if (!current) return;
    setReleases(rows => [...rows, ...page.releases.filter(release => !rows.some(row => row.id === release.id))]);
    setNextPage(page.hasMore ? requestedPage + 1 : null);
    setBusy(false);
   },
   () => {
    if (!current) return;
    setFailed(true);
    setBusy(false);
   }
  );
  return () => {
   current = false;
  };
 }, [attempt, requestedPage]);

 return (
  <section className="border-border grid min-w-0 gap-3 border-t pt-5" aria-labelledby="updates-releases-title">
   <div className="flex flex-wrap items-center justify-between gap-2">
    <h2 id="updates-releases-title" className="text-sm font-semibold">
     История релизов
    </h2>
    <ExternalReleaseLink href={releasesPage}>
     GitHub <ExternalLink aria-hidden="true" className="inline size-3" />
    </ExternalReleaseLink>
   </div>
   {!!releases.length && (
    <Trace className="gap-0.5">
     {releases.map(release => (
      <ReleaseRow key={release.id} release={release} action={action} />
     ))}
    </Trace>
   )}
   {busy && (
    <p className="settings-hint" role="status">
     Загружаем историю релизов…
    </p>
   )}
   {failed ? (
    <div className="flex flex-wrap items-center gap-2">
     <p className="settings-hint" role="status">
      Не удалось загрузить релизы GitHub.
     </p>
     <Button
      variant="outline"
      size="sm"
      onClick={() => {
       setFailed(false);
       setBusy(true);
       setAttempt(value => value + 1);
      }}
     >
      Повторить
     </Button>
    </div>
   ) : !busy && nextPage ? (
    <Button
     className="justify-self-start"
     variant="outline"
     size="sm"
     onClick={() => {
      setBusy(true);
      setRequestedPage(nextPage);
     }}
    >
     Более ранние релизы
    </Button>
   ) : !busy && !releases.length ? (
    <p className="settings-hint">Опубликованных релизов пока нет.</p>
   ) : null}
  </section>
 );
}
