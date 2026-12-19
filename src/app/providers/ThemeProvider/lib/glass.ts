export const GLASS_TINT_KEY = 'sombra-glass-tint';
export const DEFAULT_GLASS_TINT = 35;

export function parseGlassTint(raw: string | null): number {
 if (raw === null || raw.trim() === '') return DEFAULT_GLASS_TINT;
 const parsed = Number(raw);
 return Number.isFinite(parsed) ? Math.min(100, Math.max(0, Math.round(parsed))) : DEFAULT_GLASS_TINT;
}
