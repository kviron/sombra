import {ArrowUp} from 'lucide-react';
import {useRef} from 'react';
import {AssistantComposer} from '@/features/message-composer';
import {StickerAgentDialog} from '@/features/sticker-agent';
import type {ChatState} from '@/shared/types';
import {ComposerSendButton} from '@/shared/ui/elements-composer';

export function StickerAgentPanel({state, packId}: {state: ChatState; packId: string}) {
 const textarea = useRef<HTMLTextAreaElement>(null);
 const summary = state.stickerAgentTurns?.find(turn => turn.packId === packId);
 const revision = summary && `${summary.id}:${summary.status}:${summary.revision}`;
 return (
  <StickerAgentDialog
   packId={packId}
   revision={revision}
   composer={({draft, setDraft, disabled, send, onPaste, hasAttachment, leadingActions, attachments}) => (
    <AssistantComposer
     promptOnly
     state={state}
     channel={`sticker-agent:${packId}`}
     draft={draft}
     setDraft={setDraft}
     onSubmit={event => {
      event.preventDefault();
      send();
     }}
     onSearch={() => {}}
     onPaste={onPaste}
     leadingActions={leadingActions}
     attachments={attachments}
     disabled={disabled}
     sendDisabled={disabled || !draft.trim()}
     hasAttachment={hasAttachment}
     placeholder="Что изменить в персонаже или стиле?"
     textareaRef={textarea}
     sendButton={
      <ComposerSendButton aria-label="Отправить сообщение" disabled={disabled || !draft.trim()}>
       <ArrowUp />
      </ComposerSendButton>
     }
    />
   )}
  />
 );
}
