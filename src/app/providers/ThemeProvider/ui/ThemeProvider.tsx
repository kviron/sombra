import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {
 THEME_STORAGE_KEY,
 ThemeContext,
 applyTheme,
 getStoredTheme,
 getSystemTheme,
 type ThemeMode
} from '../lib/theme-context';
import {ACCENT_STORAGE_KEY, applyAccentColor, getAccentColor, getStoredAccent, type Accent} from '../lib/accent';
import {
 APPEARANCES,
 APPEARANCE_STORAGE_KEY,
 applyAppearance,
 getStoredAppearance,
 type AppearanceId
} from '../lib/appearance';
import {useAppBackground} from '../lib/use-app-background';
import {GLASS_TINT_KEY, parseGlassTint} from '../lib/glass';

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
 const appBackground = useAppBackground();
 const [glassTint, setGlassTintState] = useState(() => {
  try {
   return parseGlassTint(localStorage.getItem(GLASS_TINT_KEY));
  } catch {
   return parseGlassTint(null);
  }
 });
 const accentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
 const theme = themeMode === 'system' ? systemTheme : themeMode;
 const accentColor = getAccentColor(accent, theme);

 useLayoutEffect(() => {
  document.documentElement.style.setProperty('--glass-tint-strength', String(glassTint / 100));
 }, [glassTint]);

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

 function setGlassTint(next: number) {
  const value = parseGlassTint(String(next));
  setGlassTintState(value);
  try {
   localStorage.setItem(GLASS_TINT_KEY, String(value));
  } catch {
   // The live setting still works when storage is disabled.
  }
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
    glassTint,
    setGlassTint,
    accent,
    setAccent,
    ...appBackground
   }}
  >
   {children}
  </ThemeContext.Provider>
 );
}
