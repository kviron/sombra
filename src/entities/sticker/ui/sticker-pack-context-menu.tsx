import type {UserChoice} from '@/shared/ui/user-choice-row';
import {useRef, type ReactElement} from 'react';
import {Download, Gift, HandHeart, Pencil, Plus, Trash2, Upload} from 'lucide-react';
import type {Sticker} from '@/shared/types';
import {EntityContextMenu} from '@/shared/ui/entity-context-menu';
import type {PublicPack} from '../model/public-packs';
import {useStickerPackActions} from '../model/use-sticker-pack-actions';
import {StickerPackActionDialogs} from './sticker-pack-action-dialogs';

export function StickerPackContextMenu({
 stickers,
 publicPack,
 editing,
 catalog,
 recipients,
 busy,
 refresh,
 children
}: {
 stickers?: Sticker[];
 publicPack?: PublicPack;
 editing?: boolean;
 catalog?: boolean;
 recipients?: readonly UserChoice[];
 busy: boolean;
 refresh: () => Promise<unknown>;
 children: ReactElement;
}) {
 const source = stickers?.[0];
 const title = publicPack?.name || source?.pack || 'Без набора';
 const actions = useStickerPackActions({stickers, publicPack, title, refresh});
 const trigger = useRef<HTMLSpanElement>(null);
 const disabled = busy || actions.busy;
 const installed = source?.packInstalled;
 return (
  <span ref={trigger} className="grid min-w-0">
   <EntityContextMenu
    actions={
     publicPack
      ? [
         {
          label: publicPack.installed ? 'Убрать из моих стикеров' : 'Добавить к себе',
          icon: publicPack.installed ? Trash2 : Plus,
          onSelect: actions.changeMembership,
          disabled
         }
        ]
      : source
        ? [
           ...(!installed && editing && source.packId
            ? [{label: 'Переименовать', icon: Pencil, onSelect: actions.rename, disabled}]
            : []),
           ...(!installed && source.pack ? [{label: 'Удалить', icon: Trash2, onSelect: actions.remove, disabled}] : []),
           ...(catalog && source.packId
            ? [
               {
                label: installed
                 ? 'Убрать из моих стикеров'
                 : source.packPublic
                   ? 'Снять с публикации'
                   : 'Опубликовать',
                icon: installed ? Trash2 : Upload,
                onSelect: actions.changePublication,
                disabled
               }
              ]
            : []),
           ...(!installed && recipients && source.packId
            ? [
               {
                label: 'Подарить…',
                icon: Gift,
                onSelect: () => actions.share('gift'),
                disabled: disabled || !recipients.length
               },
               {
                label: 'Отдать…',
                icon: HandHeart,
                onSelect: () => actions.share('give'),
                disabled: disabled || !recipients.length
               }
              ]
            : []),
           ...(!source.packGifted
            ? [{label: 'Скачать ZIP', icon: Download, onSelect: actions.downloadZip, disabled}]
            : [])
          ]
        : []
    }
   >
    {children}
   </EntityContextMenu>
   <StickerPackActionDialogs
    title={title}
    actions={actions}
    recipients={recipients}
    restoreFocus={() => trigger.current?.querySelector('button')?.focus({preventScroll: true})}
   />
  </span>
 );
}
