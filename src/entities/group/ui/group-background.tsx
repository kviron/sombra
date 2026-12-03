import type {Group} from '@/shared/types';
import {useGroupBackground} from '../model/use-group-background';

export function GroupBackground({group, account}: {group: Group; account: string}) {
 const background = useGroupBackground(
  account,
  group.members.includes(account) ? group.id : undefined,
  group.backgroundHash
 );
 if (!background?.image) return null;
 return (
  <div data-group-wallpaper aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
   <img
    data-group-background={group.id}
    src={background.image}
    alt=""
    draggable={false}
    className="size-full object-cover"
   />
   <div className="bg-background/75 absolute inset-0" />
  </div>
 );
}
