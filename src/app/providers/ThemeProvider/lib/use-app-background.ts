import {useEffect, useState} from 'react';
import {
 deleteBackgroundImage,
 loadBackgroundImage,
 prepareBackgroundImage,
 saveBackgroundImage
} from './background-image';
import {BACKGROUND_STORAGE_KEY, type AppBackgroundId} from './theme-context';

function storedBackground(): AppBackgroundId {
 const value = localStorage.getItem(BACKGROUND_STORAGE_KEY);
 return value === 'light-beams' || value === 'custom' ? value : 'mesh';
}

export function useAppBackground() {
 const [background, setBackgroundState] = useState(storedBackground);
 const [backgroundImage, setBackgroundImage] = useState<string>();
 const [backgroundBusy, setBackgroundBusy] = useState(true);

 useEffect(() => {
  let active = true;
  void loadBackgroundImage()
   .then(image => {
    if (!active) return;
    if (image) setBackgroundImage(URL.createObjectURL(image));
    else if (storedBackground() === 'custom') setBackground('mesh');
   })
   .catch(() => {})
   .finally(() => {
    if (active) setBackgroundBusy(false);
   });
  return () => {
   active = false;
  };
 }, []);

 useEffect(
  () => () => {
   if (backgroundImage) URL.revokeObjectURL(backgroundImage);
  },
  [backgroundImage]
 );

 function setBackground(next: AppBackgroundId) {
  localStorage.setItem(BACKGROUND_STORAGE_KEY, next);
  setBackgroundState(next);
 }

 async function uploadBackground(file: File) {
  setBackgroundBusy(true);
  try {
   const image = await prepareBackgroundImage(file);
   await saveBackgroundImage(image);
   setBackgroundImage(URL.createObjectURL(image));
   setBackground('custom');
  } finally {
   setBackgroundBusy(false);
  }
 }

 async function removeBackground() {
  setBackgroundBusy(true);
  try {
   await deleteBackgroundImage();
   setBackgroundImage(undefined);
   if (storedBackground() === 'custom') setBackground('mesh');
  } finally {
   setBackgroundBusy(false);
  }
 }

 return {background, backgroundImage, backgroundBusy, setBackground, uploadBackground, removeBackground};
}
