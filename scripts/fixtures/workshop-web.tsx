import '../../src/app/styles/index.css';
import {Toaster} from '../../src/shared/ui';
import {useCallback} from 'react';
import {WallpaperCrossfade} from '../../src/app/providers/ThemeProvider/ui/WallpaperCrossfade';
import {useWallpaper} from '../../src/entities/wallpaper/model/wallpaper';
import {WallpaperCatalogPicker} from '../../src/entities/wallpaper/ui/wallpaper-catalog-picker';
import {createRoot} from 'react-dom/client';
import {WallpaperLayer} from '../../src/entities/wallpaper/ui/wallpaper-layer';
import {workshopWebMime} from '../../src/entities/wallpaper/model/web-wallpaper';

const query = new URLSearchParams(location.search);
const html = query.has('script')
 ? '<div class="orbit">CSS plus script</div><script src="/web-fixture-not-allowed.js"></script>'
 : `<!doctype html><html class="fixture-root"><head><link rel="stylesheet" href="css/motion.css">
 <link rel="stylesheet" href="/web-fixture-not-allowed.css"><meta http-equiv="refresh" content="0;url=/web-fixture-not-allowed.html">
 <style>@import '/web-fixture-not-allowed-import.css';</style>
 <style>.orbit::after{content:'';background-image:image-set('/web-fixture-not-allowed-set.png' 1x);display:block}</style>
 </head><body class="fixture-body" style="--local-tone:rgb(8, 77, 132)"><main class="orbit" style="animation-play-state:running!important">Offline animation</main><img alt="local" src="assets/pixel.png">
 <img alt="remote" src="/web-fixture-not-allowed.png"></body></html>`;
const css = ` @keyframes orbit{from{transform:translateX(0px)}to{transform:translateX(200px)}}
 html.fixture-root body.fixture-body .orbit{position:relative;animation:orbit 1s linear infinite;color:var(--local-tone);background-image:url('../assets/pixel.png')}`;
const blob = new Blob(['SOMBRA-WEB/1\n', JSON.stringify({
 version: 1,
 html,
 styles: query.has('missing') ? [] : [{name: 'css/motion.css', text: query.has('unsupported') ? '@import "not-allowed.css"' : css}],
 images: [{
  name: 'assets/pixel.png',
  mime: 'image/png',
  base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jC1sAAAAASUVORK5CYII='
 }]
})], {type: workshopWebMime});

function CatalogWallpaper() {
 const {selection, url, retain, stage} = useWallpaper('app');
 const onError = useCallback(() => {document.documentElement.dataset.wallpaperFailed = 'true'}, []);
 const candidate = selection?.mode === 'custom' && url ? {
  key: url, url, mime: selection.asset.mime, assetId: selection.asset.id, source: 'app', retain,
  confirm: stage?.firstFrame, reject: stage?.fail
 } : undefined;
 return <>
  <WallpaperCrossfade candidate={candidate} keepWhilePending={true} fallback={null} frameRate={0} filter=""
   pauseWhenInactive={false} pauseWhenHidden={false} onError={onError} />
  <WallpaperCatalogPicker scope="app" group={false} disabled={false} />
  <Toaster />
 </>;
}

if (query.has('catalog')) createRoot(document.getElementById('root')!).render(<CatalogWallpaper />);
else createRoot(document.getElementById('root')!).render(<WallpaperLayer url={URL.createObjectURL(blob)} mime={workshopWebMime}
 source="app" pauseWhenInactive={query.has('pause')} onError={() => {document.documentElement.dataset.wallpaperFailed = 'true'}} />);
