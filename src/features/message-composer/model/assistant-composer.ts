// Данные UI-рантайма помощника: сообщений в нём нет — Sombra владеет черновиком и отправкой.
import type {ThreadMessage} from '@assistant-ui/react';

/** Root перехватывает отправку, поэтому рантайм только держит текст поля. */
export const threadMessages: ThreadMessage[] = [];
