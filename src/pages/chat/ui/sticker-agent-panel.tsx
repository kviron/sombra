import {StickerAgentDialog} from '@/features/sticker-agent';
import type {ChatState} from '@/shared/types';

export function StickerAgentPanel({
 state,
 packName,
 packId,
 draftRevision,
 onPackStarted
}: {
 state: ChatState;
 packName?: string;
 packId?: string;
 draftRevision: number;
 onPackStarted: (id: string) => void;
}) {
 const revisions = state.stickerAgentTurns
  ?.filter(turn => turn.packId === packId)
  .map(({id, status, revision}) => `${id}:${status}:${revision}`)
  .join(',');
 return (
  <StickerAgentDialog
   packName={packName}
   packId={packId}
   revision={`${state.stickerAgentChatsRevision ?? ''}|${revisions ?? ''}|${draftRevision}`}
   owner={state.me.id}
   onPackStarted={onPackStarted}
   chatsEnabled={state.features?.stickerAgentChats === true}
   stickerMetadataEnabled={state.features?.stickerAgentStickerReferences === true}
   directEnabled={state.features?.stickerDirect === true}
  />
 );
}
