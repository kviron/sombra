import type {Theme} from './theme-context';

const savedPresets = {
 blue: {light: '#1d4ed8', dark: '#93b9ff'},
 violet: {light: '#6d28d9', dark: '#c4a5ff'},
 green: {light: '#047857', dark: '#6ee7b7'},
 rose: {light: '#be185d', dark: '#f9a8d4'},
 orange: {light: '#9a3412', dark: '#fdba74'}
} as const;

type HexColor = `#${string}`;
type AccentPreset = keyof typeof savedPresets;
export type Accent = 'default' | AccentPreset | HexColor;
export const ACCENT_STORAGE_KEY = 'sombra-accent';

function isAccentPreset(value: string): value is AccentPreset {
 return Object.hasOwn(savedPresets, value);
}

export function normalizeAccentColor(value: string): HexColor | null {
 const hex = value.trim().replace(/^#/, '').toLowerCase();
 return /^[\da-f]{6}$/.test(hex) ? `#${hex}` : null;
}

export function getStoredAccent(): Accent {
 const saved = localStorage.getItem(ACCENT_STORAGE_KEY);
 if (saved === 'default') return saved;
 if (saved && isAccentPreset(saved)) return saved;
 return (saved && normalizeAccentColor(saved)) || 'violet';
}

export function getAccentColor(accent: Accent, theme: Theme): HexColor | null {
 if (accent === 'default') return null;
 return isAccentPreset(accent) ? savedPresets[accent][theme] : accent;
}

export function getAccentForeground(color: HexColor): HexColor {
 function linearChannel(offset: number) {
  const channel = parseInt(color.slice(offset, offset + 2), 16) / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
 }

 const luminance = 0.2126 * linearChannel(1) + 0.7152 * linearChannel(3) + 0.0722 * linearChannel(5);
 const blackContrast = (luminance + 0.05) / 0.05;
 const whiteContrast = 1.05 / (luminance + 0.05);
 return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
}

export function applyAccentColor(color: HexColor | null) {
 const root = document.documentElement;
 root.dataset.accent = color ? 'custom' : 'default';
 if (!color) {
  root.style.removeProperty('--sombra-accent-color');
  root.style.removeProperty('--sombra-accent-foreground');
  root.style.removeProperty('--sombra-accent-hover-tone');
  return;
 }
 const foreground = getAccentForeground(color);
 root.style.setProperty('--sombra-accent-color', color);
 root.style.setProperty('--sombra-accent-foreground', foreground);
 root.style.setProperty('--sombra-accent-hover-tone', foreground === '#000000' ? '#ffffff' : '#000000');
}
