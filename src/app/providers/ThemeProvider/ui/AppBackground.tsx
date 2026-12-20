import {
 appScope,
 sceneMime,
 workshopWebMime,
 useActiveGroupWallpaper,
 useBundledWallpaper,
 useSignInWallpaper,
 useWallpaper,
 useWallpaperRotation,
 useSharedWallpaper,
 WallpaperLayer
} from '@/entities/wallpaper';
import {groupService} from '@/entities/group';
import {MeshGradient} from '@paper-design/shaders-react';
import {useCallback, useEffect, useRef, useState} from 'react';
import {useTheme} from '../lib/useTheme';
import {useLegacyBackground} from '../lib/legacy-background-context';
import {DEFAULT_APP_BACKGROUND} from '../lib/theme-context';
import {useWallpaperPlayback} from '../lib/wallpaper-playback';
import {clearPresentedAccent, reportPresentedAccent} from '../lib/wallpaper-accent';
import {WallpaperCrossfade, type WallpaperCandidate} from './WallpaperCrossfade';
import './app-background.css';

const palettes = {
 mesh: [
  'var(--background)',
  'color-mix(in srgb, var(--primary) 22%, var(--background))',
  'color-mix(in srgb, var(--primary) 44%, var(--background))',
  'color-mix(in srgb, var(--primary) 30%, var(--background))'
 ],
 'light-beams': [
  'var(--background)',
  'var(--app-background-violet)',
  'var(--app-background-indigo)',
  'var(--app-background-cyan)'
 ]
};
const noColors: string[] = [];

export function AppBackground({
 preview = false,
 builtInOnly = false,
 signInAccountId,
 rotationProfile
}: {
 preview?: boolean;
 builtInOnly?: boolean;
 signInAccountId?: string;
 rotationProfile?: string;
}) {
 if (builtInOnly)
  return signInAccountId ? (
   <SignInBackground key={signInAccountId} accountId={signInAccountId} />
  ) : (
   <StandardBackground background={DEFAULT_APP_BACKGROUND} />
  );
 return <SelectedBackground preview={preview} rotationProfile={rotationProfile} />;
}

function SignInBackground({accountId}: {accountId: string}) {
 const {selection, url} = useSignInWallpaper(accountId);
 const playback = useWallpaperPlayback();
 const [failedUrl, setFailedUrl] = useState<string>();
 if (!url || url === failedUrl || selection?.mode !== 'custom')
  return <StandardBackground background={DEFAULT_APP_BACKGROUND} />;
 return (
  <WallpaperLayer
   key={url}
   url={url}
   mime={selection.asset.mime}
   assetId={selection.asset.source === 'desktop' ? selection.asset.id : undefined}
   source="sign-in"
   filter={`brightness(${playback.brightness}%) saturate(${playback.saturation}%)`}
   frameRate={playback.frameRate}
   pauseWhenInactive={playback.pauseWhenInactive}
   pauseWhenHidden={playback.pauseWhenHidden}
   onError={() => setFailedUrl(url)}
  />
 );
}

function SelectedBackground({preview, rotationProfile}: {preview: boolean; rotationProfile?: string}) {
 const {background} = useTheme();
 const {backgroundImage} = useLegacyBackground();
 const playback = useWallpaperPlayback();
 const activeGroup = useActiveGroupWallpaper();
 const group = preview ? undefined : activeGroup;
 const personal = useWallpaper(group?.scope);
 const global = useWallpaper(appScope);
 const groupId = group?.group;
 const sharedHash = personal.selection?.mode !== 'none' ? group?.sharedHash : undefined;
 useWallpaperRotation(rotationProfile, preview || !!(sharedHash || personal.selection?.mode === 'custom'), playback);
 const loadShared = useCallback(async () => {
  if (!groupId || !sharedHash) return '';
  return (await groupService.background(groupId, sharedHash)).image;
 }, [groupId, sharedHash]);
 const shared = useSharedWallpaper(group?.scope, sharedHash, loadShared);
 const [failed, setFailed] = useState<string[]>([]);
 const owner = useRef(Symbol());
 const presented = useCallback(
  (item?: WallpaperCandidate) => {
   if (!preview && rotationProfile) reportPresentedAccent(owner.current, rotationProfile, item?.accent);
  },
  [preview, rotationProfile]
 );
 useEffect(() => {
  const token = owner.current;
  return () => clearPresentedAccent(token);
 }, []);

 function custom(wallpaper: typeof global, source: string) {
  const {selection, url} = wallpaper;
  if (
   selection?.mode !== 'custom' ||
   !url ||
   (preview &&
    (selection.asset.mime.startsWith('video/') ||
     selection.asset.mime === sceneMime ||
     selection.asset.mime === workshopWebMime))
  )
   return;
  return {
   key: url,
   url,
   mime: selection.asset.mime,
   assetId: selection.asset.source === 'desktop' ? selection.asset.id : undefined,
   accent: selection.asset.accent,
   source,
   retain: wallpaper.retain,
   confirm: wallpaper.stage?.firstFrame,
   reject: wallpaper.stage?.fail
  };
 }
 const app = custom(global, 'app');
 const active = [
  custom(personal, 'personal-group'),
  shared && {key: shared, url: shared, mime: 'image/webp', source: 'shared-group'},
  app,
  backgroundImage && {key: backgroundImage, url: backgroundImage, mime: 'image/*', source: 'legacy'}
 ].find(item => item && !failed.includes(item.key));

 const pending =
  (personal.selection?.mode === 'custom' && !personal.url) ||
  (!personal.url && !shared && global.selection?.mode === 'custom' && !global.url);
 const media =
  active && !pending ? {...active, groupId: active.source.endsWith('-group') ? groupId : undefined} : undefined;
 // Keep the group's priority while a deliberately selected app wallpaper proves its first frame.
 const standby = app?.confirm && active && active.key !== app.key && active.source.endsWith('-group') ? app : undefined;
 return (
  <WallpaperCrossfade
   key={JSON.stringify([rotationProfile, group?.scope ?? 'app'])}
   candidate={media || undefined}
   standby={standby}
   onPresented={presented}
   keepWhilePending={
    !!pending || (!!failed.length && (personal.selection?.mode === 'custom' || global.selection?.mode === 'custom'))
   }
   fallback={<StandardBackground background={background} preview={preview} />}
   filter={`brightness(${playback.brightness}%) saturate(${playback.saturation}%)`}
   frameRate={playback.frameRate}
   pauseWhenInactive={playback.pauseWhenInactive}
   pauseWhenHidden={playback.pauseWhenHidden}
   onError={key => setFailed(items => [...items.slice(-7), key])}
   audioReactive={playback.audioReactive && !preview}
   mediaMetadata={playback.mediaMetadata && !preview}
  />
 );
}

function StandardBackground({background, preview = false}: {background: keyof typeof palettes; preview?: boolean}) {
 const fallback = <PresetBackground background={background} />;
 if (background !== DEFAULT_APP_BACKGROUND) return fallback;
 return <InstalledDefault preview={preview} />;
}

function InstalledDefault({preview}: {preview: boolean}) {
 const [failed, setFailed] = useState<'media' | 'still'>();
 const still = preview || failed === 'media';
 const asset = useBundledWallpaper(still);
 const playback = useWallpaperPlayback();
 if (!asset || failed === 'still') return <PresetBackground background={DEFAULT_APP_BACKGROUND} />;
 return (
  <WallpaperLayer
   key={asset.url}
   url={asset.url}
   mime={asset.mime}
   source="bundled"
   filter={`brightness(${playback.brightness}%) saturate(${playback.saturation}%)`}
   frameRate={playback.frameRate}
   pauseWhenInactive={playback.pauseWhenInactive}
   pauseWhenHidden={playback.pauseWhenHidden}
   onError={() => setFailed(still ? 'still' : 'media')}
  />
 );
}

function PresetBackground({background}: {background: keyof typeof palettes}) {
 const layer = useRef<HTMLDivElement>(null);
 const [colors, setColors] = useState(noColors);

 useEffect(() => {
  const element = layer.current;
  if (!element) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const context = canvas.getContext('2d', {willReadFrequently: true});
  if (!context) return;
  const webgl = document.createElement('canvas').getContext('webgl2');
  if (!webgl) return;
  webgl.getExtension('WEBGL_lose_context')?.loseContext();

  function sync() {
   if (!element || !context || motion.matches) {
    setColors(noColors);
    return;
   }
   // Resolve the active theme's CSS colors to sRGB for Paper.
   const probe = document.createElement('span');
   element.appendChild(probe);
   const palette = palettes[background].map(color => {
    probe.style.color = color;
    context.fillStyle = getComputedStyle(probe).color;
    context.clearRect(0, 0, 1, 1);
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return `rgb(${r}, ${g}, ${b})`;
   });
   probe.remove();
   setColors(current =>
    current.length === palette.length && current.every((color, index) => color === palette[index]) ? current : palette
   );
  }

  const theme = new MutationObserver(sync);
  theme.observe(document.documentElement, {
   attributes: true,
   attributeFilter: ['class', 'data-accent', 'data-theme', 'style']
  });
  motion.addEventListener('change', sync);
  sync();
  return () => {
   theme.disconnect();
   motion.removeEventListener('change', sync);
  };
 }, [background]);

 return (
  <div
   ref={layer}
   aria-hidden="true"
   data-app-background={background}
   data-shader={colors.length > 0 || undefined}
   className="pointer-events-none absolute inset-0 -z-10"
  >
   {colors.length > 0 && (
    <MeshGradient
     width="100%"
     height="100%"
     colors={colors}
     speed={0.18}
     distortion={0.45}
     swirl={0.22}
     grainMixer={0}
     grainOverlay={0}
     maxPixelCount={700_000}
     className="app-background-mesh"
    />
   )}
  </div>
 );
}
