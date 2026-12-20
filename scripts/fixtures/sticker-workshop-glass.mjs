/* global document, getComputedStyle, createImageBitmap, FontFace */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const load = createRequire(import.meta.url);
const {chromium} = load(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const assets = [
 '#dcb6fc',
 '#89c9f4',
 '#e89a7d',
 '#a8dcca',
 '#f3ca74',
 '#dd91bb',
 '#5096db',
 '#bf7ef1',
 '#e886a2',
 '#97c995',
 '#b69fef',
 '#dbb876'
];

let executablePath = process.env.CHROME_PATH;
let args = ['--no-sandbox'];
if (process.env.SPARTICUZ_PATH) {
 const mod = load(process.env.SPARTICUZ_PATH);
 const slim = mod.default ?? mod;
 executablePath = await slim.executablePath();
 args = slim.args;
}
const font = await Promise.all(
 ['cyrillic', 'latin'].map(locale =>
  fs.readFile(
   new URL(
    '../../node_modules/@fontsource-variable/inter/files/inter-' + locale + '-wght-normal.woff2',
    import.meta.url
   ),
   'base64'
  )
 )
);
await fs.mkdir(output, {recursive: true});
const browser = await chromium.launch({executablePath, args, headless: true});
const me = {id: 'studio-owner', username: 'test-owner', name: 'Мира'};
const friend = {id: 'studio-friend', username: 'test-friend', name: 'Алекс'};
const packs = ['Созвездия', 'Лесной свет', 'Огни города', 'Холодное море'];
const stickersTitle = 'Мастерская';
const button = (page, name) => page.getByRole('button', {name, exact: true});

async function artwork(page) {
 return page.evaluate(colours => {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 120;
  const g = tile.getContext('2d');
  const icons = colours.map((color, index) => {
   g.clearRect(0, 0, 120, 120);
   g.save();
   g.translate(60, 59);
   g.rotate(index * 0.21);
   g.fillStyle = color;
   g.shadowColor = color;
   g.shadowBlur = 12;
   g.beginPath();
   const n = (index % 4) + 4;
   for (let i = 0; i < n * 2; i++) {
    const a = (i * Math.PI) / n;
    const r = i % 2 ? 18 + (index % 5) : 42;
    g.lineTo(r * Math.cos(a), r * Math.sin(a));
   }
   g.closePath();
   g.fill();
   g.shadowBlur = 0;
   g.fillStyle = '#181e35';
   g.beginPath();
   g.arc(-6, -1, 2.8, 0, Math.PI * 2);
   g.arc(6, -1, 2.8, 0, Math.PI * 2);
   g.fill();
   g.restore();
   return tile.toDataURL('image/png');
  });
  const canvas = document.createElement('canvas');
  canvas.width = 1480;
  canvas.height = 960;
  const p = canvas.getContext('2d');
  const sky = p.createLinearGradient(0, 0, 1480, 960);
  ['#1a224b', '#574685', '#5b738f', '#d98c78'].forEach((value, i) => sky.addColorStop(i / 3, value));
  p.fillStyle = sky;
  p.fillRect(0, 0, 1480, 960);
  p.fillStyle = '#faddce';
  p.beginPath();
  p.arc(1190, 350, 129, 0, Math.PI * 2);
  p.fill();
  for (let k = 0; k < 4; k++) {
   p.beginPath();
   p.moveTo(0, 960);
   for (let i = 0; i <= 1480; i += 4)
    p.lineTo(i, 500 + k * 62 + 90 * Math.sin(i / (165 + k * 32) - k) + 34 * Math.cos(i / (64 + k * 6)));
   p.lineTo(1480, 960);
   p.fillStyle = 'rgba(24,30,58,' + (0.24 + k * 0.15) + ')';
   p.fill();
  }
  const background = canvas.toDataURL('image/png');
  const dune = p.createLinearGradient(0, 0, 500, 960);
  ['#f8e6bf', '#e3b58a', '#986776'].forEach((value, i) => dune.addColorStop(i / 2, value));
  p.fillStyle = dune;
  p.fillRect(0, 0, 1480, 960);
  p.fillStyle = '#fff4d8';
  p.beginPath();
  p.arc(1090, 250, 146, 0, Math.PI * 2);
  p.fill();
  for (let layer = 0; layer < 5; layer++) {
   p.beginPath();
   p.moveTo(0, 960);
   for (let x = 0; x <= 1480; x += 3)
    p.lineTo(
     x,
     420 + layer * 81 + 78 * Math.sin(x / (202 + layer * 40) - layer / 1.3) + 28 * Math.sin(x / (75 + layer * 9))
    );
   p.lineTo(1480, 960);
   p.fillStyle = ['#a46b7c', '#db9d83', '#e5ad84', '#ab7475', '#784a60'][layer];
   p.fill();
   p.save();
   p.clip();
   p.strokeStyle = 'rgba(255,244,215,.12)';
   for (let y = 500; y < 960; y += 8) {
    p.beginPath();
    for (let x = 0; x <= 1480; x += 5) p.lineTo(x, y + 13 * Math.sin(x / 90 + y / 140));
    p.stroke();
   }
   p.restore();
  }
  return {icons, background, desert: canvas.toDataURL('image/png')};
 }, assets);
}

async function sidebarGeometry(page) {
 return page.evaluate(() => {
  const part = selector => [...document.querySelectorAll(selector)].find(el => el.checkVisibility());
  const info = el => {
   const r = el.getBoundingClientRect();
   const s = getComputedStyle(el);
   return {
    rect: [r.x, r.y, r.width, r.height],
    border: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
    radius: s.borderRadius,
    color: s.backgroundColor,
    blur: s.backdropFilter
   };
  };
  return {
   shell: info(part('[data-slot=navigation-sidebar]')),
   rail: info(part('.server-rail')),
   icon: info(part('.server-rail button')),
   text: info(part('[data-slot=navigation-sidebar-surface]')),
   footer: info(part('.chat-profile-widget'))
  };
 });
}

const sharedInk = [
 ['presence', '.chat-profile-widget .profile-name small', 'text'],
 ['title-menu', '[aria-label="Меню приложения"] [role=menuitem]', 'text'],
 ['nav-icon', '.server-rail button svg', 'icon']
];

async function assertLightContrast(page, screen, targets, wallpapers) {
 const art = page.locator('[data-workshop-demo]');
 const original = await art.evaluate(el => el.style.background);
 for (const [wallpaper, slug] of wallpapers) {
  await art.evaluate((el, fill) => {
   el.style.background = fill;
  }, wallpaper);
  for (const tint of ['0', '0.35']) {
   await page.evaluate(value => document.documentElement.style.setProperty('--glass-tint-strength', value), tint);
   await page.waitForTimeout(220);
   if (screen !== 'chat-empty' || tint === '0.35')
    await page.screenshot({path: path.join(output, `sombra-light-${screen}-${slug}-${tint === '0' ? '0' : '35'}.png`)});
   const locations = await page.evaluate(targets => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d');
    return targets.map(([name, selector, kind]) => {
     const node = [...document.querySelectorAll(selector)].find(el => el.checkVisibility());
     if (!node) throw Error('Missing contrast target: ' + name);
     const styles = getComputedStyle(node, kind === 'placeholder' ? '::placeholder' : null);
     ctx.clearRect(0, 0, 1, 1);
     ctx.fillStyle = styles.color;
     ctx.fillRect(0, 0, 1, 1);
     const ink = [...ctx.getImageData(0, 0, 1, 1).data];
     let bounds = node.getBoundingClientRect();
     if (kind === 'text') {
      const walker = document.createTreeWalker(node, 4);
      while (walker.nextNode()) {
       if (!walker.currentNode.textContent.trim()) continue;
       const range = document.createRange();
       range.selectNodeContents(walker.currentNode);
       if (range.getBoundingClientRect().width) {
        bounds = range.getBoundingClientRect();
        break;
       }
      }
     } else if (kind === 'placeholder') {
      bounds = {x: bounds.x + 12, y: bounds.y, width: 45, height: bounds.height};
     }
     node.dataset.contrastSample = kind;
     return {
      name,
      kind,
      ink,
      shadow: styles.textShadow,
      x: Math.round(bounds.x + bounds.width / 2),
      y: Math.round(bounds.y + bounds.height / 2)
     };
    });
   }, targets);
   // Remove only glyphs for the background sample. The rendered wallpaper, blur & local surfaces remain.
   const glyphs = await page.addStyleTag({
    content: `
    [data-contrast-sample="text"] { -webkit-text-fill-color:transparent !important; text-shadow:none !important; }
    [data-contrast-sample="placeholder"]::placeholder { color:transparent !important; text-shadow:none !important; }
    [data-contrast-sample="icon"],[data-contrast-sample="icon"] * { stroke:transparent !important;fill:transparent !important; }
   `
   });
   const evidence = await page.screenshot();
   await glyphs.evaluate(e => e.remove());
   const metrics = await page.evaluate(
    async ({locations, image}) => {
     document.querySelectorAll('[data-contrast-sample]').forEach(e => delete e.dataset.contrastSample);
     const bitmap = await createImageBitmap(
      new Blob([Uint8Array.from(atob(image), c => c.charCodeAt(0))], {type: 'image/png'})
     );
     const canvas = document.createElement('canvas');
     [canvas.width, canvas.height] = [bitmap.width, bitmap.height];
     const ctx = canvas.getContext('2d', {willReadFrequently: true});
     ctx.drawImage(bitmap, 0, 0);
     const L = rgb =>
      rgb
       .slice(0, 3)
       .map(v => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
       })
       .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
     return locations.map(({x, y, ink, ...rest}) => {
      const base = [...ctx.getImageData(x, y, 1, 1).data];
      const a = ink[3] / 255;
      const fg = ink.slice(0, 3).map((v, i) => a * v + (1 - a) * base[i]);
      const [lo, hi] = [L(fg), L(base)].sort((a, b) => a - b);
      return {...rest, ratio: (hi + 0.05) / (lo + 0.05)};
     });
    },
    {locations, image: evidence.toString('base64')}
   );
   console.log('Actual light contrast', screen, slug, tint, JSON.stringify(metrics));
   for (const {name, kind, shadow, ratio} of metrics) {
    assert.equal(shadow, 'none', name + ' does not rely on halos');
    assert(ratio >= (kind === 'icon' ? 3 : 4.5), name + ' contrast ' + ratio.toFixed(2));
   }
  }
 }
 await art.evaluate((el, fill) => {
  el.style.background = fill;
 }, original);
 await page.evaluate(() => document.documentElement.style.removeProperty('--glass-tint-strength'));
}

async function makePage(theme) {
 const page = await browser.newPage({
  viewport: {width: 1480, height: 960},
  reducedMotion: 'reduce',
  colorScheme: theme
 });
 page.setDefaultTimeout(20000);
 const {icons, background, desert} = await artwork(page);
 const wallpapers = [
  [background, 'night'],
  [desert, 'dunes']
 ].map(([image, slug]) => ['center / cover url(' + image + ')', slug]);
 const stickers = packs.flatMap((pack, index) =>
  Array.from({length: index === 0 ? 28 : index + 2}, (_, i) => ({
   id: 'stick-' + index + '-' + i,
   owner: me.id,
   packId: 'pack-' + index,
   pack,
   name: (index === 0 ? 'Созвездие' : 'Знак') + ' ' + (i + 1),
   image: icons[(i + 3 * index) % icons.length],
   packCover: i === 0
  }))
 );
 const state = {
  me,
  users: [me, friend],
  email: 'studio@example.test',
  groups: [
   {
    id: 'test-group',
    name: 'Арт-студия',
    owner: me.id,
    members: [me.id, friend.id],
    channels: [
     {id: 'common', kind: 'text', name: 'Общий'},
     {id: 'quiet', kind: 'text', name: 'Тихий канал'}
    ]
   }
  ],
  dialogs: [],
  messages: [
   {
    id: 'demo-1',
    channel: 'common',
    user: friend.id,
    time: 1797685200,
    text: 'Привет! Проверяем новый фон и оформление.'
   },
   {
    id: 'demo-2',
    channel: 'common',
    user: me.id,
    time: 1797685270,
    text: 'На тёмных обоях теперь читаются и время, и подписи.'
   },
   {
    id: 'demo-3',
    channel: 'common',
    user: friend.id,
    time: 1797685370,
    text: 'Откроем мастерскую и сравним боковую панель?'
   }
  ],
  friends: [],
  stickers,
  bots: [],
  stickerCatalogSupported: true,
  stickerPackDrafts: [{id: 'demo-draft', name: 'Новые эскизы'}],
  features: {
   stickerAgent: true,
   stickerAgentChats: true,
   stickerAgentDraftPacks: true,
   stickerPackEditing: true,
   stickerAgentStickerReferences: true,
   stickerPackCover: true
  }
 };
 await page.routeWebSocket('**/*', socket => socket.close());
 await page.route('**/*', route => {
  const request = route.request(),
   url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname !== '/api') return route.continue();
  const op = request.postDataJSON()?.op;
  const ai = {
   id: 'demo-turn',
   status: 'answer',
   steps: [],
   history: [],
   prompt: 'Набросай маленькие созвездия в пастельных тонах.',
   reply: 'Подобрала цвета для набора. Можно менять палитру или добавить новые формы.'
  };
  return route.fulfill({
   json: {
    data:
     op === 'me'
      ? {user: me, email: state.email}
      : op === 'state'
        ? state
        : op === 'sticker_agent_state'
          ? ai
          : op === 'sticker_agent_chats'
            ? {chats: []}
            : []
   }
  });
 });
 await page.goto(origin);
 await page.evaluate(
  async ({font, background}) => {
   for (const [i, unicodeRange] of ['U+0400-052F', 'U+0000-024F'].entries()) {
    const face = await new FontFace('Fixture Inter', 'url(data:font/woff2;base64,' + font[i] + ')', {
     unicodeRange,
     weight: '100 900'
    }).load();
    document.fonts.add(face);
   }
   document.documentElement.style.setProperty('--app-font-sans', 'Fixture Inter, sans-serif');
   const app = document.querySelector('.app-surface');
   const demo = document.createElement('div');
   demo.dataset.workshopDemo = '';
   demo.style.cssText =
    'position:absolute;inset:0;pointer-events:none;z-index:-10;background:center/cover url(' + background + ')';
   app.append(demo);
  },
  {font, background}
 );
 await button(page, 'Арт-студия').click();
 await page.locator('.chat-header').waitFor();
 assert(
  await page
   .locator('.app-surface > header, .chat-header')
   .evaluateAll(nodes => nodes.every(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)')),
  'titlebar and chat header stay transparent'
 );
 await page.mouse.move(900, 45);
 if (theme === 'light') {
  await page.getByText('Привет! Проверяем новый фон и оформление.', {exact: true}).waitFor();
  await assertLightContrast(
   page,
   'chat',
   [
    ...sharedInk,
    ['caption', '.channel-sidebar .channel-category', 'text'],
    ['search', '.chat-search input', 'placeholder'],
    ['files-icon', '.materials-toggle svg', 'icon'],
    ['date', '.chat-day .glass-paper-control', 'text'],
    ['timestamp', '.message-delivery-meta time', 'text']
   ],
   wallpapers
  );
  await button(page, 'Тихий канал').click();
  await page.locator('.chat-transcript-empty').waitFor();
  await assertLightContrast(page, 'chat-empty', [['empty hint', '.chat-transcript-empty', 'text']], wallpapers);
  await button(page, 'Общий').click();
 }
 const chatSidebar = await sidebarGeometry(page);
 await page.screenshot({path: path.join(output, 'sombra-sidebar-chat-' + theme + '.png')});
 await page.getByRole('menuitem', {name: stickersTitle, exact: true}).click();
 await page.getByRole('menuitem', {name: 'Стикеры', exact: true}).click();
 await button(page, packs[0]).click();
 const pane = page.getByRole('complementary', {name: 'Чат с ИИ'});
 if (!(await pane.isVisible())) await button(page, 'Чат с ИИ').click();
 await pane.waitFor();
 return {page, chatSidebar, wallpapers};
}

try {
 for (const theme of ['dark', 'light']) {
  const {page, chatSidebar, wallpapers} = await makePage(theme);
  const css = async () =>
   page.evaluate(() => {
    const surfaces = [...document.querySelectorAll('[data-workshop-surface]')].filter(el => el.checkVisibility());
    const style = el => {
     const s = getComputedStyle(el);
     const c = document.createElement('canvas');
     c.width = c.height = 1;
     const ctx = c.getContext('2d');
     ctx.fillStyle = s.backgroundColor;
     ctx.fillRect(0, 0, 1, 1);
     return {
      alpha: ctx.getImageData(0, 0, 1, 1).data[3],
      color: s.backgroundColor,
      radius: s.borderTopLeftRadius,
      border: [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth],
      filter: s.backdropFilter
     };
    };
    return {
     surfaces: surfaces.map(el => style(el.closest('[data-slot="navigation-sidebar"]') ?? el)),
     tile: style(document.querySelector('[data-sticker-id]')),
     pack: style(document.querySelector('[data-slot=workshop-pack-card]')),
     composer: style(document.querySelector('[data-slot=sticker-agent-composer]'))
    };
   });
  const initial = await css();
  const collapse = button(page, 'Свернуть чат с ИИ');
  const reply = page.getByText('Подобрала цвета для набора. Можно менять палитру или добавить новые формы.');
  for (const element of [collapse, reply])
   assert.equal(await element.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');

  const workshopSidebar = await sidebarGeometry(page);
  assert.deepEqual(workshopSidebar, chatSidebar, 'left geometry and matching glass on regular chat/Workshop');
  for (const part of [workshopSidebar.text, workshopSidebar.footer])
   assert(part.border.every(width => width === '0px'));
  assert.equal(workshopSidebar.rail.rect[2], 48);
  assert.equal(workshopSidebar.text.rect[2], 268);
  assert(workshopSidebar.icon.rect.slice(2).every(size => size >= 40));
  assert(workshopSidebar.footer.rect[1] > workshopSidebar.text.rect[1] + workshopSidebar.text.rect[3]);
  assert.equal(initial.surfaces.length, 3);
  assert(
   [initial.surfaces[0], initial.surfaces[2]].every(
    s => s.filter.startsWith('blur(') && s.alpha > 0 && parseFloat(s.radius) >= 10
   )
  );
  assert.equal(initial.surfaces[1].filter, 'none');
  assert.equal(initial.surfaces[1].alpha, 0);
  assert(initial.surfaces.every(s => s.border.every(width => width === '0px')));
  assert([initial.tile, initial.pack, initial.composer].every(s => s.filter === 'none' && parseFloat(s.radius) >= 10));
  if (theme === 'light') {
   await assertLightContrast(
    page,
    'workshop',
    [
     ...sharedInk,
     ['pack-heading', '[data-workshop-surface=packs] h1', 'text'],
     ['pack-count', '[data-slot=workshop-pack-card][aria-pressed=true] > span:last-child > span:last-child', 'text'],
     ['pagination', '[data-workshop-surface=editor] p[aria-live=polite]', 'text']
    ],
    wallpapers
   );
  }
  await page.screenshot({path: path.join(output, 'sombra-workshop-' + theme + '.png')});
  await page.evaluate(() => document.documentElement.style.setProperty('--glass-tint-strength', '0'));
  await page.waitForFunction(
   initialColor => getComputedStyle(document.querySelector('[data-sticker-id]')).backgroundColor !== initialColor,
   initial.tile.color
  );
  const clear = await css();
  assert.deepEqual(
   clear.surfaces.map(s => s.filter),
   initial.surfaces.map(s => s.filter)
  );
  if (theme === 'dark') assert(clear.surfaces.every(s => s.alpha === 0));
  else {
   assert(clear.surfaces[0].alpha <= 30 && clear.surfaces[1].alpha === 0 && clear.surfaces[2].alpha <= 30);
   assert(
    initial.surfaces[0].alpha <= 70 && initial.surfaces[2].alpha <= 70,
    'wide light panes stay visibly translucent'
   );
  }
  assert.notEqual(clear.tile.color, initial.tile.color);
  await page.evaluate(() => document.documentElement.style.setProperty('--primary', '#ee80af'));
  await page.waitForFunction(
   oldColor => getComputedStyle(document.querySelector('[data-slot=workshop-pack-card]')).backgroundColor !== oldColor,
   clear.pack.color
  );
  const originalArt = await page.locator('[data-workshop-demo]').evaluate(el => {
   const original = el.style.background;
   el.style.background = 'repeating-linear-gradient(#171c38 0 7px, #eac099 7px 14px)';
   return original;
  });
  const panels = page.locator('[data-workshop-surface]');
  const striped = await page.screenshot();
  const disable = await page.addStyleTag({
   content: '[data-workshop-surface], [data-slot=navigation-sidebar] { backdrop-filter:none !important }'
  });
  const plain = await page.screenshot();
  await disable.evaluate(el => el.remove());
  const samples = await panels.evaluateAll(nodes =>
   nodes.map(el => {
    const r = el.getBoundingClientRect();
    // Sample the flat part of the panel, not the additional tint from cards/text fields.
    return [Math.floor(r.x + 12), Math.floor(r.y + r.height * 0.68), Math.floor(r.width - 24), 125];
   })
  );
  const deltas = await page.evaluate(
   async ({first, second, samples}) => {
    const load = value =>
     createImageBitmap(new Blob([Uint8Array.from(atob(value), c => c.charCodeAt(0))], {type: 'image/png'}));
    const [before, after] = await Promise.all([load(first), load(second)]);
    return samples.map(([x, y, w, h]) => {
     const canvas = document.createElement('canvas');
     [canvas.width, canvas.height] = [w, h];
     const ctx = canvas.getContext('2d', {willReadFrequently: true});
     const read = bitmap => {
      ctx.drawImage(bitmap, x, y, w, h, 0, 0, w, h);
      return ctx.getImageData(0, 0, w, h).data;
     };
     const [a, b] = [read(before), read(after)];
     let diff = 0;
     for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) diff += Math.abs(a[i + c] - b[i + c]);
     return diff / (w * h * 3);
    });
   },
   {first: striped.toString('base64'), second: plain.toString('base64'), samples}
  );
  console.log(theme, 'actual sidebar/editor/AI pixel deltas', deltas);
  assert(deltas[0] > 5 && deltas[1] < 0.1 && deltas[2] > 5, 'only sidebar and AI physically sample the wallpaper');
  await page.locator('[data-workshop-demo]').evaluate((el, original) => {
   el.style.background = original;
  }, originalArt);
  await page.evaluate(() => {
   document.documentElement.style.setProperty('--glass-tint-strength', '.35');
   document.documentElement.style.removeProperty('--primary');
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-transparency', value: 'reduce'}]});
  assert((await css()).surfaces.every((s, i) => s.filter === 'none' && s.alpha === (i === 1 ? 0 : 255)));
  if (theme === 'light') await page.screenshot({path: path.join(output, 'sombra-light-reduced-transparency.png')});
  await cdp.send('Emulation.setEmulatedMedia', {
   features: [{name: 'prefers-reduced-transparency', value: 'no-preference'}]
  });
  const tile = button(page, 'Созвездие 1');
  await tile.click();
  assert.equal(await tile.getAttribute('aria-pressed'), 'true');
  await button(page, 'Следующая страница стикеров').click();
  await button(page, 'Предыдущая страница стикеров').click();
  await tile.waitFor();
  await button(page, 'Удалить набор').click();
  const confirm = page.getByRole('alertdialog');
  await confirm.waitFor();
  assert.match(
   await page
    .locator('.sombra-modal-overlay:visible')
    .last()
    .evaluate(el => getComputedStyle(el, '::before').backdropFilter),
   /blur\(/,
   'Workshop alert uses the shared backdrop'
  );
  await confirm.getByRole('button', {name: 'Отмена', exact: true}).click();
  await confirm.waitFor({state: 'hidden'});
  const handle = page.getByRole('separator', {name: 'Ширина списка стикерпаков'});
  const previousWidth = (await page.locator('[data-workshop-surface=packs]').boundingBox()).width;
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
   width => document.querySelector('[data-workshop-surface=packs]').getBoundingClientRect().width > width,
   previousWidth
  );
  await page.setViewportSize({width: 930, height: 820});
  const content = page.locator('[data-workshop-surface=editor]');
  await content.waitFor({state: 'hidden'});
  await button(page, 'Свернуть чат с ИИ').click();
  await content.waitFor();
  await page.screenshot({path: path.join(output, 'sombra-workshop-compact-' + theme + '.png')});
  await page.close();
  console.log(
   'PASS ' + theme + ' real Workshop: panels, 0/35, accent, reduced transparency, select, pagination, compact AI'
  );
 }
} finally {
 await browser.close();
}
