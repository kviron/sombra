import {useEffect, useState, type ReactNode} from 'react';
import {deleteBackgroundImage, loadBackgroundImage} from '../lib/background-image';
import {LegacyBackgroundContext} from '../lib/legacy-background-context';

export function LegacyBackgroundProvider({enabled, children}: {enabled: boolean; children: ReactNode}) {
 const [backgroundImage, setBackgroundImage] = useState<string>();
 const [backgroundBusy, setBackgroundBusy] = useState(false);

 useEffect(() => {
  if (!enabled) {
   setBackgroundImage(undefined);
   setBackgroundBusy(false);
   return;
  }
  let active = true;
  setBackgroundBusy(true);
  void loadBackgroundImage()
   .then(image => {
    if (active && image) setBackgroundImage(URL.createObjectURL(image));
   })
   .catch(() => {})
   .finally(() => {
    if (active) setBackgroundBusy(false);
   });
  return () => {
   active = false;
  };
 }, [enabled]);

 useEffect(
  () => () => {
   if (backgroundImage) URL.revokeObjectURL(backgroundImage);
  },
  [backgroundImage]
 );

 async function removeBackground() {
  setBackgroundBusy(true);
  try {
   await deleteBackgroundImage();
   setBackgroundImage(undefined);
  } finally {
   setBackgroundBusy(false);
  }
 }

 return (
  <LegacyBackgroundContext.Provider
   value={{backgroundImage: enabled ? backgroundImage : undefined, backgroundBusy, removeBackground}}
  >
   {children}
  </LegacyBackgroundContext.Provider>
 );
}
