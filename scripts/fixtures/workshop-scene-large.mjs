/** Original synthetic scene textures and archive. No Workshop download or content. */
import {open} from 'node:fs/promises';

const word = n => {
 const bytes = Buffer.alloc(4);
 bytes.writeUInt32LE(n);
 return bytes;
};
function texture(width, height, index) {
 const payload = Buffer.alloc(width * height * 4);
 for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
   const at = (y * width + x) * 4;
   payload[at] = 60 + ((Math.floor(x / 32) + index * 19) % 77);
   payload[at + 1] = 24 + (Math.floor(y / 16) % 69);
   payload[at + 2] = 103;
   payload[at + 3] = 255;
  }
 }
 const head = Buffer.concat([
  Buffer.from('TEXV0005\0TEXI0001\0'),
  ...[0, 0, width, height, width, height, 0].map(word),
  Buffer.from('TEXB0003\0'),
  ...[1, 0xffffffff, 1, width, height, 0, payload.length, payload.length].map(word)
 ]);
 return [head, payload];
}

export async function makeLargeScene(path, original, variants) {
 const width = 3072;
 const height = 1728;
 const [header, sample] = texture(width, height, 0);
 const texSize = header.length + sample.length;
 const live = structuredClone(original);
 const bg = {
  id: 20,
  name: 'Sombra texture',
  image: 'models/background.json',
  origin: '160 90 0',
  angles: '0 0 0',
  scale: '0.105 0.105 1',
  size: '3072 1728',
  visible: true
 };
 live['scene.json'].objects.unshift(bg);
 live['models/background.json'] = {material: 'materials/background.json'};
 live['materials/background.json'] = {
  passes: [
   {
    shader: 'genericimage2',
    textures: ['sombra/variant-0'],
    blending: 'normal',
    depthtest: 'disabled',
    depthwrite: 'disabled'
   }
  ]
 };
 const entries = new Map(Object.entries(live).map(([name, json]) => [name, Buffer.from(JSON.stringify(json))]));
 // Alternate real texture data kept in the archive; the scene uses variant 0 for its current background.
 for (let i = 0; i < variants; i++) entries.set('materials/sombra/variant-' + i + '.tex', i);
 let relative = 0;
 const index = new Map();
 const table = [word(8), Buffer.from('PKGV0012'), word(entries.size)];
 for (const [name, value] of entries) {
  const size = typeof value === 'number' ? texSize : value.length;
  const n = Buffer.from(name);
  table.push(word(n.length), n, word(relative), word(size));
  index.set(name, {relative, size});
  relative += size;
 }
 const file = await open(path, 'wx+');
 const prefix = Buffer.concat(table);
 try {
  await file.writeFile(prefix);
  for (const value of entries.values()) {
   if (typeof value !== 'number') await file.writeFile(value);
   else {
    const [head, pixels] = value === 0 ? [header, sample] : texture(width, height, value);
    await file.writeFile(head);
    await file.writeFile(pixels);
   }
  }
  return {
   size: (await file.stat()).size,
   async read(name) {
    const item = index.get(name);
    if (!item) return Buffer.alloc(0);
    const bytes = Buffer.alloc(item.size);
    const res = await file.read(bytes, 0, bytes.length, prefix.length + item.relative);
    if (res.bytesRead !== bytes.length) throw new Error('incomplete fixture asset read');
    return bytes;
   },
   close: () => file.close()
  };
 } catch (error) {
  await file.close();
  throw error;
 }
}
