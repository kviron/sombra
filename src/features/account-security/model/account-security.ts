// Состояние настроек безопасности: профиль, картинки, пароль, почта и активные сеансы.
import {createStore} from 'zustand/vanilla';
import type {ProfileDecorationDoc, ProfileEffectAsset, ProfileEffectTarget, SessionDto, User} from '@/shared/types';
import type {PreparedProfileImage} from '@/shared/lib/image-crop';
import {sessionService} from '@/shared/api';
import {accountService} from '@/entities/account';
import {userService} from '@/entities/user';
import {coverProblem, identityUnchanged, nameProblem, passwordProblem} from './account-security-rules';

export type CropDraft = {file: File; kind: 'avatar' | 'cover'};

type EffectDraft = {decoration: ProfileDecorationDoc | null; id?: string; asset?: ProfileEffectAsset};
type ProfileDraft = {
 avatar?: PreparedProfileImage | null;
 cover?: PreparedProfileImage | null;
 frames: Partial<Record<ProfileEffectTarget, EffectDraft>>;
};

export type AccountSecurityState = {
 draft: ProfileDraft;
 sessions: SessionDto[];
 busy: boolean;
 error: string;
 notice: string;
 name: string;
 bio: string;
 email: string;
 crop: CropDraft | undefined;
 media: ProfileEffectTarget | undefined;
 effects: ProfileEffectTarget | undefined;
};

const initialState: AccountSecurityState = {
 draft: {frames: {}},
 sessions: [],
 busy: false,
 error: '',
 notice: '',
 name: '',
 bio: '',
 email: '',
 crop: undefined,
 media: undefined,
 effects: undefined
};

const message = (reason: unknown, fallback = 'Не удалось выполнить действие') =>
 reason instanceof Error ? reason.message : fallback;

/** Проверки «ответ ещё принадлежит этому аккаунту и сеансу». */
export type SessionGuards = {
 isAlive: () => boolean;
 isSameAccount: (id: string) => boolean;
 isCurrentSession: () => boolean;
};

/** Операция формы: её ответ ценен, только пока не начата следующая. */
export type OperationGuards = SessionGuards & {isCurrentOperation: () => boolean};

/**
 * Хранилище создаётся на открытые настройки: черновик имени, почты и диалоги
 * принадлежат экземпляру, а не всему приложению.
 */
export function createAccountSecurityModel(initial: {name: string; bio: string; email: string}) {
 const store = createStore<AccountSecurityState>(() => ({...initialState, ...initial}));

 async function loadSessions(isAlive: () => boolean) {
  try {
   const sessions = await userService.sessions<SessionDto[]>();
   if (isAlive()) store.setState({sessions});
  } catch (reason) {
   if (isAlive()) store.setState({error: message(reason)});
  }
 }

 async function run(begin: () => OperationGuards, task: (guards: OperationGuards) => Promise<void>): Promise<boolean> {
  if (store.getState().busy) return false;
  const guards = begin();
  store.setState({busy: true, error: '', notice: ''});
  try {
   await task(guards);
   return true;
  } catch (reason) {
   if (guards.isCurrentOperation()) store.setState({error: message(reason)});
   return false;
  } finally {
   if (guards.isCurrentOperation()) store.setState({busy: false});
  }
 }

 const actions = {
  setName(name: string) {
   store.setState({name});
  },
  setBio(bio: string) {
   store.setState({bio});
  },
  setEmail(email: string) {
   store.setState({email});
  },
  /** Отмена в редакторе возвращает подписи профиля, но не трогает диалоги. */
  resetFields(profile?: {name: string; bio: string}) {
   store.setState({
    name: profile?.name ?? '',
    bio: profile?.bio ?? '',
    draft: initialState.draft,
    error: '',
    notice: ''
   });
  },
  /** Другая учётная запись — чистые поля формы и закрытые диалоги. */
  resetAccount(profile?: {name: string; bio: string; email: string}) {
   const {sessions} = store.getState();
   store.setState({...initialState, sessions, ...(profile ?? {})});
  },
  sectionChanged() {
   store.setState({crop: undefined, media: undefined, effects: undefined, error: '', notice: ''});
  },
  setCrop(crop: CropDraft | undefined) {
   store.setState({crop});
  },
  cancelCrop() {
   store.setState({crop: undefined, busy: false});
  },
  openMedia(media: ProfileEffectTarget) {
   store.setState({media});
  },
  closeMedia() {
   store.setState({media: undefined});
  },
  openCatalog(effects: ProfileEffectTarget) {
   store.setState({effects});
  },
  closeCatalog() {
   store.setState({effects: undefined});
  },
  stageImage(kind: ProfileEffectTarget, image: PreparedProfileImage | null | undefined) {
   store.setState(({draft}) => ({draft: {...draft, [kind]: image}, crop: undefined, notice: '', error: ''}));
  },
  stageEffect(target: ProfileEffectTarget, choice: EffectDraft | undefined) {
   store.setState(({draft}) => ({
    draft: {...draft, frames: {...draft.frames, [target]: choice}},
    notice: '',
    error: ''
   }));
  },
  loadSessions,

  async saveProfile({
   me,
   birthday,
   refresh,
   begin,
   onSaved
  }: {
   me?: User;
   birthday?: string | null;
   refresh: () => Promise<unknown>;
   begin: () => OperationGuards;
   onSaved: (user: User, field: ProfileEffectTarget | `decoration:${ProfileEffectTarget}`) => void;
  }) {
   if (!me) return false;
   const {name, bio, draft} = store.getState();
   const changeIdentity = !identityUnchanged(name, bio, me);
   const problem =
    (changeIdentity && nameProblem(name)) || (draft.cover !== undefined && coverProblem(!!me.coverSupported));
   if (problem) {
    store.setState({error: problem});
    return false;
   }
   return run(begin, async guards => {
    // Сервер принимает профиль, дату, обложку и оформление отдельными запросами.
    // После ошибки повторяем только те изменения, которые ещё не были приняты.
    const saved: string[] = [];
    try {
     if (changeIdentity || draft.avatar !== undefined) {
      const avatar = draft.avatar === undefined ? undefined : (draft.avatar?.dataUrl ?? '');
      await userService.updateProfile({profile: {name: name.trim(), bio, avatar}});
      if (!guards.isCurrentOperation()) return;
      if (changeIdentity) saved.push('имя и описание');
      if (avatar !== undefined) {
       onSaved({...me, avatar}, 'avatar');
       actions.stageImage('avatar', undefined);
       saved.push('аватар');
      }
     }
     if (birthday !== undefined) {
      await userService.setBirthday(birthday);
      if (!guards.isCurrentOperation()) return;
      saved.push('дата рождения');
     }
     if (draft.cover !== undefined) {
      const cover = draft.cover;
      const {user} = await userService.setCover<{user: User}>({
       cover: cover ? {dataUrl: cover.dataUrl, crop: cover.crop} : null
      });
      if (!guards.isCurrentOperation() || !guards.isSameAccount(user.id)) return;
      onSaved(user, 'cover');
      actions.stageImage('cover', undefined);
      saved.push('обложка');
     }
     for (const target of ['avatar', 'cover'] as const) {
      const choice = draft.frames[target];
      if (!choice) continue;
      const {user} = await (choice.id
       ? accountService.applyProfileEffect(choice.id)
       : userService.setDecoration<{user: User}>({target, decoration: choice.decoration}));
      if (!guards.isCurrentOperation() || !guards.isSameAccount(user.id)) return;
      onSaved(user, `decoration:${target}`);
      actions.stageEffect(target, undefined);
      saved.push(target === 'avatar' ? 'рамка аватара' : 'эффект обложки');
     }
    } catch (reason) {
     if (!saved.length || !guards.isCurrentOperation()) throw reason;
     await refresh().catch(() => {});
     throw new Error(`Уже сохранено: ${saved.join(', ')}. ${message(reason)}`, {cause: reason});
    }
    await refresh();
    if (guards.isCurrentOperation()) store.setState({notice: 'Профиль сохранён', name: name.trim()});
   });
  },
  async changePassword({
   current,
   password,
   confirm,
   begin
  }: {
   current: unknown;
   password: unknown;
   confirm: unknown;
   begin: () => OperationGuards;
  }) {
   const problem = passwordProblem(password, confirm);
   if (problem) {
    store.setState({error: problem});
    return;
   }
   await run(begin, async () => {
    await accountService.changePassword({current_password: current, password});
    sessionService.clear();
   });
  },

  /** Почта меняется вместе с текущим паролем; форма сбрасывается только после успеха. */
  async changeEmail({
   currentPassword,
   refresh,
   begin
  }: {
   currentPassword: unknown;
   refresh: () => Promise<unknown>;
   begin: () => OperationGuards;
  }): Promise<boolean> {
   const {email} = store.getState();
   return run(begin, async () => {
    await accountService.changeEmail({email, current_password: currentPassword});
    await refresh();
    store.setState({notice: 'Почта изменена. Используйте её при следующем входе.'});
   });
  },

  async revokeSession({id, current, begin}: {id: string; current: boolean; begin: () => OperationGuards}) {
   await run(begin, async guards => {
    await userService.revokeSession(id);
    if (current) sessionService.clear();
    else await loadSessions(guards.isAlive);
   });
  },

  async revokeOthers(begin: () => OperationGuards) {
   await run(begin, async guards => {
    try {
     for (const session of store.getState().sessions) {
      if (!guards.isCurrentOperation()) return;
      if (!session.current) await userService.revokeSession(session.id);
     }
    } finally {
     if (guards.isCurrentOperation()) await loadSessions(guards.isCurrentOperation);
    }
   });
  },

  async logoutAll({begin}: {begin: () => OperationGuards}) {
   await run(begin, async () => {
    await userService.logoutAll();
    sessionService.clear();
   });
  }
 };

 return {store, actions};
}

export type AccountSecurityModel = ReturnType<typeof createAccountSecurityModel>;
