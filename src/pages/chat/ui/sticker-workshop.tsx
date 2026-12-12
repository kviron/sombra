import {useState, type ReactNode} from 'react';
import {encodeSticker, StickerLibrary, type PackStickerDraft, type StickerDraftEdit} from '@/entities/sticker';
import type {ChatState} from '@/shared/types';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import {StickerAgentPanel} from './sticker-agent-panel';
import {stickerAgentService} from '@/features/sticker-agent';

export function StickerWorkshop({
 state,
 destination,
 refresh,
 navigation,
 footer
}: {
 state: ChatState | null;
 destination: ChatPanelsModel['stickerAgentDestination'];
 refresh: () => Promise<unknown>;
 navigation: ReactNode;
 footer: ReactNode;
}) {
 const [draftRevision, setDraftRevision] = useState(0);
 async function resolveDraft(
  action: 'confirm' | 'discard',
  packId: string,
  draft: PackStickerDraft,
  edit?: StickerDraftEdit
 ) {
  if (action === 'confirm') {
   const changes = edit && {
    name: edit.name,
    keywords: edit.keywords,
    image: edit.file && (await encodeSticker(edit.file))
   };
   if (edit?.keepDraft && changes)
    await stickerAgentService.edit(packId, draft.chatId, draft.turnId, draft.index, changes);
   else await stickerAgentService.confirm(packId, draft.chatId, draft.turnId, draft.index, changes);
  } else {
   await stickerAgentService.discard(packId, draft.chatId, draft.turnId, draft.index);
  }
  setDraftRevision(value => value + 1);
  await refresh();
 }
 const sharingRecipients = state?.features?.stickerPackSharing
  ? state.users
     .filter(
      user =>
       !user.bot &&
       state.friends.some(
        friend =>
         friend.accepted &&
         ((friend.from === state.me.id && friend.to === user.id) ||
          (friend.to === state.me.id && friend.from === user.id))
       )
     )
     .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  : undefined;
 return (
  <StickerLibrary
   key={destination?.sequence ?? 0}
   stickers={state?.stickers ?? []}
   user={state?.me.id ?? ''}
   catalog={state?.stickerCatalogSupported}
   coverSupported={state?.features?.stickerPackCover}
   editingSupported={state?.features?.stickerPackEditing}
   transferSupported={state?.features?.stickerPackTransfer}
   sharingRecipients={sharingRecipients}
   initialAiPackId={destination?.packId}
   draftPacks={state?.stickerPackDrafts}
   generatingPackIds={state?.stickerAgentTurns?.filter(turn => turn.status === 'running').map(turn => turn.packId)}
   onSaveDraft={(pack, draft, edit) => resolveDraft('confirm', pack, draft, edit)}
   onDiscardDraft={
    state?.features?.stickerAgentDiscardDraft ? (pack, draft) => resolveDraft('discard', pack, draft) : undefined
   }
   renderPackAgent={
    state?.features?.stickerAgent
     ? (packId, onPackStarted, packName) =>
        packId || state.features?.stickerAgentDraftPacks ? (
         <StickerAgentPanel
          packName={packName}
          key={packId ?? 'new'}
          state={state}
          packId={packId}
          draftRevision={draftRevision}
          onPackStarted={onPackStarted}
         />
        ) : null
     : undefined
   }
   loading={!state}
   settingsLayout
   workshop
   workshopSidebar={{navigation, footer}}
   refresh={refresh}
  />
 );
}
