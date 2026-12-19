/* global document, getComputedStyle, matchMedia, FontFace, createImageBitmap */
/*
 * Actual Sombra surface/pixel and wallpaper controls smoke; synthetic chat fixtures, real browser storage.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright SOMBRA_URL=http://127.0.0.1:1420
 * node scripts/fixtures/frosted-shell-smoke.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createRequire} from 'node:module';
const loadModule = createRequire(import.meta.url);
const {chromium} = loadModule(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const exact = name => ({name, exact: true});

async function artwork(page, marker, palette) {
 return Buffer.from(
  await page.evaluate(
   async ({marker, palette}) => {
    const c = document.createElement('canvas');
    c.width = 1440;
    c.height = 960;
    const g = c.getContext('2d');
    const sky = g.createLinearGradient(0, 0, c.width, c.height);
    palette.forEach((value, i) => sky.addColorStop(i / (palette.length - 1), value));
    g.fillStyle = sky;
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#ffeadb';
    g.shadowColor = '#f6cbbd';
    g.shadowBlur = 90;
    g.beginPath();
    g.arc(1040, 325, 128, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    for (let layer = 0; layer < 5; layer++) {
     g.beginPath();
     g.moveTo(0, c.height);
     g.lineTo(0, 515 + 43 * layer);
     for (let x = 0; x <= c.width; x += 2) {
      const y =
       520 +
       48 * layer +
       76 * Math.sin(x / (160 + layer * 24) - layer * 0.9) +
       Math.sin(x / 68 + layer) * 34 +
       19 * Math.cos(x / 39 + layer);
      g.lineTo(x, y);
     }
     g.lineTo(c.width, c.height);
     g.closePath();
     g.fillStyle = `rgba(12, 21, 37, ${0.32 + 0.105 * layer})`;
     g.fill();
    }
    g.fillStyle = marker;
    g.fillRect(0, 0, 3, 3);
    return c.toDataURL('image/png').split(',')[1];
   },
   {marker, palette}
  ),
  'base64'
 );
}

const me = {id: 'wallpaper-owner', username: 'test-owner', name: 'Алекс', bio: '', created_at: 1797685200};
const friend = {id: 'wallpaper-friend', username: 'test-friend', name: 'Мира', bio: '', created_at: 1797685200};
const group = (id, name) => ({
 id,
 name,
 owner: me.id,
 invite: id + '-invite',
 members: [me.id, friend.id],
 channels: [{id: id + '-text', kind: 'text', name: 'Общий'}],
 permissions: ['group.background']
});
const groupA = group('test-studio', 'Арт-студия');
const groupB = {...group('test-studio-b', 'Верстак'), owner: friend.id, rolesRevision: 1, permissions: []};
const dialog = {id: 'test-direct', name: 'Личные сообщения', members: [me.id, friend.id], kind: 'text'};
const state = {
 me,
 email: 'wallpaper@example.test',
 users: [me, friend],
 groups: [groupA, groupB],
 dialogs: [dialog],
 friends: [],
 stickers: [],
 bots: [],
 features: {groupBackground: true},
 readReceiptsSupported: true,
 messages: [groupA, groupB].flatMap(group => [
  {
   channel: group.channels[0].id,
   id: group.id + '-1',
   user: friend.id,
   text: 'Вечером вернёмся к эскизам?',
   time: 1797685200
  },
  {
   channel: group.channels[0].id,
   id: group.id + '-2',
   user: me.id,
   text: 'Да, мне нравится, как фон меняется вместе с группой.',
   time: 1797685210
  },
  {
   channel: group.channels[0].id,
   id: group.id + '-3',
   user: friend.id,
   text: 'Небольшой пример:\n\n```ts\nconst frost = 13;\n```\n\n[Ссылка на описание](https://example.test/docs)',
   time: 1797685220
  },
  {
   channel: group.channels[0].id,
   id: group.id + '-4',
   user: me.id,
   text: 'И заметки по макету.',
   time: 1797685230,
   readCount: 1,
   attachment: {id: 'fixture-file', name: 'Эскиз.txt', mime: 'text/plain', size: 12}
  },
  {
   channel: group.channels[0].id,
   id: group.id + '-5',
   user: friend.id,
   text: '✨',
   time: 1797685240
  }
 ])
};
function button(page, name) {
 return page.getByRole('button', exact(name));
}
async function pick(page, name, file, mime, contents) {
 const chooser = page.waitForEvent('filechooser');
 await button(page, name).first().click();
 await (await chooser).setFiles({name: file, mimeType: mime, buffer: contents});
}
async function rendered(page, rgb) {
 console.log('Checking background RGB', rgb);
 await page.waitForFunction(rgb => {
  return [...document.querySelectorAll('[data-app-background="custom"] img, [data-group-background] img')].some(
   image => {
    if (!image.complete || !image.naturalWidth || !image.checkVisibility()) return false;
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const ctx = c.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return (
     Array.from(ctx.getImageData(0, 0, 1, 1).data)
      .slice(0, 3)
      .join(',') === rgb
    );
   }
  );
 }, rgb);
}
async function openAppearance(page) {
 await button(page, 'Настройки пользователя').click();
 const nav = page.getByRole('navigation', exact('Настройки учётной записи'));
 const desktop = nav.getByText('Внешний вид', {exact: true});
 await page.getByRole('dialog').waitFor();
 await desktop.click();
 await page.getByRole('slider', {name: /затемнение стекла/i}).waitFor();
}
async function closeDialog(page) {
 const close = page.getByRole('button', {name: /^Закрыть настройки(?: группы)?$/});
 if (await close.isVisible()) await close.click();
 else await page.keyboard.press('Escape');
 await page.getByRole('dialog').waitFor({state: 'hidden', timeout: 3000});
}
async function navigate(page, group) {
 await button(page, group.name).click();
}
async function pixelDelta(page, a, b, rect) {
 const images = await Promise.all([a, b].map(file => fs.readFile(path.join(output, file), 'base64')));
 return page.evaluate(
  async ({images, rect: [x, y, w, h]}) => {
   const c = document.createElement('canvas');
   [c.width, c.height] = [w, h];
   const ctx = c.getContext('2d', {willReadFrequently: true});
   async function pixels(value) {
    const bytes = Uint8Array.from(atob(value), v => v.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
    return ctx.getImageData(0, 0, w, h).data;
   }
   const [A, B] = await Promise.all(images.map(pixels));
   let total = 0;
   for (let i = 0; i < A.length; i += 4) for (let k = 0; k < 3; k++) total += Math.abs(A[i + k] - B[i + k]);
   return total / (w * h * 3);
  },
  {images, rect}
 );
}

async function verifyModalOverlay(page, id, dialog) {
 const backdrop = page.locator('.sombra-modal-overlay:visible').last();
 const styles = await backdrop.evaluate(el => {
  const box = el.getBoundingClientRect();
  const surface = getComputedStyle(el, '::before');
  return {
   x: box.x,
   y: box.y,
   w: box.width,
   h: box.height,
   blur: surface.backdropFilter,
   parentFilter: getComputedStyle(el).filter
  };
 });
 const viewport = page.viewportSize();
 assert(styles.x <= 0 && styles.y <= 0 && styles.w >= viewport.width && styles.h >= viewport.height);
 assert.match(styles.blur, /blur\(/, id + ' applies a viewport backdrop filter');
 assert.equal(styles.parentFilter, 'none', id + ' foreground is not filtered');
 assert.equal(await dialog.evaluate(el => getComputedStyle(el).filter), 'none');
 const bounds = await dialog.boundingBox();
 const outsideX = Math.ceil(bounds.x + bounds.width) + 10;
 const outside = [outsideX, 435, viewport.width - outsideX - 10, 160];
 assert(outside[2] > 15, 'test sample stays outside the foreground modal');
 const filtered = 'blur-modal-' + id + '-on.png';
 const noFilter = 'blur-modal-' + id + '-off.png';
 await page.screenshot({path: path.join(output, filtered)});
 const override = await page.addStyleTag({
  content: '.sombra-modal-overlay::before { backdrop-filter:none !important; }'
 });
 await page.screenshot({path: path.join(output, noFilter)});
 await override.evaluate(el => el.remove());
 const delta = await pixelDelta(page, filtered, noFilter, outside);
 const closed = await pixelDelta(page, 'blur-chat-on.png', filtered, outside);
 console.log(id, 'viewport modal backdrop pixel delta', delta, 'closed-vs-open', closed);
 assert(delta > 12 && closed > 12, 'outside pixels physically blur, not just dim');
}

async function ensureFonts(page) {
 // Some stripped-down Chromium distributions have no Cyrillic fallback after reload.
 const inter = (
  await fs.readFile(
   new URL('../../node_modules/@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2', import.meta.url)
  )
 ).toString('base64');
 const latin = (
  await fs.readFile(
   new URL('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url)
  )
 ).toString('base64');
 await page.evaluate(
  async ({inter, latin}) => {
   for (const [data, unicodeRange] of [
    [inter, 'U+0400-052F'],
    [latin, 'U+0000-024F']
   ]) {
    const face = await new FontFace('Fixture Inter', 'url(data:font/woff2;base64,' + data + ')', {
     unicodeRange,
     weight: '100 900'
    }).load();
    document.fonts.add(face);
   }
   document.documentElement.style.setProperty('--app-font-sans', 'Fixture Inter, sans-serif');
  },
  {inter, latin}
 );
}

async function main() {
 let args = ['--no-sandbox'];
 let executablePath = process.env.CHROME_PATH;
 if (process.env.SPARTICUZ_PATH) {
  const module = loadModule(process.env.SPARTICUZ_PATH);
  const slim = module.default ?? module;
  executablePath = await slim.executablePath();
  args = slim.args;
 }
 const browser = await chromium.launch({executablePath, args, headless: true});
 try {
  await fs.mkdir(output, {recursive: true});
  const page = await browser.newPage({
   viewport: {width: 1250, height: 840},
   reducedMotion: 'reduce',
   colorScheme: process.env.WALLPAPER_COLOR_SCHEME || 'dark'
  });
  page.setDefaultTimeout(20000);
  await page.routeWebSocket('**/*', socket => socket.close());
  page.on('pageerror', e => console.error('Application error:', e.message));
  let mutations = 0;
  await page.route('**/*', route => {
   const request = route.request(),
    url = new URL(request.url());
   if (url.origin !== origin) return route.abort();
   if (url.pathname !== '/api') return route.continue();
   const op = request.postDataJSON()?.op;
   if (op === 'set_group_background') mutations++;
   return route.fulfill({
    json: {data: op === 'me' ? {user: me, email: state.email} : op === 'sessions' ? [] : op === 'state' ? state : {}}
   });
  });
  await page.goto(origin);
  await ensureFonts(page);
  await button(page, groupA.name).waitFor();
  const blue = await artwork(page, '#0000ff', ['#292a68', '#4179a2', '#f7a984']);
  await navigate(page, groupA);
  await page.getByText('Вечером вернёмся к эскизам?', {exact: true}).waitFor();
  await openAppearance(page);
  const themeTab = page.getByRole('tab', {name: 'Тема', exact: true});
  const backgroundTab = page.getByRole('tab', {name: 'Фон', exact: true});
  const slider = page.getByRole('slider', {name: /затемнение стекла/i});
  await slider.waitFor();
  await themeTab.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(
   () => document.querySelector('[data-settings-background-tab]')?.getAttribute('aria-selected') === 'true'
  );
  const openCatalog = button(page, 'Выбрать фон');
  await openCatalog.click();
  const catalog = page.getByRole('dialog', {name: 'Каталог обоев'});
  await catalog.getByRole('tab', {name: 'Steam Workshop', exact: true}).waitFor();
  await page.keyboard.press('Escape');
  await catalog.waitFor({state: 'hidden'});
  // Radix restores focus after the portal and its focus scope finish closing.
  await page.waitForFunction(element => element === document.activeElement, await openCatalog.elementHandle());
  assert.equal(await slider.count(), 0, 'theme controls are hidden on Background');
  await pick(page, 'Выбрать файл', 'nightfall.png', 'image/png', blue);
  await button(page, 'Заменить обои').waitFor();
  await themeTab.click();
  const search = page.getByRole('searchbox', {name: 'Поиск по настройкам'});
  await search.fill('обои');
  await search.press('Enter');
  await page.waitForFunction(
   () => document.querySelector('[data-settings-background-tab]')?.getAttribute('aria-selected') === 'true'
  );
  await search.fill('');
  const settingsHeading = page.getByRole('heading', {name: 'Обои', exact: true});
  await settingsHeading.evaluate(el => el.scrollIntoView({block: 'start'}));
  await page.waitForTimeout(100);
  assert.deepEqual(
   await settingsHeading.evaluate(el => [getComputedStyle(el).backgroundColor, el.getAnimations().length]),
   ['rgba(0, 0, 0, 0)', 0]
  );
  await page.screenshot({path: path.join(output, 'sombra-frosted-wallpaper-settings.png')});
  let prompts = 0;
  page.once('dialog', dialog => {
   prompts++;
   void dialog.dismiss();
  });
  await button(page, 'Сбросить обои').click();
  assert.equal(prompts, 1, 'reset asks first');
  await button(page, 'Заменить обои').waitFor();
  page.once('dialog', dialog => {
   prompts++;
   void dialog.accept();
  });
  await button(page, 'Очистить кэш').click();
  await page.getByText('Неиспользуемых файлов старше суток нет.', {exact: true}).waitFor();
  assert.equal(prompts, 2, 'cache asks first too');
  await page.setViewportSize({width: 760, height: 840});
  await settingsHeading.evaluate(el => el.scrollIntoView({block: 'start'}));
  const size = await page
   .getByRole('region', {name: 'Обои', exact: true})
   .evaluate(e => [e.scrollWidth, e.clientWidth]);
  assert(size[0] <= size[1] + 1, 'wallpaper settings fit compact dialog');
  await page.screenshot({path: path.join(output, 'sombra-frosted-wallpaper-compact.png')});
  await page.setViewportSize({width: 1250, height: 840});
  await closeDialog(page);
  await rendered(page, '0,0,255');
  const geo = await page.evaluate(() => {
   const metrics = sel => {
    const e = [...document.querySelectorAll(sel)].find(e => e.getBoundingClientRect().width > 0),
     r = e?.getBoundingClientRect(),
     s = e && getComputedStyle(e);
    return (
     e && {
      x: r.x,
      y: r.y,
      w: r.width,
      h: r.height,
      color: s.backgroundColor,
      image: s.backgroundImage,
      blur: s.backdropFilter
     }
    );
   };
   return {
    title: metrics('.app-surface>header'),
    chatHead: metrics('.chat-header'),
    rail: metrics('.server-rail'),
    railAction: metrics('.server-rail button'),
    railGroup: metrics('.server-rail .server'),
    sidebar: metrics('.chat-shell #channels'),
    sidebarLayer: metrics('[data-slot="navigation-sidebar"]'),
    sidebarContent: metrics('.channel-sidebar'),
    composer: metrics('.sombra-assistant-composer')
   };
  });
  const referenceFrost = 'blur(14px) saturate(1.3) brightness(1.04) contrast(1.01)';
  assert.equal(geo.rail.blur, 'none', 'shell rail uses the shared glass instead of stacking another filter');
  assert.equal(geo.sidebarContent.blur, 'none', 'list uses the shared glass instead of stacking another filter');
  assert.equal(geo.sidebarLayer.blur, referenceFrost, 'shared sidebar wrapper uses the refined frost');
  console.log('GEOMETRY', JSON.stringify(geo));
  assert(geo.rail.w <= 56, 'rail no wider than 56 CSS px');
  assert(geo.railAction.w >= 40 && geo.railAction.h >= 40, '40 x 40 minimum action');
  assert(Math.abs(geo.sidebar.w - geo.rail.w - 274) < 1, 'text pane keeps 274px width');
  for (const area of [geo.title, geo.chatHead]) {
   assert.equal(area.color, 'rgba(0, 0, 0, 0)');
   assert.equal(area.image, 'none');
   assert.equal(area.blur, 'none');
  }
  const messageDetails = await page.evaluate(() => {
   const read = selector => {
    const node = document.querySelector(selector);
    return node && [getComputedStyle(node).textShadow, getComputedStyle(node).backdropFilter];
   };
   return {
    code: read('.chat-message pre'),
    file: read('.chat-message .attachment-file-card'),
    link: read('.chat-message .message-text a'),
    readers: read('.chat-message .message-read-check'),
    emoji: read('[data-message-id="test-studio-5"] [data-variant=ghost] [data-slot=bubble-content]'),
    theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light'
   };
  });
  assert.equal(messageDetails.theme, process.env.WALLPAPER_COLOR_SCHEME || 'dark');
  for (const [component, styles] of Object.entries(messageDetails)) {
   if (component !== 'theme') assert.deepEqual(styles, ['none', 'none'], component + ' uses crisp local ink');
  }
  await page.screenshot({path: path.join(output, 'sombra-true-glass-chat.png')});
  const profileLink = page.getByRole('button', {name: 'Профиль Мира', exact: true}).first();
  const profile = page.locator('.user-profile[role=dialog]');
  await profileLink.click();
  await profile.waitFor();
  await page.screenshot({path: path.join(output, 'sombra-viewport-profile.png')});
  await page.keyboard.press('Escape');
  await profile.waitFor({state: 'hidden'});
  const stripes = Buffer.from(
   await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 1250;
    c.height = 840;
    const g = c.getContext('2d');
    for (let i = 0; i < 840; i += 10) {
     g.fillStyle = (i / 10) % 2 === 0 ? '#142447' : '#eec2a1';
     g.fillRect(0, i, 1250, 10);
    }
    return c.toDataURL('image/png').split(',')[1];
   }),
   'base64'
  );
  await openAppearance(page);
  await backgroundTab.click();
  await pick(page, 'Заменить обои', 'stripes.png', 'image/png', stripes);
  await closeDialog(page);
  await rendered(page, '20,36,71');
  const messageSamples = await page.locator('.chat-message [data-slot="bubble-content"]').evaluateAll(elements =>
   elements.slice(0, 2).map(el => {
    const {x, y, width, height} = el.getBoundingClientRect();
    const nodes = [el, ...el.querySelectorAll('.message-text, .message-meta, .message-delivery-meta, a, pre')];
    return {
     variant: el.parentElement?.dataset.variant,
     filter: getComputedStyle(el).backdropFilter,
     shadows: nodes.map(node => getComputedStyle(node).textShadow),
     rect: [Math.floor(x + 10), Math.floor(y + 8), Math.floor(width - 20), Math.floor(height - 16)]
    };
   })
  );
  assert.equal(new Set(messageSamples.map(sample => sample.variant)).size, 2);
  for (const {filter, shadows} of messageSamples) {
   assert.equal(filter, 'blur(13px)', 'message material remains unchanged');
   assert(
    shadows.every(shadow => shadow === 'none'),
    'message ink and metadata are not shadowed'
   );
  }
  await page.screenshot({path: path.join(output, 'blur-default-on.png')});
  const defaultOverride = await page.addStyleTag({
   content: '*, *::before, *::after { backdrop-filter:none !important; }'
  });
  await page.screenshot({path: path.join(output, 'blur-default-off.png')});
  for (const {variant, rect} of messageSamples) {
   const delta = await pixelDelta(page, 'blur-default-on.png', 'blur-default-off.png', rect);
   console.log(variant + ' message pixel delta at 35%', delta);
   assert(delta > 3, variant + ' message must physically blur wallpaper at default');
  }
  await defaultOverride.evaluate(el => el.remove());
  await openAppearance(page);

  await slider.press('Home');
  await closeDialog(page);
  await page.waitForTimeout(500);
  await page.screenshot({path: path.join(output, 'blur-chat-on.png')});
  const override = await page.addStyleTag({content: '*, *::before, *::after { backdrop-filter:none !important; }'});
  await page.screenshot({path: path.join(output, 'blur-chat-off.png')});
  for (const {variant, rect} of messageSamples) {
   const delta = await pixelDelta(page, 'blur-chat-on.png', 'blur-chat-off.png', rect);
   console.log(variant + ' message pixel delta at 0%', delta);
   assert(delta > 3, variant + ' message must physically blur wallpaper at zero tint');
  }
  await override.evaluate(el => el.remove());
  await profileLink.click();
  await profile.waitFor();
  await verifyModalOverlay(page, 'profile', profile);
  await page.mouse.click(1210, 770);
  await profile.waitFor({state: 'hidden'});
  await openAppearance(page);
  await verifyModalOverlay(page, 'settings', page.locator('.account-modal'));
  const settingsDialog = page.locator('.account-modal');
  await settingsDialog.getByRole('button', {name: 'Редактировать профиль', exact: true}).first().click();
  const editor = page.locator('[data-profile-editor-dialog]');
  await editor.waitFor();
  const layers = page.locator('.sombra-modal-overlay');
  const nested = await layers.evaluateAll(elements =>
   elements.map(el => [el.dataset.sombraBackdrop, getComputedStyle(el, '::before').backdropFilter])
  );
  assert.equal(nested.filter(([state, blur]) => state === 'active' && blur !== 'none').length, 1);
  assert(
   nested.some(([state, blur]) => state === 'covered' && blur === 'none'),
   'nested dialog does not stack blur'
  );
  await page.keyboard.press('Escape');
  await editor.waitFor({state: 'hidden'});
  await settingsDialog.waitFor();
  assert.match(
   await layers.last().evaluate(el => getComputedStyle(el, '::before').backdropFilter),
   /blur\(/,
   'parent backdrop resumes when child closes'
  );
  const samples = {
   rail: [20, 300, 15, 370],
   sidebar: [125, 290, 175, 380],
   header: [675, 45, 265, 29],
   conversation: [1020, 420, 165, 240],
   composer: [695, 783, 290, 39]
  };
  for (const [area, r] of Object.entries(samples)) {
   const delta = await pixelDelta(page, 'blur-chat-on.png', 'blur-chat-off.png', r);
   const defaultDelta = await pixelDelta(page, 'blur-default-on.png', 'blur-default-off.png', r);
   console.log(area, 'pixel delta at 0% and 35%', delta, defaultDelta);
   if (area === 'conversation' || area === 'header') assert(defaultDelta < 1, area + ' should not blur at default');
   else assert(defaultDelta > 12, area + ' must visibly blur behind it at default');

   if (area === 'conversation' || area === 'header') assert(delta < 1, area + ' should not blur');
   else assert(delta > 12, area + ' must visibly blur behind it');
  }
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-transparency', value: 'reduce'}]});
  assert.equal(await page.evaluate(() => matchMedia('(prefers-reduced-transparency: reduce)').matches), true);
  assert.equal(
   await page
    .locator('.sombra-modal-overlay:visible')
    .last()
    .evaluate(el => getComputedStyle(el, '::before').backdropFilter),
   'none'
  );
  await page.waitForTimeout(250);
  const reduced = await page.evaluate(() => {
   const canvas = document.createElement('canvas');
   canvas.width = canvas.height = 1;
   const ctx = canvas.getContext('2d');
   return [
    ...document.querySelectorAll(
     '.account-modal,.sombra-assistant-composer,.glass-panel,.chat-message [data-slot=bubble]:not([data-variant=ghost]) > [data-slot=bubble-content]'
    )
   ]
    .filter(e => e.getBoundingClientRect().width > 0)
    .map(e => {
     const styles = getComputedStyle(e);
     ctx.clearRect(0, 0, 1, 1);
     ctx.fillStyle = styles.backgroundColor;
     ctx.fillRect(0, 0, 1, 1);
     return [e.className, ctx.getImageData(0, 0, 1, 1).data[3], styles.backdropFilter];
    });
  });
  console.log('REDUCED', JSON.stringify(reduced));
  assert(
   reduced.every(([, alpha, filter]) => alpha === 255 && filter === 'none'),
   'visible layers must be opaque without backdrop filtering'
  );
  await closeDialog(page);
  await cdp.send('Emulation.setEmulatedMedia', {
   features: [{name: 'prefers-reduced-transparency', value: 'no-preference'}]
  });
  await button(page, `Меню группы «${groupA.name}»`).click();
  const menu = page.getByRole('menu').last();
  await menu.waitFor();
  // The new light sidebar already softens the stripe texture under its popup.
  // Measure the popup itself over exposed wallpaper rather than through two glass surfaces.
  if (process.env.WALLPAPER_COLOR_SCHEME === 'light')
   await menu.evaluate(el => {
    el.style.translate = '720px 480px';
   });
  const frame = await menu.boundingBox();
  assert(frame);
  const menuBlur = await menu.evaluate(e => getComputedStyle(e).backdropFilter);
  assert.notEqual(menuBlur, 'none');
  await page.screenshot({path: path.join(output, 'blur-popup-on.png')});
  const popupPref = await page.addStyleTag({content: '[role="menu"] { backdrop-filter:none !important; }'});
  await page.screenshot({path: path.join(output, 'blur-popup-off.png')});
  await popupPref.evaluate(el => el.remove());
  const popupDelta = await pixelDelta(page, 'blur-popup-on.png', 'blur-popup-off.png', [
   Math.floor(frame.x + frame.width * 0.55),
   Math.floor(frame.y + frame.height * 0.15),
   Math.floor(frame.width * 0.35),
   Math.floor(frame.height * 0.7)
  ]);
  console.log('Popup pixel delta', popupDelta);
  assert(popupDelta > 6, 'menu must visibly blur behind it');
  await page.keyboard.press('Escape');
  await page.evaluate(
   async data => {
    const {saveBackgroundImage} = await import('/src/app/providers/ThemeProvider/lib/background-image.ts');
    await saveBackgroundImage(new Blob([new Uint8Array(data)], {type: 'image/png'}));
   },
   [...blue]
  );
  await page.reload();
  await ensureFonts(page);
  await openAppearance(page);
  assert.equal(await slider.getAttribute('aria-valuenow'), '0', 'zero glass tint survives reload');
  await backgroundTab.click();
  await button(page, 'Удалить свой фон').waitFor();
  page.once('dialog', dialog => void dialog.accept());
  await button(page, 'Сбросить обои').click();
  await page
   .getByRole('region', {name: 'Текущий фон'})
   .getByText('Ранее сохранённая картинка', {exact: true})
   .waitFor();
  await closeDialog(page);
  await rendered(page, '0,0,255');
  assert.equal(mutations, 0, 'personal wallpapers do not change shared group backgrounds');
  console.log('True glass pixel, layout, and wallpaper confirmation smoke passed');
 } catch (error) {
  const page = browser.contexts()[0]?.pages()[0];
  if (page) {
   await fs.writeFile(path.join(output, 'last-ui.txt'), await page.locator('body').innerText()).catch(() => {});
   const details = await page
    .evaluate(() => ({
     stored: Object.entries(localStorage).filter(([k]) => k.startsWith('sombra.wallpaper.')),
     layers: [...document.querySelectorAll('[data-app-background] img, [data-group-background] img')].map(img => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const c = canvas.getContext('2d');
      if (img.naturalWidth) c.drawImage(img, 0, 0);
      return {
       src: img.getAttribute('src'),
       width: img.naturalWidth,
       visible: img.checkVisibility(),
       px: [...c.getImageData(0, 0, 1, 1).data]
      };
     })
    }))
    .catch(() => undefined);
   console.error('Background diagnostics:', JSON.stringify(details));
   await page.screenshot({path: path.join(output, 'failed-wallpaper-debug.png')}).catch(() => {});
  }
  throw error;
 } finally {
  await browser.close();
 }
}
main().catch(error => {
 console.error(error);
 process.exitCode = 1;
});
