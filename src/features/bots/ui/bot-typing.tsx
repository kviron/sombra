import type {ChatState} from '@/shared/types';
import {UserAvatar} from '@/shared/ui/user-avatar';
import {Message, MessageAvatar, MessageContent, MessageHeader} from '@/shared/ui/message';
import {Bubble, BubbleContent} from '@/shared/ui/sombra-bubble';
import {ImageGeneration, JobProgress} from '@/shared/ui/elements-progress';
import {useBotImageActivity, useBotTyping} from '../model/use-bot-typing';
import './bot-typing.css';

/** Текущий этап и время над полем ввода. */
export function BotTyping({state, channel}: {state: ChatState; channel: string}) {
 const typing = useBotTyping({state, channel});
 if (!typing) return null;
 return (
  <div
   className="bot-typing flex max-w-full min-w-0 flex-none items-start px-0.5"
   role="status"
   aria-live="polite"
   aria-atomic="false"
  >
   <JobProgress title={typing.name} stage={typing.stage} startedAt={typing.startedAt} />
  </div>
 );
}

/**
 * The "not yet arrived" message at the end of the transcript while the bot in this
 * channel reports `activity: "image"`. It is the vendored Elements ImageGeneration card
 * inside the normal message composition, so it lines up with the pictures that replace
 * it. It lives only as long as the live `botTyping` entry:
 *  * a real image message from the same bot in the same channel hides it immediately
 *    (no waiting for the next poll, no duplicate card next to the delivered picture),
 *  * an expired window, a dropped entry or a different conversation removes it,
 *  * it never invents a prompt, a resolution or a percentage — the only text is the
 *    worker's `status` (or «Генерирую изображение…»),
 *  * if the reader was at the bottom the transcript follows it; a person reading further
 *    up is not pulled down.
 */
export function BotImageActivity({state, channel}: {state: ChatState; channel: string}) {
 const image = useBotImageActivity({state, channel});
 if (!image) return null;
 return (
  <div className="bot-image-activity flex max-w-full min-w-0 flex-col" data-bot-image-activity={image.bot}>
   <Message
    className="chat-message bot-image-message static w-auto shrink-0 text-inherit"
    align="start"
    aria-label={`${image.name}: ${image.label}`}
   >
    <MessageAvatar className="message-avatar text-primary min-w-0 translate-none! place-items-center bg-transparent text-[12px]">
     {image.user ? <UserAvatar user={image.user} size="md" presence={false} decorative /> : image.name[0]}
    </MessageAvatar>
    <MessageContent className="message-content block w-auto wrap-normal">
     <MessageHeader className="message-meta">
      <strong>{image.name}</strong>
      <small className="bot-badge text-primary rounded-[4px] px-[5px] py-px text-[9px]">БОТ</small>
     </MessageHeader>
     <Bubble data-image-message="true">
      <BubbleContent>
       <ImageGeneration prompt={image.label} generating />
      </BubbleContent>
     </Bubble>
    </MessageContent>
   </Message>
  </div>
 );
}
