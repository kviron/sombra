import type {ReactNode} from 'react';
import type {WorkshopKind} from '@/shared/types';
import {workshopKindLabels} from '../model/catalog';

export function WorkshopCard({
 title,
 kind,
 preview,
 extra,
 children
}: {
 title: string;
 kind?: WorkshopKind;
 preview: ReactNode;
 extra?: ReactNode;
 children: ReactNode;
}) {
 return (
  <li className="border-glass-line bg-glass-content flex min-w-0 flex-col gap-2 rounded-lg border p-2">
   {preview}
   <div className="flex items-start justify-between gap-2 px-0.5">
    <div className="min-w-0">
     <p className="truncate text-sm font-medium" title={title}>
      {title}
     </p>
     <p className="text-muted-foreground text-xs">{kind ? workshopKindLabels[kind] : 'Тип не указан'}</p>
    </div>
    {extra}
   </div>
   <div className="mt-auto flex flex-wrap items-center gap-1">{children}</div>
  </li>
 );
}
