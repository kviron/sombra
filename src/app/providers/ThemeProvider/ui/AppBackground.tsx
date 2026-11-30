import {MeshGradient} from '@paper-design/shaders-react';
import {useEffect, useRef, useState} from 'react';
import {useTheme} from '../lib/useTheme';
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

export function AppBackground() {
 const {background, backgroundImage} = useTheme();
 if (background === 'custom' && backgroundImage) {
  return (
   <div aria-hidden="true" data-app-background="custom" className="pointer-events-none absolute inset-0 -z-10">
    <img className="size-full object-cover" src={backgroundImage} alt="" draggable={false} />
   </div>
  );
 }
 return <PresetBackground background={background === 'light-beams' ? 'light-beams' : 'mesh'} />;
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
