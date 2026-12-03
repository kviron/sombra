import {useEffect, useState} from 'react';
import {groupService} from './services/group-service';

export function useGroupBackground(account: string | undefined, group: string | undefined, hash: string | undefined) {
 const key = account && group && hash ? JSON.stringify([account, group, hash]) : undefined;
 const [result, setResult] = useState<{key: string; image?: string; error?: string}>();

 useEffect(() => {
  if (!key || !group || !hash) return;
  let active = true;
  void groupService.background(group, hash).then(
   ({image}) => {
    if (active) setResult({key, image});
   },
   () => {
    if (active) setResult({key, error: 'Не удалось загрузить фон группы.'});
   }
  );
  return () => {
   active = false;
  };
 }, [key, group, hash]);

 return key && result?.key === key ? result : undefined;
}
