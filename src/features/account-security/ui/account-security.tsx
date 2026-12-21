import {AlertBackdrop, AlertSurface, DialogBackdrop, DialogSurface} from '@/shared/ui/dialog-surface';
import {SettingsField} from '@/shared/ui/settings-field';
import {TooltipLabel} from '@/shared/ui/tooltip';
// Стили раздела одной таблицей: карточка профиля и секции безопасности. Раньше
// переопределения карточки подключались из profile-media-dialogs.css — порядок сохранён.
import './account-security.css';
import {useEffect, useRef, useState, type ComponentType, type FormEvent} from 'react';
import {AlertDialog, Dialog} from 'radix-ui';
import type {ChatState, ProfileEffectAsset, ProfileDecorationDoc, ProfileEffectTarget, User} from '@/shared/types';
import {Button} from '@/shared/ui/button';
import {Textarea} from '@/shared/ui/textarea';
import {Input} from '@/shared/ui/input';
import {DatePicker} from '@/shared/ui/date-picker';
import {ImageCropDialog, type PreparedProfileImage} from '@/shared/ui/image-crop-dialog';
import {ProfileCover} from '@/shared/ui/profile-cover';
import {AvatarEdit} from '@/shared/ui/avatar-edit';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {Monitor, Camera, Sparkles, Trash2, X} from 'lucide-react';
import {Label} from '@/shared/ui/label';
import {useAccountSecurity} from '../model/use-account-security';
import {
 identityUnchanged,
 deviceLabel,
 emailUnchanged,
 lastSeenLabel,
 sessionTitle
} from '../model/account-security-rules';

/** Что компоненту нужно от диалога медиа; форма описана здесь, чтобы фича не импортировала соседнюю. */
type MediaDialogProps = {
 user: User;
 target: ProfileEffectTarget;
 busy: boolean;
 coverDraft?: PreparedProfileImage | null;
 onApply: (doc: ProfileDecorationDoc | null) => void;
 onCatalog: () => void;
 onClose: () => void;
};

type DecorationPickerProps = {
 user: User;
 target: ProfileEffectTarget;
 catalogSupported?: boolean;
 draftsSupported?: boolean;
 uploadsSupported?: boolean;
 onSave: (doc: ProfileDecorationDoc | null, id?: string, asset?: ProfileEffectAsset) => Promise<void>;
 onClose: () => void;
 onRestoreFocus: () => void;
};

/**
 * Компонент только показывает: сеансы, профиль, картинки, пароль и почта приходят
 * из модели среза, поэтому здесь остались разметка, ref-ы и обработчики форм.
 */
export function AccountSecurity({
 state,
 refresh,
 section,
 profileOpen,
 onProfileOpenChange,
 onMediaSaved,
 mediaDialog: MediaDialog,
 decorationPicker: DecorationPicker
}: {
 state: ChatState | null;
 refresh: () => Promise<ChatState>;
 /** Раздел принадлежит композиции экрана, поэтому здесь только строка. */
 section: string;
 profileOpen: boolean;
 onProfileOpenChange: (open: boolean) => void;
 onMediaSaved: (user: User, field: ProfileEffectTarget | `decoration:${ProfileEffectTarget}`) => void;
 mediaDialog: ComponentType<MediaDialogProps>;
 decorationPicker: ComponentType<DecorationPickerProps>;
}) {
 const {draft, sessions, error, notice, busy, email, name, bio, crop, media, effects, coverSupported, actions} =
  useAccountSecurity({state, refresh, section: profileOpen ? 'profile-editor' : section, onMediaSaved});
 const profileOrigin = useRef<HTMLElement | null>(null);
 const profileTitle = useRef<HTMLHeadingElement>(null);
 const cropOrigin = useRef<HTMLButtonElement | null>(null);
 const effectOrigin = useRef<HTMLButtonElement>(null),
  coverPicker = useRef<HTMLInputElement>(null);

 // Возврат фокуса после кадрирования — забота интерфейса.
 useEffect(() => {
  if (crop || !cropOrigin.current) return;
  const target = cropOrigin.current;
  cropOrigin.current = null;
  const frame = requestAnimationFrame(() => {
   if (target.isConnected && !target.disabled && target.getClientRects().length) target.focus();
  });
  return () => cancelAnimationFrame(frame);
 }, [crop]);

 const [avatarEditing, setAvatarEditing] = useState(false);
 const [removeAvatar, setRemoveAvatar] = useState(false);
 const locked = busy || avatarEditing || !!crop || !!media || !!effects || removeAvatar;
 const [birthdayDraft, setBirthdayDraft] = useState<string>();
 const [discard, setDiscard] = useState(false);
 const birthday = birthdayDraft ?? state?.birthday ?? '';
 const birthdayChanged = state?.birthday !== undefined && birthday !== (state.birthday ?? '');
 const dirty =
  !!state &&
  (!identityUnchanged(name, bio, state.me) ||
   birthdayChanged ||
   draft.avatar !== undefined ||
   draft.cover !== undefined ||
   !!draft.frames.avatar ||
   !!draft.frames.cover);
 const preview = state && {
  ...state.me,
  name,
  bio,
  avatar: draft.avatar === undefined ? state.me.avatar : draft.avatar?.dataUrl,
  decorations: {...state.me.decorations},
  decorationRefs: {...state.me.decorationRefs},
  profileEffectAssets: {...state.me.profileEffectAssets}
 };
 if (preview)
  for (const target of ['avatar', 'cover'] as const) {
   const choice = draft.frames[target];
   if (!choice) continue;
   preview.decorations[target] = choice.decoration ?? undefined;
   preview.decorationRefs[target] = choice.id;
   preview.profileEffectAssets[target] = choice.asset;
  }
 function chooseEffect(
  target: ProfileEffectTarget,
  decoration: ProfileDecorationDoc | null,
  id?: string,
  asset?: ProfileEffectAsset
 ) {
  const same = id
   ? state?.me.decorationRefs?.[target] === id
   : !state?.me.decorationRefs?.[target] &&
     JSON.stringify(state?.me.decorations?.[target] ?? null) === JSON.stringify(decoration);
  actions.stageEffect(target, same ? undefined : {decoration, id, asset});
  actions.closeMedia();
 }
 function closeEditor() {
  actions.resetFields();
  setBirthdayDraft(undefined);
  setDiscard(false);
  onProfileOpenChange(false);
 }
 function pickImage(trigger: HTMLButtonElement) {
  cropOrigin.current = trigger;
  coverPicker.current?.click();
 }
 function openCatalog(target: ProfileEffectTarget) {
  actions.closeMedia();
  effectOrigin.current = document.querySelector<HTMLButtonElement>(
   `.profile-media [data-target="${target}"] [aria-haspopup]`
  );
  actions.openCatalog(target);
 }
 function password(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const data = new FormData(e.currentTarget);
  actions.changePassword({current: data.get('current'), password: data.get('password'), confirm: data.get('confirm')});
 }
 return (
  <>
   <Dialog.Root
    open={profileOpen}
    onOpenChange={open => {
     if (!open && !locked) {
      if (dirty) setDiscard(true);
      else closeEditor();
     }
    }}
   >
    <Dialog.Portal>
     <DialogBackdrop className="z-[1050]" />
     <DialogSurface
      data-profile-editor-dialog
      className="border-border bg-background text-foreground fixed top-1/2 left-1/2 z-[1051] flex max-h-[calc(100dvh-32px)] w-[min(640px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border shadow-lg outline-none"
      aria-describedby={undefined}
      onOpenAutoFocus={event => {
       event.preventDefault();
       profileOrigin.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
       profileTitle.current?.focus();
      }}
      onCloseAutoFocus={event => {
       event.preventDefault();
       const origin = profileOrigin.current;
       if (origin?.isConnected && origin.getClientRects().length) origin.focus();
       else document.querySelector<HTMLElement>('.account-modal .settings-identity')?.focus();
      }}
     >
      <header className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-3">
       <Dialog.Title ref={profileTitle} tabIndex={-1} className="text-sm font-semibold outline-none">
        Редактировать профиль
       </Dialog.Title>
       <Dialog.Close asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Закрыть профиль">
         <X />
        </Button>
       </Dialog.Close>
      </header>
      <form
       id="profile-form"
       className="grid gap-4 overflow-y-auto p-4"
       onSubmit={async e => {
        e.preventDefault();
        if (!dirty || locked) return;
        if (await actions.saveProfile(birthdayChanged ? birthday || null : undefined)) {
         setBirthdayDraft(undefined);
         onProfileOpenChange(false);
        }
       }}
      >
       {state && preview && (
        <div className="approved-profile-grid grid grid-cols-[minmax(0,1fr)] gap-0">
         <div className="profile-media">
          <div
           className="profile-media-item"
           data-target="cover"
           onDragOver={event => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault();
           }}
           onDrop={event => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.stopPropagation();
            const file = event.dataTransfer.files[0];
            if (file && !locked && !state.me.bot && coverSupported) actions.setCrop({file, kind: 'cover'});
           }}
          >
           <ProfileCover
            draft={draft.cover}
            user={preview}
            accountId={state.me.id}
            className="settings-cover-preview"
           />
           <div className="profile-media-chips">
            <Button
             type="button"
             variant="secondary"
             size="sm"
             className="bg-card"
             aria-haspopup="dialog"
             disabled={busy || state.me.bot || !coverSupported}
             onClick={event => pickImage(event.currentTarget)}
            >
             <Camera aria-hidden="true" />
             Изменить обложку
            </Button>
            {(state.me.decorationSupported ?? state.decorationSupported) && (
             <Button
              type="button"
              className="bg-card"
              variant="secondary"
              size="sm"
              aria-haspopup="dialog"
              disabled={busy || state.me.bot}
              onClick={() => actions.openMedia('cover')}
             >
              <Sparkles />
              Эффекты
             </Button>
            )}
            {(draft.cover === undefined ? state.me.cover : draft.cover) && (
             <TooltipLabel content="Удалить обложку">
              <Button
               type="button"
               variant="secondary"
               size="icon-lg"
               className="bg-card"
               aria-label="Удалить обложку"
               disabled={busy}
               onClick={() => actions.stageImage('cover', state.me.cover ? null : undefined)}
              >
               <Trash2 aria-hidden="true" />
              </Button>
             </TooltipLabel>
            )}
           </div>
          </div>
          <div className="profile-media-item" data-target="avatar">
           <AvatarEdit
            compact
            value={preview.avatar}
            name={preview.name}
            disabled={busy || state.me.bot}
            onBusyChange={setAvatarEditing}
            onEditFrame={
             (state.me.decorationSupported ?? state.decorationSupported) ? () => actions.openMedia('avatar') : undefined
            }
            preview={
             <UserAvatar user={preview} size="xl" presence={false} decorative decoration={preview.decorations.avatar} />
            }
            onChange={(_, result) => {
             if (result) actions.stageImage('avatar', result);
             else setRemoveAvatar(true);
            }}
           />
          </div>
          <div className="grid gap-2 px-4 pb-4">
           <p className="text-muted-foreground flex min-h-14 items-center pl-28 text-xs">
            Перетащите фото на аватар или обложку
           </p>
           <Label htmlFor="account-name">Имя пользователя</Label>
           <Input
            id="account-name"
            autoComplete="nickname"
            value={name}
            onChange={event => actions.setName(event.target.value)}
            required
            minLength={2}
            maxLength={32}
            disabled={busy}
           />
           <div className="flex items-center justify-between">
            <Label htmlFor="account-bio">О себе</Label>
            <span id="account-bio-count" className="text-muted-foreground text-xs">
             {bio.length} / 190
            </span>
           </div>
           <Textarea
            rows={3}
            className="min-h-20 resize-y"
            aria-describedby="account-bio-count"
            id="account-bio"
            value={bio}
            placeholder="Расскажите о себе"
            onChange={event => actions.setBio(event.target.value)}
            maxLength={190}
            disabled={busy}
           />
          </div>
          <input
           hidden
           id="account-cover"
           aria-label="Изменить обложку"
           type="file"
           ref={coverPicker}
           accept="image/png,image/jpeg,image/webp,image/gif"
           disabled={busy || state.me.bot || !coverSupported}
           onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) {
             actions.setCrop({file, kind: 'cover'});
            }
           }}
          />
         </div>
        </div>
       )}
       {state && (
        <SettingsField
         label="Дата рождения"
         htmlFor="account-birthday"
         description={
          state.birthday === undefined
           ? 'Доступно после обновления сервера.'
           : 'Видна только вам. Поле можно оставить пустым.'
         }
         control={
          <DatePicker
           id="account-birthday"
           autoComplete="bday"
           min="0001-01-01"
           max={new Date().toISOString().slice(0, 10)}
           disabled={busy || state.birthday === undefined}
           value={birthday}
           onChange={event => setBirthdayDraft(event.target.value)}
          />
         }
        />
       )}
      </form>
      {state && !coverSupported && <p className="settings-hint">Обложки появятся после обновления сервера.</p>}
      {state && !(state.me.decorationSupported ?? state.decorationSupported) && (
       <p className="settings-hint">Украшения появятся после обновления сервера.</p>
      )}
      {state && preview && media && (
       <MediaDialog
        key={`${state.me.id}:${media}`}
        user={preview}
        target={media}
        busy={busy}
        coverDraft={draft.cover}
        onApply={doc => chooseEffect(media, doc)}
        onCatalog={() => openCatalog(media)}
        onClose={actions.closeMedia}
       />
      )}
      {crop && (
       <ImageCropDialog
        file={crop.file}
        kind={crop.kind}
        onConfirm={async result => actions.stageImage(crop.kind, result)}
        onClose={actions.cancelCrop}
       />
      )}
      {state && preview && effects && (
       <DecorationPicker
        key={state.me.id + effects}
        user={preview}
        target={effects}
        catalogSupported={!!state.effectCatalogSupported}
        draftsSupported={!!state.profileEffectDraftsSupported}
        uploadsSupported={!!state.profileEffectUploadsSupported}
        onSave={async (doc, id, asset) => chooseEffect(effects, doc, id, asset)}
        onClose={actions.closeCatalog}
        onRestoreFocus={() => requestAnimationFrame(() => effectOrigin.current?.focus())}
       />
      )}
      <footer className="flex items-center justify-end gap-3 border-t px-4 py-3">
       {error ? (
        <p role="alert" className="text-destructive mr-auto text-sm">
         {error}
        </p>
       ) : (
        notice &&
        !dirty && (
         <p role="status" className="mr-auto text-sm">
          {notice}
         </p>
        )
       )}
       <Button
        type="button"
        disabled={locked}
        onClick={() => (dirty ? setDiscard(true) : closeEditor())}
        variant="outline"
       >
        {dirty ? 'Отмена' : 'Закрыть'}
       </Button>
       {dirty && (
        <Button form="profile-form" type="submit" disabled={locked}>
         Сохранить профиль
        </Button>
       )}
      </footer>
      <AlertDialog.Root
       open={discard || removeAvatar}
       onOpenChange={open => {
        if (!open) {
         setDiscard(false);
         setRemoveAvatar(false);
        }
       }}
      >
       <AlertDialog.Portal>
        <AlertBackdrop className="z-[1052]" />
        <AlertSurface className="bg-popover text-popover-foreground fixed top-1/2 left-1/2 z-[1053] grid w-96 -translate-x-1/2 -translate-y-1/2 gap-3 rounded-xl border p-5">
         <AlertDialog.Title className="font-semibold">
          {removeAvatar ? 'Удалить аватар?' : 'Закрыть профиль?'}
         </AlertDialog.Title>
         <AlertDialog.Description className="text-muted-foreground text-sm">
          {removeAvatar
           ? 'Аватар будет удалён после сохранения профиля.'
           : 'Несохранённые изменения профиля будут потеряны.'}
         </AlertDialog.Description>
         <div className="flex justify-end gap-2">
          <AlertDialog.Cancel asChild>
           <Button variant="outline">{removeAvatar ? 'Отмена' : 'Продолжить редактирование'}</Button>
          </AlertDialog.Cancel>
          <AlertDialog.Action asChild>
           <Button
            variant="destructive"
            onClick={() => {
             if (removeAvatar) {
              actions.stageImage('avatar', state?.me.avatar ? null : undefined);
              setRemoveAvatar(false);
             } else closeEditor();
            }}
           >
            {removeAvatar ? 'Удалить' : 'Не сохранять'}
           </Button>
          </AlertDialog.Action>
         </div>
        </AlertSurface>
       </AlertDialog.Portal>
      </AlertDialog.Root>
     </DialogSurface>
    </Dialog.Portal>
   </Dialog.Root>
   <section hidden={section !== 'profile'} aria-labelledby="account-email-heading">
    <form
     className="settings-form"
     onSubmit={e => {
      e.preventDefault();
      const form = e.currentTarget;
      const data = new FormData(form);
      void actions.changeEmail(data.get('current_password')).then(changed => {
       if (changed) form.reset();
      });
     }}
    >
     <h2 id="account-email-heading" className="text-sm font-semibold">
      Электронная почта
     </h2>
     <SettingsField
      label={<Label htmlFor="account-email">Почта</Label>}
      control={
       <Input
        id="account-email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={e => actions.setEmail(e.target.value)}
        required
        maxLength={254}
       />
      }
     />
     <SettingsField
      label={<Label htmlFor="email-password">Текущий пароль</Label>}
      control={
       <Input
        id="email-password"
        name="current_password"
        type="password"
        autoComplete="current-password"
        required
        maxLength={256}
       />
      }
     />
     <div className="settings-actions">
      <Button variant="secondary" size="sm" disabled={busy || emailUnchanged(email, state?.email)}>
       {busy ? 'Сохраняем…' : 'Изменить почту'}
      </Button>
     </div>
    </form>
   </section>
   <section hidden={section !== 'security'} aria-labelledby="security-heading">
    <h2 id="security-heading" className="sr-only">
     Пароль и безопасность
    </h2>
    <form className="settings-form" onSubmit={password}>
     <div className="grid min-w-0 gap-3">
      <h3 className="text-sm font-semibold">Подтвердите текущий пароль</h3>
      <SettingsField
       label={<Label htmlFor="password-current">Текущий пароль</Label>}
       control={
        <Input
         id="password-current"
         name="current"
         type="password"
         autoComplete="current-password"
         required
         maxLength={256}
        />
       }
      />
     </div>
     <div className="grid min-w-0 gap-3 border-t pt-4">
      <h3 className="text-sm font-semibold">Задайте новый пароль</h3>
      <SettingsField
       label={<Label htmlFor="password-new">Новый пароль</Label>}
       control={
        <Input
         id="password-new"
         name="password"
         type="password"
         autoComplete="new-password"
         required
         minLength={8}
         maxLength={256}
         aria-describedby="password-hint"
        />
       }
      />
      <SettingsField
       label={<Label htmlFor="password-confirm">Повторите пароль</Label>}
       control={
        <Input
         id="password-confirm"
         name="confirm"
         type="password"
         autoComplete="new-password"
         required
         minLength={8}
         maxLength={256}
        />
       }
      />
      <p id="password-hint" className="settings-hint">
       Не менее 8 символов. После смены пароля потребуется войти заново на всех устройствах.
      </p>
     </div>
     <div className="settings-actions">
      <Button size="sm" disabled={busy}>
       {busy ? 'Сохраняем…' : 'Изменить пароль'}
      </Button>
     </div>
    </form>
   </section>
   <section hidden={section !== 'sessions'} aria-labelledby="sessions-heading">
    <h2 id="sessions-heading" className="sr-only">
     Активные сеансы
    </h2>
    <p className="settings-hint">
     С опцией «Оставаться в системе» вход сохраняется на год. Без неё — до 30 дней или 7 дней бездействия.
    </p>
    <h3 className="mt-4 mb-1 text-sm font-semibold">
     Устройства <span className="bg-muted rounded-full px-2 py-0.5 text-[13px] leading-[1.5]">{sessions.length}</span>
    </h3>
    <ul className="divide-y">
     {sessions.map(session => (
      <li key={session.id} className="flex flex-wrap items-center gap-3 py-3">
       <Monitor size={20} aria-hidden="true" className="text-muted-foreground" />
       <div className="min-w-0 flex-1 basis-32 wrap-anywhere">
        <strong className="font-medium">{sessionTitle(session)}</strong>
        <TooltipLabel content={session.device}>
         <p className="text-muted-foreground">{deviceLabel(session.device)}</p>
        </TooltipLabel>
        <small className="text-muted-foreground">Последняя активность: {lastSeenLabel(session.last_seen)}</small>
       </div>
       <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
         if (
          window.confirm(
           session.current
            ? 'Завершить текущий сеанс и выйти из Sombra?'
            : 'Завершить сеанс на устройстве «' + deviceLabel(session.device) + '»?'
          )
         )
          actions.revokeSession(session);
        }}
       >
        Завершить
       </Button>
      </li>
     ))}
    </ul>
    <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
     {sessions.some(item => !item.current) && (
      <Button
       variant="outline"
       size="sm"
       disabled={busy}
       onClick={async () => {
        if (!window.confirm('Выйти на остальных устройствах? Текущий сеанс останется активным.')) return;
        await actions.revokeOthers();
       }}
      >
       Завершить другие сеансы
      </Button>
     )}
     <Button
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={() => {
       if (window.confirm('Выйти на всех устройствах, включая это? Для входа снова потребуется авторизация.'))
        actions.logoutAll();
      }}
     >
      Выйти на всех устройствах
     </Button>
    </div>
   </section>
   {!profileOpen && error && (
    <p className="text-destructive mt-3" role="alert">
     {error}
    </p>
   )}
   {!profileOpen && notice && (
    <p className="mt-3" role="status">
     {notice}
    </p>
   )}
  </>
 );
}
