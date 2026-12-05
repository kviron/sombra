// Выбранная группа, канал и переписка: одно хранилище на страницу.
// Список переписок тоже здесь: его поиск и статус сохранения предпочтений — часть навигации.
import {createStore} from 'zustand/vanilla';

type ChatLocation = {
 workshop: boolean;
 home: boolean;
 groupId: string;
 channelId: string;
};

export type ChatNavigationState = ChatLocation & {
 previous: ChatLocation[];
 next: ChatLocation[];
 dialogSearch: string;
 preferencesBusy: Record<string, boolean>;
};

const initialState: ChatNavigationState = {
 workshop: false,
 home: true,
 groupId: '',
 channelId: '',
 previous: [],
 next: [],
 dialogSearch: '',
 preferencesBusy: {}
};

export const chatNavigationStore = createStore<ChatNavigationState>(() => initialState);

const locationOf = ({workshop, home, groupId, channelId}: ChatLocation): ChatLocation => ({
 workshop,
 home,
 groupId,
 channelId
});

export const stickerWorkshopRoute = '#stickers';

function syncWorkshopHash(previous: boolean) {
 const {workshop} = chatNavigationStore.getState();
 if (typeof window === 'undefined' || previous === workshop) return;
 if (workshop && window.location.hash !== stickerWorkshopRoute) window.location.hash = stickerWorkshopRoute;
 if (!workshop && window.location.hash === stickerWorkshopRoute) window.location.hash = '#chat';
}

function navigate(update: Partial<ChatLocation>) {
 const previousWorkshop = chatNavigationStore.getState().workshop;
 chatNavigationStore.setState(current => {
  const location = locationOf(current);
  const target = {...location, workshop: false, ...update};
  if (
   target.workshop === location.workshop &&
   target.home === location.home &&
   target.groupId === location.groupId &&
   target.channelId === location.channelId
  )
   return current;
  return {...target, previous: [...current.previous, location], next: []};
 });
 syncWorkshopHash(previousWorkshop);
}

export const chatNavigationActions = {
 reset() {
  chatNavigationStore.setState(initialState, true);
 },
 openWorkshop() {
  navigate({workshop: true});
 },
 closeWorkshop() {
  if (chatNavigationStore.getState().workshop) navigate({workshop: false});
 },
 /** Домашний режим — личные переписки и друзья. */
 openHome() {
  navigate({home: true, channelId: ''});
 },
 selectGroup(groupId: string) {
  navigate({home: false, groupId, channelId: ''});
 },
 /** Канал группы остаётся в выбранной группе. */
 selectChannel(channelId: string) {
  navigate({channelId});
 },
 openDialog(dialog: string) {
  navigate({home: true, channelId: dialog});
 },
 /** Переход в группу целиком или сразу в её канал (пересылка, профиль). */
 openGroup(groupId: string, channelId = '') {
  navigate({home: false, groupId, channelId});
 },
 /** Маршрут уведомления: домашний режим или группа с каналом, группой по умолчанию остаётся текущая. */
 openRoute({home, group, channel}: {home: boolean; group?: string; channel: string}) {
  navigate({home, ...(group !== undefined ? {groupId: group} : {}), channelId: channel});
 },
 back() {
  const previousWorkshop = chatNavigationStore.getState().workshop;
  chatNavigationStore.setState(current => {
   const target = current.previous.at(-1);
   if (!target) return current;
   return {...target, previous: current.previous.slice(0, -1), next: [locationOf(current), ...current.next]};
  });
  syncWorkshopHash(previousWorkshop);
 },
 forward() {
  const previousWorkshop = chatNavigationStore.getState().workshop;
  chatNavigationStore.setState(current => {
   const [target, ...next] = current.next;
   if (!target) return current;
   return {...target, previous: [...current.previous, locationOf(current)], next};
  });
  syncWorkshopHash(previousWorkshop);
 },
 setDialogSearch(dialogSearch: string) {
  chatNavigationStore.setState({dialogSearch});
 },
 clearChannel(channelId: string) {
  const remains = (entry: ChatLocation) => entry.channelId !== channelId;
  chatNavigationStore.setState(current => ({
   channelId: remains(current) ? current.channelId : '',
   previous: current.previous.filter(remains),
   next: current.next.filter(remains)
  }));
 },
 /** Группа покинута или удалена: если она была открыта, возвращаемся к перепискам. */
 leaveGroupScope(groupId: string) {
  const remains = (entry: ChatLocation) => entry.home || entry.groupId !== groupId;
  chatNavigationStore.setState(current => ({
   ...(remains(current) ? {} : {home: true, groupId: '', channelId: ''}),
   previous: current.previous.filter(remains),
   next: current.next.filter(remains)
  }));
 },
 setPreferencesBusy(id: string, busy: boolean) {
  chatNavigationStore.setState(current => ({preferencesBusy: {...current.preferencesBusy, [id]: busy}}));
 }
};
