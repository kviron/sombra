import {DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {useRef} from 'react';
import {Dialog} from 'radix-ui';
import {Check, Sparkles, X} from 'lucide-react';
import type {ProfileDecorationDoc, ProfileEffectTarget, User} from '@/shared/types';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {ProfileCover} from '@/shared/ui/profile-cover';
import {Button} from '@/shared/ui/button';

import type {PreparedProfileImage} from '@/shared/lib/image-crop';
import {cn} from '@/shared/lib';
import {useProfileMedia} from '../model/use-profile-media';
import './profile-media-dialogs.css';

/** Примерка оформления на текущем черновике профиля. */
export function ProfileMediaDialog({
 user,
 target,
 busy,
 coverDraft,
 onApply,
 onCatalog,
 onClose
}: {
 user: User;
 target: ProfileEffectTarget;
 busy: boolean;
 coverDraft?: PreparedProfileImage | null;
 onApply: (doc: ProfileDecorationDoc | null) => void;
 onCatalog: () => void;
 onClose: () => void;
}) {
 const heading = useRef<HTMLHeadingElement>(null);
 const model = useProfileMedia({user, target});
 const locked = busy;
 return (
  <Dialog.Root
   open
   onOpenChange={open => {
    if (!open && !locked) onClose();
   }}
  >
   <Dialog.Portal>
    <DialogBackdrop className="profile-media-overlay" />
    <DialogSurface
     className={cn(
      'profile-media-dialog bg-background border',
      'text-foreground fixed top-1/2 left-1/2 z-[1401] grid max-h-[calc(100vh_-_48px)] w-[min(560px,calc(100vw_-_32px))] [transform:translate(-50%,-50%)] gap-3.5 overflow-auto rounded-[var(--radius)] p-5'
     )}
     data-target={target}
     aria-busy={locked}
     onOpenAutoFocus={event => {
      event.preventDefault();
      heading.current?.focus();
     }}
     onCloseAutoFocus={event => {
      event.preventDefault();
      model.origin.current?.focus();
     }}
     onEscapeKeyDown={event => {
      if (locked) event.preventDefault();
     }}
     onInteractOutside={event => {
      if (locked) event.preventDefault();
     }}
    >
     <header className="flex items-start justify-between gap-4">
      <div>
       <Dialog.Title ref={heading} tabIndex={-1} className="m-0 text-[17px] leading-6 font-semibold">
        {target === 'avatar' ? 'Рамка аватара' : 'Анимация обложки'}
       </Dialog.Title>
       <Dialog.Description className="text-muted-foreground mt-0.5 text-xs leading-[1.5]">
        Выберите оформление и сохраните изменения в профиле.
       </Dialog.Description>
      </div>
      <Dialog.Close asChild>
       <Button type="button" variant="ghost" size="icon" disabled={locked} aria-label="Закрыть окно">
        <X />
       </Button>
      </Dialog.Close>
     </header>
     <section className={cn('profile-media-section', 'border-border grid gap-2 border-t pt-4')}>
      <h3 className="text-muted-foreground m-0 text-xs leading-[1.5] font-medium">
       {target === 'avatar' ? 'Рамка' : 'Анимация'}
      </h3>
      <div
       className="profile-media-options grid grid-cols-3 gap-3"
       data-target={target}
       data-avatar-fx-priority="picker"
       role="group"
       aria-label={target === 'avatar' ? 'Рамки аватара' : 'Анимации обложки'}
      >
       {model.options.map(option => {
        const pressed = model.isSelected(option.doc);
        return (
         <button
          key={option.key}
          type="button"
          className="profile-media-option relative"
          aria-pressed={pressed}
          aria-describedby={option.previewOnly ? 'avatar-frame-preview-hint' : undefined}
          disabled={locked || option.previewOnly}
          onClick={() => onApply(option.doc)}
         >
          {pressed && <Check aria-hidden="true" className="text-primary absolute end-2 top-2 size-3.5" />}
          <span className="profile-media-option-sample grid w-full place-items-center" data-target={target}>
           {target === 'avatar' ? (
            <UserAvatar user={user} size="xl" presence={false} decorative effectAsset={null} decoration={option.doc} />
           ) : (
            <ProfileCover
             user={user}
             draft={coverDraft}
             accountId={user.id}
             className="profile-media-cover"
             decoration={option.doc}
             effectAsset={null}
            />
           )}
          </span>
          <span>{option.title}</span>
         </button>
        );
       })}
      </div>
      {model.options.some(option => option.previewOnly) && (
       <p id="avatar-frame-preview-hint" className="text-muted-foreground text-xs">
        Синие розы и новый обод доступны для просмотра. Их можно будет установить после обновления сервера.
       </p>
      )}
      <Button
       type="button"
       variant="ghost"
       size="sm"
       className="profile-media-catalog justify-self-start"
       disabled={locked}
       onClick={onCatalog}
      >
       <Sparkles />
       Каталог эффектов
      </Button>
     </section>
     <footer className="border-border flex items-center justify-end gap-2 border-t pt-3">
      <Dialog.Close asChild>
       <Button type="button" variant="outline" disabled={locked}>
        Закрыть
       </Button>
      </Dialog.Close>
     </footer>
    </DialogSurface>
   </Dialog.Portal>
  </Dialog.Root>
 );
}
