import {chatPanelsActions} from './model/chat-panels';

// Public API of the `pages/chat` slice.
export * from './ui/bots';
export * from './ui/friends';
export * from './ui/live-chat';
export * from './ui/member-list';
export * from './ui/message-item';
export * from './ui/user-profile';
export {useChatRouteHistory} from './model/use-chat-route-history';
export {GameOverlay} from './ui/game-overlay/game-overlay';

export const openStickerWorkshop = chatPanelsActions.openStickerWorkshop;
