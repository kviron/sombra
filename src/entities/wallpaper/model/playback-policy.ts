export type WallpaperPausePreferences = {pauseWhenInactive: boolean; pauseWhenHidden: boolean};

export function normalizeWallpaperPause(value?: Partial<WallpaperPausePreferences>): WallpaperPausePreferences {
 return {pauseWhenInactive: value?.pauseWhenInactive === true, pauseWhenHidden: value?.pauseWhenHidden !== false};
}

export function shouldPauseWallpaper(
 options: WallpaperPausePreferences,
 state: {focused: boolean; hidden: boolean; reducedMotion: boolean}
) {
 return (
  state.reducedMotion || (options.pauseWhenHidden && state.hidden) || (options.pauseWhenInactive && !state.focused)
 );
}
