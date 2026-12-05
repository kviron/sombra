import type {ReactNode} from 'react';
import {StickerLibrary} from '@/entities/sticker';
import type {ChatState} from '@/shared/types';
import type {ChatPanelsModel} from '../model/use-chat-panels';
import {StickerAgentPanel} from './sticker-agent-panel';
import {StickerAiPanel} from './sticker-ai-panel';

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
   renderPackAgent={
    state?.features?.stickerAgent
     ? packId => (
        <StickerAgentPanel
         key={packId}
         state={state}
         packId={packId}
         initialChatId={packId === destination?.packId ? destination?.chatId : undefined}
        />
       )
     : undefined
   }
   renderAiDrafts={
    state?.features?.stickerDrafts
     ? (target, onSaved) => <StickerAiPanel state={state} target={target} onSaved={onSaved} />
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
