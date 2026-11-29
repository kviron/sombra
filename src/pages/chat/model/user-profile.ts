// Состояние применения украшения в открытом профиле человека.
import {createStore} from 'zustand/vanilla';
import type {ProfileEffectTarget} from '@/shared/types';
import {effectErrorMessage, effectFeedbackText} from './user-profile-rules';

export type EffectFeedback = {text: string; error?: boolean};

export type UserProfileState = {
 applying: boolean;
 feedback: EffectFeedback | undefined;
};

const initialState: UserProfileState = {
 applying: false,
 feedback: undefined
};

export type EffectApplyArgs = {
 id: string;
 target: ProfileEffectTarget;
 apply: ((id: string, target: ProfileEffectTarget) => Promise<void>) | undefined;
 isAlive: () => boolean;
};

export function createUserProfileModel() {
 const store = createStore<UserProfileState>(() => initialState);
 let applying = false;

 const actions = {
  /** Применение украшения: повторные нажатия блокируются, ответ не должен пережить закрытие окна. */
  async applyEffect({id, target, apply, isAlive}: EffectApplyArgs) {
   if (!apply || applying) return;
   applying = true;
   store.setState({applying: true, feedback: undefined});
   try {
    await apply(id, target);
    if (isAlive()) store.setState({feedback: {text: effectFeedbackText(target)}});
   } catch (reason) {
    if (isAlive()) store.setState({feedback: {text: effectErrorMessage(reason), error: true}});
   } finally {
    applying = false;
    if (isAlive()) store.setState({applying: false});
   }
  }
 };

 return {store, actions};
}

export type UserProfileStore = ReturnType<typeof createUserProfileModel>;
