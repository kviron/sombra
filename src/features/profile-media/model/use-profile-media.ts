import {useEffect, useRef} from 'react';
import type {ProfileDecorationDoc, ProfileEffectTarget, User} from '@/shared/types';
import {isDecorationSelected, mediaOptions, type ProfileMediaOption} from './profile-media';
import {mediaFrame} from './profile-media-rules';
export function useProfileMedia({user, target}: {user: User; target: ProfileEffectTarget}) {
 const origin = useRef<HTMLElement | null>(null);
 useEffect(() => {
  origin.current = document.activeElement as HTMLElement | null;
 }, []);
 const frame = mediaFrame(user, target);
 const options = mediaOptions(target, user.avatarFramesV2);
 const current: ProfileMediaOption = {
  key: 'current',
  title: target === 'avatar' ? 'Текущая рамка' : 'Текущая анимация',
  doc: frame
 };
 const selected = (doc: ProfileDecorationDoc | null) => isDecorationSelected(doc, frame, target);

 return {
  origin,
  options: frame && !options.some(option => selected(option.doc)) ? [...options, current] : options,
  isSelected: selected
 };
}
