import {StickerAgentDialog} from '@/features/sticker-agent';
import type {ChatState} from '@/shared/types';

export function StickerAgentPanel({
 state,
 packId,
 initialChatId
}: {
 state: ChatState;
 packId: string;
 initialChatId?: string;
}) {
 const revisions = state.stickerAgentTurns
  ?.filter(turn => turn.packId === packId)
  .map(({id, status, revision}) => `${id}:${status}:${revision}`)
  .join(',');
 return (
  <StickerAgentDialog
   packId={packId}
   revision={`${state.stickerAgentChatsRevision ?? ''}|${revisions ?? ''}`}
   initialChatId={initialChatId}
   chatsEnabled={state.features?.stickerAgentChats === true}
   directEnabled={state.features?.stickerDirect === true}
  />
 );
}
