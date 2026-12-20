import {useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {
 THEME_STORAGE_KEY,
 ThemeContext,
 applyTheme,
 getStoredTheme,
 getSystemTheme,
 type ThemeMode
} from '../lib/theme-context';
import {adaptWallpaperAccent, useWallpaperAccent} from '../lib/wallpaper-accent';
import {ACCENT_STORAGE_KEY, applyAccentColor, getAccentColor, getStoredAccent, type Accent} from '../lib/accent';
import {
 APPEARANCES,
 APPEARANCE_STORAGE_KEY,
 applyAppearance,
 getStoredAppearance,
 type AppearanceId
} from '../lib/appearance';
import {useAppBackground} from '../lib/use-app-background';
import {
 GLASS_BLUR_KEY,
 GLASS_COLOR_KEY,
 GLASS_TINT_KEY,
 GLASS_TITLE_BAR_KEY,
 parseGlassBlur,
 parseGlassColor,
 parseGlassTint
} from '../lib/glass';

type Props = {children: ReactNode};

function readLocal(key: string) {
 try {
  return localStorage.getItem(key);
 } catch {
  return null;
 }
}

function writeLocal(key: string, value: string | null) {
 try {
  if (value === null) localStorage.removeItem(key);
  else localStorage.setItem(key, value);
 } catch {
  // The live setting still works when storage is disabled.
 }
}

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
 const [glassColor, setGlassColorState] = useState(() => parseGlassColor(readLocal(GLASS_COLOR_KEY)));
 const [glassBlur, setGlassBlurState] = useState(() => parseGlassBlur(readLocal(GLASS_BLUR_KEY)));
 const [titleBarGlass, setTitleBarGlassState] = useState(() => readLocal(GLASS_TITLE_BAR_KEY) === 'true');
 const accentTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
 const theme = themeMode === 'system' ? systemTheme : themeMode;
 const wallpaperAccent = useWallpaperAccent();
 const accentColor = adaptWallpaperAccent(wallpaperAccent, theme) ?? getAccentColor(accent, theme);

 useLayoutEffect(() => {
  document.documentElement.style.setProperty('--glass-tint-strength', String(glassTint / 100));
 }, [glassTint]);

 useLayoutEffect(() => {
  const {style} = document.documentElement;
  style.setProperty('--glass-blur', glassBlur + 'px');
  if (glassColor) {
   style.setProperty('--glass-color-custom', glassColor);
   style.setProperty('--glass-color-mix', '18%');
  } else {
   style.removeProperty('--glass-color-custom');
   style.removeProperty('--glass-color-mix');
  }
 }, [glassBlur, glassColor]);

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

 function setGlassColor(next: string | null) {
  const value = parseGlassColor(next);
  setGlassColorState(value);
  writeLocal(GLASS_COLOR_KEY, value);
 }

 function setGlassBlur(next: number) {
  const value = parseGlassBlur(String(next));
  setGlassBlurState(value);
  writeLocal(GLASS_BLUR_KEY, String(value));
 }

 function setTitleBarGlass(enabled: boolean) {
  setTitleBarGlassState(enabled);
  writeLocal(GLASS_TITLE_BAR_KEY, enabled ? 'true' : null);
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
    glassColor,
    setGlassColor,
    glassBlur,
    setGlassBlur,
    setGlassTint,
    titleBarGlass,
    setTitleBarGlass,
    accent,
    setAccent,
    ...appBackground
   }}
  >
   {children}
  </ThemeContext.Provider>
 );
}
