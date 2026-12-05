import {create} from 'zustand';
import {toast} from 'sonner';
import {desktopAccountService} from '@/entities/user';
import {applyDesktopAccountSession, isTauri} from '@/shared/api';
import type {DesktopAccount} from '@/shared/types/desktop-accounts';

type Screen = 'loading' | 'picker' | 'login' | 'chat' | 'error';
type State = {
 screen: Screen;
 accounts: DesktopAccount[];
 activeId?: string;
 loginAccount?: DesktopAccount;
 busy: boolean;
 formBusy: boolean;
 error: string;
};

export const useDesktopAccounts = create<State>(() => ({
 screen: 'loading',
 accounts: [],
 busy: false,
 formBusy: false,
 error: ''
}));

let scope = 0;
let beforeSwitch: (() => Promise<void> | void) | undefined;

export function bindDesktopVoiceLeave(leave: () => Promise<void> | void) {
 beforeSwitch = leave;
 return () => {
  if (beforeSwitch === leave) beforeSwitch = undefined;
 };
}

export async function leaveDesktopVoice() {
 await beforeSwitch?.();
}

function describe(error: unknown) {
 return String(error instanceof Error ? error.message : error).replace(/^REMOTE_UNAVAILABLE:/, '');
}

export const desktopAccountActions = {
 async load(mode: 'startup' | 'cleared' | 'authenticated') {
  if (!isTauri()) return;
  const order = ++scope;
  useDesktopAccounts.setState({screen: 'loading', activeId: undefined, formBusy: false, error: ''});
  try {
   const {accounts, activeId} = await desktopAccountService.list();
   if (scope !== order) return;
   if (mode === 'startup' && !accounts.length) window.location.hash = '#login';
   useDesktopAccounts.setState({
    accounts,
    activeId: mode === 'authenticated' ? (activeId ?? undefined) : undefined,
    screen: mode === 'authenticated' && activeId ? 'chat' : accounts.length ? 'picker' : 'login',
    busy: false,
    formBusy: false,
    loginAccount: undefined,
    error: ''
   });
  } catch (error) {
   if (scope === order) useDesktopAccounts.setState({screen: 'error', busy: false, error: describe(error)});
  }
 },
 openPicker() {
  const {busy, formBusy} = useDesktopAccounts.getState();
  if (busy || formBusy) return;
  useDesktopAccounts.setState({screen: 'picker', error: ''});
 },
 add(account?: DesktopAccount) {
  const {busy, formBusy} = useDesktopAccounts.getState();
  if (busy || formBusy) return;
  window.location.hash = '#login';
  useDesktopAccounts.setState({screen: 'login', loginAccount: account, error: ''});
 },
 cancel() {
  const {activeId, accounts, formBusy} = useDesktopAccounts.getState();
  if (formBusy) return;
  if (activeId) window.location.hash = '#chat';
  useDesktopAccounts.setState({
   screen: activeId ? 'chat' : accounts.length ? 'picker' : 'login',
   loginAccount: undefined,
   error: ''
  });
 },
 setFormBusy(formBusy: boolean) {
  useDesktopAccounts.setState({formBusy});
 },
 async select(account: DesktopAccount) {
  const {busy, activeId} = useDesktopAccounts.getState();
  if (busy) return;
  if (account.id === activeId) {
   desktopAccountActions.cancel();
   return;
  }
  if (account.expired) {
   desktopAccountActions.add(account);
   return;
  }
  useDesktopAccounts.setState({busy: true, error: ''});
  const order = ++scope;
  try {
   if (activeId) await leaveDesktopVoice();
   const snapshot = await desktopAccountService.select(account.id);
   if (scope !== order) return;
   if (snapshot.activeId !== account.id) throw new Error('Сервер не подтвердил вход в выбранный аккаунт.');
   applyDesktopAccountSession();
   window.location.hash = '#chat';
   useDesktopAccounts.setState({
    screen: 'chat',
    activeId: account.id,
    accounts: snapshot.accounts,
    loginAccount: undefined
   });
  } catch (error) {
   if (scope !== order) return;
   const message = describe(error);
   if (message.includes('AUTH_REQUIRED')) {
    const expired = {...account, expired: true};
    useDesktopAccounts.setState(current => ({
     accounts: current.accounts.map(item => (item.id === account.id ? expired : item))
    }));
    window.location.hash = '#login';
    useDesktopAccounts.setState({screen: 'login', loginAccount: expired});
   } else {
    useDesktopAccounts.setState({error: message});
    if (activeId)
     toast.error(message, {action: {label: 'Повторить', onClick: () => void desktopAccountActions.select(account)}});
   }
  } finally {
   if (scope === order) useDesktopAccounts.setState({busy: false});
  }
 }
};
