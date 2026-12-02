import type {ChatState, User} from '@/shared/types';
import type {GameActivity, GameOverlayStatus, OverlayChannel} from '@/shared/types/game-overlay';

const overlayParticipantsKey = 'sombra-overlay-participants-only-when-open';

export function readOverlayParticipantsOnlyWhenOpen(storage?: Pick<Storage, 'getItem'>) {
 try {
  return (storage ?? localStorage).getItem(overlayParticipantsKey) === 'true';
 } catch {
  return false;
 }
}

export function writeOverlayParticipantsOnlyWhenOpen(value: boolean, storage?: Pick<Storage, 'setItem'>) {
 try {
  (storage ?? localStorage).setItem(overlayParticipantsKey, String(value));
 } catch {
  // Keep the setting usable during this session if storage is unavailable.
 }
}

export function showOverlayParticipants(mode: GameOverlayStatus['mode'] | undefined, onlyWhenOpen: boolean) {
 return mode === 'interactive' || (mode === 'passive' && !onlyWhenOpen);
}

export function sombraUser(state: ChatState) {
 return state.bots.find(bot => bot.builtInSombra && bot.enabled !== false)?.id;
}

export function visibleOverlayChannel(state: ChatState, id: string): OverlayChannel | undefined {
 const dialog = state.dialogs.find(dialog => dialog.id === id && dialog.members.includes(state.me.id));
 if (dialog) {
  const peer = dialog.members.length === 2 ? dialog.members.find(member => member !== state.me.id) : undefined;
  const name = state.users.find(user => user.id === peer)?.name || dialog.name;
  return {id, name, kind: peer && peer === sombraUser(state) ? 'assistant' : 'dialog', peer};
 }
 for (const group of state.groups) {
  if (!group.members.includes(state.me.id)) continue;
  const channel = group.channels.find(channel => channel.id === id);
  if (channel) return {id, name: channel.name, kind: 'channel', group: group.id};
 }
}

function overlayChannels(state: ChatState, voiceRoom?: string, selected?: string): OverlayChannel[] {
 const channels: OverlayChannel[] = [];
 if (voiceRoom && state.groups.some(group => group.channels.some(ch => ch.id === voiceRoom && ch.kind === 'voice'))) {
  const room = visibleOverlayChannel(state, voiceRoom);
  if (room) channels.push({...room, kind: 'room'});
 }
 const bot = sombraUser(state);
 const assistant =
  bot &&
  state.dialogs.find(
   dialog => dialog.members.length === 2 && dialog.members.includes(bot) && dialog.members.includes(state.me.id)
  );
 if (assistant) {
  const direct = visibleOverlayChannel(state, assistant.id);
  if (direct) channels.push(direct);
 }
 const opened = selected && visibleOverlayChannel(state, selected);
 if (opened && !channels.some(channel => channel.id === opened.id)) channels.push(opened);
 return channels;
}

function overlayUser(user: User): User {
 const {id, name, avatar, created_at, online, last_seen, bot, username, commands} = user;
 return {id, name, avatar, created_at, online, last_seen, bot, username, commands, bio: ''};
}

export function projectOverlay(state: ChatState, voiceRoom?: string, selected?: string) {
 const channels = overlayChannels(state, voiceRoom, selected);
 const ids = new Set(channels.map(channel => channel.id));
 const dialogs = state.dialogs.filter(dialog => ids.has(dialog.id));
 const messages = state.messages.filter(message => ids.has(message.channel));
 const voicePresence = Object.fromEntries(Object.entries(state.voicePresence || {}).filter(([id]) => ids.has(id)));
 const users = new Set([
  ...messages.map(message => message.user),
  ...dialogs.flatMap(dialog => dialog.members),
  ...Object.values(voicePresence).flatMap(room => room.map(member => member.user))
 ]);
 const groups = state.groups
  .filter(group => channels.some(channel => channel.group === group.id))
  .map(group => {
   group.members.forEach(member => users.add(member));
   return {
    id: group.id,
    name: group.name,
    owner: group.owner,
    invite: '',
    members: group.members,
    channels: group.channels.filter(channel => ids.has(channel.id))
   };
  });
 return {
  channels,
  state: {
   email: '',
   me: overlayUser(state.me),
   users: state.users.filter(user => users.has(user.id)).map(overlayUser),
   groups,
   dialogs,
   messages,
   voicePresence,
   friends: [],
   stickers: state.stickers.filter(sticker => !sticker.group || groups.some(group => group.id === sticker.group)),
   bots: state.bots
    .filter(bot => users.has(bot.id))
    .map(bot => {
     const {id, name, owner, username, commands, enabled, builtInSombra, group, groups} = bot;
     return {id, name, owner, username, commands, enabled, builtInSombra, group, groups};
    }),
   features: {stickerThumbnails: state.features?.stickerThumbnails},
   gifProvider: state.gifProvider,
   chatPreferences: state.chatPreferences,
   stickerCatalogSupported: state.stickerCatalogSupported,
   readReceiptsSupported: state.readReceiptsSupported
  } satisfies ChatState
 };
}

export function overlayDestination(
 state: ChatState,
 voiceRoom: string | undefined,
 selected: string | undefined,
 channel: string,
 game?: GameActivity | null
) {
 const allowed = overlayChannels(state, voiceRoom, selected).find(item => item.id === channel);
 if (!allowed) return null;
 return allowed.kind === 'assistant' && game ? {channel, gameContext: game} : {channel};
}
