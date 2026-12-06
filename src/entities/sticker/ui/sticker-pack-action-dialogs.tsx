import type {UserChoice} from '@/shared/ui/user-choice-row';
import type {StickerPackActions} from '../model/use-sticker-pack-actions';
import {PackNameEditor, StickerConfirmationDialog, StickerPackShareDialog} from './sticker-pack-dialogs';

export function StickerPackActionDialogs({
 title,
 actions,
 recipients,
 restoreFocus
}: {
 title: string;
 actions: StickerPackActions;
 recipients?: readonly UserChoice[];
 restoreFocus: () => void;
}) {
 return (
  <>
   {actions.renaming && (
    <PackNameEditor
     title={title}
     busy={actions.busy}
     error={actions.error}
     onSave={actions.saveName}
     onClose={actions.cancel}
     restoreFocus={restoreFocus}
    />
   )}
   {actions.sharing && recipients && (
    <StickerPackShareDialog
     title={title}
     mode={actions.sharing}
     recipients={recipients}
     busy={actions.busy}
     error={actions.error}
     onShare={actions.shareWith}
     onClose={actions.cancel}
     restoreFocus={restoreFocus}
    />
   )}
   {actions.confirmation && (
    <StickerConfirmationDialog
     title={actions.confirmation.title}
     description={actions.confirmation.description}
     label={actions.confirmation.label}
     destructive={actions.confirmation.destructive}
     busy={actions.busy}
     error={actions.error}
     onConfirm={() => void actions.confirm()}
     onClose={actions.cancel}
     restoreFocus={restoreFocus}
    />
   )}
  </>
 );
}
