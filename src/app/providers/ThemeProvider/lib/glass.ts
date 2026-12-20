export const GLASS_TINT_KEY = 'sombra-glass-tint';
export const DEFAULT_GLASS_TINT = 35;

export function parseGlassTint(raw: string | null): number {
 if (raw === null || raw.trim() === '') return DEFAULT_GLASS_TINT;
 const parsed = Number(raw);
 return Number.isFinite(parsed) ? Math.min(100, Math.max(0, Math.round(parsed))) : DEFAULT_GLASS_TINT;
}

export const GLASS_COLOR_KEY = 'sombra-glass-color';
export const GLASS_BLUR_KEY = 'sombra-glass-blur';
export const GLASS_TITLE_BAR_KEY = 'sombra-glass-title-bar';
export const DEFAULT_GLASS_BLUR = 14;
export const MAX_GLASS_BLUR = 28;

export function parseGlassColor(raw: string | null): string | null {
 return raw && /^#[\da-f]{6}$/i.test(raw) ? raw.toLowerCase() : null;
}

export function parseGlassBlur(raw: string | null): number {
 if (raw === null || raw.trim() === '') return DEFAULT_GLASS_BLUR;
 const value = Number(raw);
 return Number.isFinite(value) ? Math.min(MAX_GLASS_BLUR, Math.max(0, Math.round(value))) : DEFAULT_GLASS_BLUR;
}
