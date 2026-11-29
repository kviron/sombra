import {useEffect, useRef, useState, type ReactNode} from 'react';
import {
 BACKGROUND_STORAGE_KEY,
 THEME_STORAGE_KEY,
 ThemeContext,
 applyTheme,
 getStoredTheme,
 getSystemTheme,
 type ThemeMode,
 type AppBackgroundId
} from '../lib/theme-context';
import {ACCENT_STORAGE_KEY, applyAccentColor, getAccentColor, getStoredAccent, type Accent} from '../lib/accent';
import {
 APPEARANCES,
 APPEARANCE_STORAGE_KEY,
 applyAppearance,
 getStoredAppearance,
 type AppearanceId
} from '../lib/appearance';

type Props = {children: ReactNode};

/**
 * Провайдер темы по документации shadcn: класс `.dark` на `<html>` переключает
 * тёмные токены, `data-theme` — оформление (палитра + шрифт). Оба выбора
 * запоминаются в localStorage и независимы друг от друга.
 */
export function ThemeProvider({children}: Props) {
 const [themeMode, setThemeModeState] = useState<ThemeMode>(() => getStoredTheme() ?? 'system');
 const [systemTheme, setSystemTheme] = useState(getSystemTheme);
 const [appearance, setAppearanceState] = useState<AppearanceId>(getStoredAppearance);
 const [accent, setAccentState] = useState(getStoredAccent);
 const [background, setBackgroundState] = useState<AppBackgroundId>(() =>
  localStorage.getItem(BACKGROUND_STORAGE_KEY) === 'light-beams' ? 'light-beams' : 'mesh'
 );
 const accentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
 const theme = themeMode === 'system' ? systemTheme : themeMode;
 const accentColor = getAccentColor(accent, theme);

 useEffect(() => {
  applyTheme(theme);
 }, [theme]);

 useEffect(() => {
  applyAppearance(appearance);
 }, [appearance]);

 useEffect(() => {
  applyAccentColor(accentColor);
 }, [accentColor]);

 useEffect(() => () => clearTimeout(accentTimer.current), []);

 useEffect(() => {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const handleChange = (event: MediaQueryListEvent) => setSystemTheme(event.matches ? 'dark' : 'light');
  media.addEventListener('change', handleChange);
  return () => media.removeEventListener('change', handleChange);
 }, []);

 function toggleTheme() {
  setThemeMode(theme === 'dark' ? 'light' : 'dark');
 }

 function setThemeMode(next: ThemeMode) {
  if (next === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
  else localStorage.setItem(THEME_STORAGE_KEY, next);
  setThemeModeState(next);
 }

 function setAppearance(next: AppearanceId) {
  localStorage.setItem(APPEARANCE_STORAGE_KEY, next);
  setAppearanceState(next);
 }

 function setAccent(next: Accent) {
  clearTimeout(accentTimer.current);
  if (next === accent) return;
  function apply() {
   localStorage.setItem(ACCENT_STORAGE_KEY, next);
   setAccentState(next);
  }
  if (next === 'default') apply();
  else accentTimer.current = setTimeout(apply, 1000);
 }

 function setBackground(next: AppBackgroundId) {
  localStorage.setItem(BACKGROUND_STORAGE_KEY, next);
  setBackgroundState(next);
 }

 return (
  <ThemeContext.Provider
   value={{
    theme,
    toggleTheme,
    themeMode,
    setThemeMode,
    appearance,
    appearances: APPEARANCES,
    setAppearance,
    accent,
    setAccent,
    background,
    setBackground
   }}
  >
   {children}
  </ThemeContext.Provider>
 );
}
