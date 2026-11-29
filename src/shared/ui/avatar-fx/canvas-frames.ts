// Canvas drawings from the approved Sombra profile mockup. They share the avatar scheduler.
const roseSize = 80;
const petals = [
 ['M1 11C0 7 3 3 7 3C9 0 16 0 19 3C22 4 24 7 23 10C26 14 22 19 19 20C16 24 10 24 7 21C3 21 0 16 1 11Z', '#101635'],
 ['M2 11C2 6 5 4 8 4C10 1 15 1 19 4C22 5 23 8 22 11C24 16 19 21 15 22C9 23 4 20 3 16Z', '#203d82'],
 ['M3 11C3 8 5 5 8 4C11 2 15 2 18 4C15 3 12 4 10 6C8 8 7 10 7 13C5 13 3 12 3 11Z', '#638cda'],
 ['M3 11C4 13 6 14 8 14C8 17 10 19 13 20C9 21 5 19 4 17C3 15 2 13 3 11Z', '#3d63b5'],
 ['M18 4C22 5 23 8 22 11C21 13 19 14 17 14C19 12 20 9 18 7C17 5 15 4 13 4C15 3 17 3 18 4Z', '#85acec'],
 ['M22 11C24 14 22 18 19 19C16 22 12 22 9 20C14 20 17 18 17 15C20 15 22 13 22 11Z', '#4777cf'],
 ['M8 9C11 6 14 6 17 8C19 9 19 12 17 15C15 18 10 19 8 16C7 14 6 11 8 9Z', '#162e6b'],
 ['M8 9C10 6 14 5 17 7C18 8 18 10 18 11C16 9 14 8 12 9C10 10 9 12 9 14C7 13 7 11 8 9Z', '#719bea'],
 ['M9 14C11 16 15 17 17 13C18 15 16 18 13 18C11 18 9 17 9 14Z', '#6190e1'],
 ['M11 11C12 9 15 9 16 11C17 12 16 14 14 15C12 15 10 14 10 13C12 14 14 14 15 12C14 11 13 11 12 12L11 13Z', '#a3c2f6'],
 ['M4 9C5 7 7 6 9 5C7 7 6 9 5 11Z', '#abc8f7'],
 ['M17 17C19 17 20 16 21 15C20 18 18 19 16 20Z', '#7da7ef']
] as const;
const leaves = [
 ['M0 1C4 0 10 1 13 6C10 11 4 10 0 1Z', '#153644'],
 ['M2 2C6 1 10 3 12 6C8 8 5 7 2 2Z', '#397779'],
 ['M2 2L12 6L10 7L6 5Z', '#77b6a3']
] as const;
const bud = [
 ['M2 1C5-1 8 1 9 4C9 8 6 10 4 10C1 8 0 4 2 1Z', '#142647'],
 ['M2 2C5 0 8 2 8 5C7 7 6 8 4 8C2 7 1 4 2 2Z', '#5982d4'],
 ['M3 2C5 1 7 2 7 4C6 3 4 3 3 4Z', '#a7c7f8'],
 ['M2 6C5 8 7 6 8 5C7 9 5 10 4 9Z', '#4e947e']
] as const;
const motifPaths = new Map<string, Path2D>();
const outerPetals = petals.slice(0, 7);
const innerPetals = petals.slice(7);
const roseCycle = 8;
const roseSites = [
 {x: 62, y: 15, angle: 0.15, size: 0.94},
 {x: 66, y: 55, angle: 0.54, size: 0.83},
 {x: 19, y: 65, angle: -0.24, size: 0.91},
 {x: 13, y: 26, angle: -0.54, size: 0.83}
];
function drawMotif(
 context: CanvasRenderingContext2D,
 layers: readonly (readonly [string, string])[],
 x: number,
 y: number,
 angle: number,
 scale = 1
) {
 context.save();
 context.translate(x, y);
 context.rotate(angle);
 context.scale(scale, scale);
 for (const [shape, color] of layers) {
  let path = motifPaths.get(shape);
  if (!path) {
   path = new Path2D(shape);
   motifPaths.set(shape, path);
  }
  context.fillStyle = color;
  context.fill(path);
 }
 context.restore();
}

const ease = (value: number) => value * value * (3 - 2 * value);
function bloomAt(phase: number) {
 const opening = Math.min(1, Math.max(0, (phase - 0.55) / 1.55));
 const closing = Math.min(1, Math.max(0, (4.55 - phase) / 1.55));
 return ease(Math.min(opening, closing));
}
function drawBloom(context: CanvasRenderingContext2D, site: (typeof roseSites)[number], phase: number) {
 const {x, y, angle, size} = site;
 const opening = bloomAt(phase);
 const sway = Math.sin((phase / roseCycle) * Math.PI * 4) * 0.085;
 context.save();
 context.translate(x, y);
 context.rotate(angle + sway);
 context.scale(size, size);
 const opacity = context.globalAlpha;
 if (opening < 1) {
  context.globalAlpha = opacity * (1 - opening);
  drawMotif(context, bud, -4.5, -5, 0);
 }
 if (opening > 0) {
  context.globalAlpha = opacity * opening;
  const outer = 0.38 + 0.62 * opening;
  const inner = 0.43 + 0.57 * opening;
  drawMotif(context, outerPetals, -12 * outer, -11 * outer, 0, outer);
  context.rotate((1 - opening) * 0.25);
  drawMotif(context, innerPetals, -12 * inner, -11 * inner, 0, inner);
 }
 context.restore();
}

let rim: Map<string, Path2D> | undefined;
function blueRoseRim() {
 if (rim) return rim;
 rim = new Map(['#172247', '#577cc3', '#335594'].map(color => [color, new Path2D()]));
 const center = (roseSize - 1) / 2;
 for (let y = 4; y < roseSize - 4; y++) {
  for (let x = 4; x < roseSize - 4; x++) {
   const distance = Math.hypot(x - center, y - center);
   if (distance < 31.7 || distance > 35) continue;
   rim.get(distance > 33.8 ? '#172247' : y < x ? '#577cc3' : '#335594')?.rect(x, y, 1, 1);
  }
 }
 return rim;
}
function roseFrame(context: CanvasRenderingContext2D, time: number) {
 for (const [color, path] of blueRoseRim()) {
  context.fillStyle = color;
  context.fill(path);
 }
 drawMotif(context, leaves, 45, 7, -0.2, 1.06);
 drawMotif(context, leaves, 69, 27, -0.9, 0.9);
 drawMotif(context, leaves, 8, 51, 0.73, 1);
 drawMotif(context, leaves, 30, 73, -2.75, 1.05);
 const phase = time % roseCycle;
 roseSites.forEach((site, index) => {
  const offset = (index * roseCycle) / roseSites.length;
  drawBloom(context, site, (phase + roseCycle - offset) % roseCycle);
 });
}

const fireSize = 100;
const center = fireSize / 2;
const ringSamples = 180;
const rays = Array.from({length: ringSamples}, (_, index) => {
 const angle = (index / ringSamples) * Math.PI * 2;
 const sin = Math.sin(angle);
 return {angle, x: Math.cos(angle), y: sin, up: Math.max(0, -sin)};
});
const embers = [
 {x: 26, y: 20, delay: 0.8, speed: 7},
 {x: 40, y: 13, delay: 0.2, speed: 10},
 {x: 55, y: 14, delay: 1.25, speed: 8},
 {x: 66, y: 21, delay: 0.55, speed: 9},
 {x: 78, y: 34, delay: 1.45, speed: 7}
];
const heightCurve = (value: number) => Math.max(0, value) ** 3;

function shapeAt(time: number) {
 return rays.map(({angle, x, y, up}) => {
  const noisyPhase = angle * 7 + Math.sin(angle * 3 + time * 3.1) * 0.65;
  const longTip = heightCurve(Math.sin(noisyPhase - time * 4.6));
  const shortTip = heightCurve(Math.sin(angle * 13 + time * 5.3));
  const lift = 2.1 + up * 2.6 + longTip * (2.8 + up * 7.1) + shortTip * (1.5 + up * 3.7);
  const inner = 35.85 + 0.55 * Math.sin(angle * 8 + time * 2.7);
  const bend = (longTip * 0.8 + shortTip * 0.4) * Math.sin(time * 3.8 + angle * 11);
  return {x, y, lift, inner, bend};
 });
}
function loop(
 context: CanvasRenderingContext2D,
 shape: ReturnType<typeof shapeAt>,
 radiusFor: (inner: number, lift: number) => number,
 drift: number
) {
 shape.forEach(({x, y, lift, inner, bend}, index) => {
  const radius = radiusFor(inner, lift);
  const px = center + x * radius + bend * drift;
  const py = center + y * radius - lift * 0.12 * drift;
  if (index === 0) context.moveTo(px, py);
  else context.lineTo(px, py);
 });
 context.closePath();
}
function paintFlames(context: CanvasRenderingContext2D, time: number) {
 const shape = shapeAt(time);
 const layers = [
  {tip: 1.0, thickness: 1.8, color: '#982c17'},
  {tip: 0.78, thickness: 0.95, color: '#dc481c'},
  {tip: 0.5, thickness: 0.3, color: '#ff8329'},
  {tip: 0.24, thickness: 0, color: '#ffca67'}
 ];
 for (const {tip, thickness, color} of layers) {
  context.beginPath();
  loop(context, shape, (inner, lift) => inner + thickness + lift * tip, tip);
  loop(context, shape, inner => inner, 0);
  context.fillStyle = color;
  context.fill('evenodd');
 }

 for (const ember of embers) {
  const progress = ((time + ember.delay) % 1.9) / 1.9;
  const x = ember.x + Math.sin(progress * 4 + ember.x) * progress * 2;
  const y = ember.y - ember.speed * progress;
  context.globalAlpha = (1 - progress) * 0.63;
  context.fillStyle = progress < 0.35 ? '#ffd079' : '#ff792f';
  context.fillRect(Math.round(x), Math.round(y), progress < 0.45 ? 2 : 1, progress < 0.45 ? 2 : 1);
 }
 context.globalAlpha = 1;
}

export const canvasFrames = {
 'sombra/blue-roses': {grid: roseSize, span: 126, paint: roseFrame},
 'sombra/flame-ring': {grid: fireSize, span: 134, paint: paintFlames}
};

export function isCanvasFrame(effect: string): effect is keyof typeof canvasFrames {
 return Object.hasOwn(canvasFrames, effect);
}
