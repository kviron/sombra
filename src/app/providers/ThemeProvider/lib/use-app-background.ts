import {useState} from 'react';
import {BACKGROUND_STORAGE_KEY, DEFAULT_APP_BACKGROUND, type AppBackgroundId} from './theme-context';

function storedBackground(): AppBackgroundId {
 return localStorage.getItem(BACKGROUND_STORAGE_KEY) === 'light-beams' ? 'light-beams' : DEFAULT_APP_BACKGROUND;
}

export function useAppBackground() {
 const [background, setBackgroundState] = useState(storedBackground);

 function setBackground(next: AppBackgroundId) {
  localStorage.setItem(BACKGROUND_STORAGE_KEY, next);
  setBackgroundState(next);
 }

 return {background, setBackground};
}
