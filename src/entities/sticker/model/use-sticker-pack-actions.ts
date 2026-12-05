import {useRef, useState} from 'react';
import {toast} from 'sonner';
import type {Sticker} from '@/shared/types';
import type {StickerPackShareMode} from '@/shared/types/sticker-pack-sharing';
import {stickerService} from './services/sticker-service';
import {changeLibraryPack, editStickerPack, removeLibraryPack, type StickerPackEdit} from './sticker-library';
import {setPublicPackInstalled, type PublicPack} from './public-packs';
import {downloadStickerPack} from './sticker-download';

type Options = {
 stickers?: Sticker[];
 publicPack?: Pick<PublicPack, 'id' | 'installed'>;
 title: string;
 refresh?: () => Promise<unknown>;
 bot?: string;
 onRename?: () => void;
};

type Confirmation = {
 title: string;
 description: string;
 label: string;
 destructive?: boolean;
 run: () => Promise<void>;
};

export function useStickerPackActions({stickers = [], publicPack, title, refresh, bot, onRename}: Options) {
 const source = stickers[0];
 const [renaming, setRenaming] = useState(false);
 const [sharing, setSharing] = useState<StickerPackShareMode>();
 const [confirmation, setConfirmation] = useState<Confirmation>();
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState('');
 const pending = useRef(false);

 async function execute(action: () => Promise<unknown>, onFailure?: (message: string) => void) {
  if (pending.current) return false;
  pending.current = true;
  setBusy(true);
  setError('');
  try {
   await action();
   return true;
  } catch (reason) {
   const message = reason instanceof Error ? reason.message : 'Не удалось выполнить действие с набором.';
   if (onFailure) onFailure(message);
   else setError(message);
   return false;
  } finally {
   pending.current = false;
   setBusy(false);
  }
 }

 function cancel() {
  if (pending.current) return;
  setRenaming(false);
  setSharing(undefined);
  setConfirmation(undefined);
  setError('');
 }

 function rename() {
  if (!refresh || !source?.packId || source.packInstalled || pending.current) return;
  setError('');
  setRenaming(true);
 }

 function saveName(edit: StickerPackEdit) {
  if (!refresh || !source || edit.type !== 'rename') return Promise.resolve(false);
  return execute(async () => {
   onRename?.();
   await editStickerPack(source, edit, refresh, bot);
   toast.success('Набор переименован.');
  });
 }

 function share(mode: StickerPackShareMode) {
  if (!source?.packId || source.packInstalled || pending.current) return;
  setError('');
  setSharing(mode);
 }

 async function shareWith(recipient: string) {
  const packId = source?.packId;
  if (!sharing || !refresh || !packId) return false;
  const saved = await execute(async () => {
   await stickerService.sharePack({packId, recipient, mode: sharing});
   await refresh();
   toast.success(sharing === 'give' ? 'Владение набором передано.' : 'Друг получил доступ к набору.');
  });
  if (saved) setSharing(undefined);
  return saved;
 }

 function remove() {
  const pack = source?.pack;
  if (!refresh || !pack || source?.packInstalled || pending.current) return;
  setError('');
  setConfirmation({
   title: 'Удалить набор?',
   description: 'Набор будет удалён из вашей коллекции. Уже отправленные стикеры сохранятся в переписках.',
   label: 'Удалить',
   destructive: true,
   run: async () => {
    await removeLibraryPack(pack, bot);
    await refresh();
    toast.success('Набор удалён.');
   }
  });
 }

 function confirmRemoval(run: () => Promise<void>) {
  setError('');
  setConfirmation({
   title: 'Убрать набор из моих стикеров?',
   description: 'Набор останется в каталоге, если автор продолжает его публиковать.',
   label: 'Убрать набор',
   destructive: true,
   run
  });
 }

 function changeMembership() {
  if (!publicPack || !refresh || pending.current) return;
  const change = async () => {
   await setPublicPackInstalled(publicPack.id, !publicPack.installed);
   await refresh();
  };
  if (publicPack.installed) confirmRemoval(change);
  else
   void execute(async () => {
    await change();
    toast.success('Набор добавлен.');
   }, toast.error);
 }

 function changePublication() {
  if (!refresh || !source?.packId || pending.current) return;
  const change = async () => {
   await changeLibraryPack(source);
   await refresh();
  };
  if (source.packPublic && !source.packInstalled) {
   void execute(async () => {
    await change();
    toast.success('Набор снят с публикации.');
   }, toast.error);
   return;
  }
  if (source.packInstalled) {
   confirmRemoval(change);
   return;
  }
  setError('');
  setConfirmation({
   title: 'Опубликовать набор?',
   description: 'Другие пользователи смогут найти этот набор в общем каталоге и добавить его.',
   label: 'Опубликовать',
   run: async () => {
    await change();
    toast.success('Набор опубликован.');
   }
  });
 }

 async function confirm() {
  if (confirmation && (await execute(confirmation.run))) setConfirmation(undefined);
 }

 function downloadZip() {
  void execute(() => downloadStickerPack(title, stickers), toast.error);
 }

 return {
  busy,
  error,
  renaming,
  sharing,
  confirmation,
  rename,
  saveName,
  share,
  shareWith,
  remove,
  changePublication,
  changeMembership,
  downloadZip,
  confirm,
  cancel
 };
}

export type StickerPackActions = ReturnType<typeof useStickerPackActions>;
