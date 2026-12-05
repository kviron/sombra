import {useState, type ReactNode} from 'react';
import {StickerLibrary, type PackStickerDraft} from '@/entities/sticker';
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
 async function saveDraft(packId: string, draft: PackStickerDraft) {
  await stickerAgentService.confirm(packId, draft.chatId, draft.turnId, draft.index);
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
     .map(user => ({id: user.id, name: user.name}))
     .sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  : undefined;
 return (
  <StickerLibrary
   key={destination?.sequence ?? 0}
   stickers={state?.stickers ?? []}
   user={state?.me.id ?? ''}
   catalog={state?.stickerCatalogSupported}
   editingSupported={state?.features?.stickerPackEditing}
   transferSupported={state?.features?.stickerPackTransfer}
   sharingRecipients={sharingRecipients}
   initialAiPackId={destination?.packId}
   draftPacks={state?.stickerPackDrafts}
   onSaveDraft={saveDraft}
   renderPackAgent={
    state?.features?.stickerAgent
     ? (packId, onPackStarted) =>
        packId || state.features?.stickerAgentDraftPacks ? (
         <StickerAgentPanel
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
