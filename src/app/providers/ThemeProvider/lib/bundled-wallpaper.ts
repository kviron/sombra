// Only app-owned files known to the build. Vite rewrites these to bundled, relative asset URLs.
const files = import.meta.glob<string>('/src/assets/wallpapers/default/{poster.webp,loop.mp4,loop.webm}', {
 eager: true,
 import: 'default',
 query: '?url&no-inline'
});
const base = '/src/assets/wallpapers/default/';
const poster = files[base + 'poster.webp'];
const mp4 = files[base + 'loop.mp4'];
const webm = files[base + 'loop.webm'];
const video = mp4 ? {url: mp4, mime: 'video/mp4'} : webm ? {url: webm, mime: 'video/webm'} : undefined;

export const bundledWallpaper = poster ? {poster, video} : undefined;
