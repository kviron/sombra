/* global require, process, Buffer, console, document, URL, localStorage, CanvasRenderingContext2D, Event */
/* eslint-disable @typescript-eslint/no-require-imports -- The optional Playwright executable is injected at runtime. */
/*
 * Live Sombra browser test; API mocked, Web IDB/storage and UI real.
 * CHROME_PATH=/path/to/chromium PLAYWRIGHT_PATH=/path/to/playwright \
 * SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/wallpaper-browser-smoke.cjs
 * Invalid file and both actual picker paths are exercised. No personal data.
 * For pacing, additionally pass WALLPAPER_FPS_TEST=1 and a 60fps WALLPAPER_VIDEO_FILE
 * (for example ffmpeg -f lavfi -i testsrc2=size=480x270:rate=60 -t 7 -c:v libvpx-vp9 /tmp/wallpaper60.webm).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const exact = name => ({name, exact: true});

async function artwork(page, name, marker, palette) {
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
   {name, marker, palette}
  ),
  'base64'
 );
}

const me = {id: 'wallpaper-owner', username: 'test-owner', name: 'Алекс', bio: ''};
const friend = {id: 'wallpaper-friend', username: 'test-friend', name: 'Мира', bio: ''};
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
    if (globalThis.getComputedStyle(image).filter !== 'brightness(0.65) saturate(1)') return false;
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
 if (await desktop.isVisible()) await desktop.click();
 else {
  const compact = page.getByRole('combobox', exact('Выбрать раздел настроек'));
  await compact.click();
  await page.getByRole('option', exact('Внешний вид')).click();
 }
 await page.getByRole('tab', {name: 'Фон', exact: true}).click();
 await page.getByText('Текущий фон', {exact: true}).waitFor();
}
async function openCatalog(page, region, group = false) {
 const trigger = region.getByRole('button', exact('Выбрать фон'));
 await trigger.click();
 const catalog = page.getByRole('dialog', exact('Каталог обоев'));
 await catalog.getByRole('tab', exact('Steam Workshop')).waitFor();
 assert.equal(await catalog.getByRole('button', exact('Открыть каталог')).count(), 0);
 if (group && group.owner === me.id) {
  await catalog.getByText('Для всей группы можно поставить изображение или статичное превью.', {exact: true}).waitFor();
 }
 await page.keyboard.press('Escape');
 await catalog.waitFor({state: 'hidden'});
 await page.waitForFunction(element => element === document.activeElement, await trigger.elementHandle());
}
async function openGroupBackground(page, group) {
 await button(page, group.name).click();
 await button(page, `Меню группы «${group.name}»`).click();
 await page.getByRole('menuitem', exact('Настройки группы')).click();
 const settings = page.getByRole('dialog');
 await settings.getByRole('button', exact('Фон')).click();
 const card = settings.getByRole('region', exact('Текущий фон группы'));
 await card.waitFor();
 assert.equal(await card.count(), 1);
 assert.equal(await settings.getByRole('button', exact('Открыть каталог')).count(), 0);
 assert.equal(
  await settings.getByRole('button', exact('Загрузить общий фон группы')).count(),
  group.owner === me.id ? 1 : 0
 );
 return card;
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
async function openDirect(page) {
 await button(page, 'Личные сообщения').click();
 const dialog = page.locator('[aria-label="Переписки"]').getByRole('button').first();
 await dialog.click();
}
async function testVideoPlaybackControls(page, video) {
 const rate = label => page.getByRole('group', exact('Частота обновления')).getByRole('button', exact(label));
 const pause = () => page.getByRole('switch', exact('Пауза, когда окно не в фокусе'));
 const pauseHidden = () => page.getByRole('switch', exact('Пауза, когда окно свёрнуто'));

 const canvas = () => page.locator('[data-wallpaper-sampled="true"]');
 await openAppearance(page);
 assert.equal(await rate('Авто, как в файле').getAttribute('aria-pressed'), 'true', 'default uses the source video');
 assert.equal(await canvas().count(), 0, 'auto must not copy video frames through canvas');
 await rate('15 кадров/с').click();
 await pause().press('Space');
 await page.evaluate(() => {
  const drawImage = CanvasRenderingContext2D.prototype.drawImage;
  globalThis.wallpaperDraws = 0;
  CanvasRenderingContext2D.prototype.drawImage = function (...args) {
   if (this.canvas.matches('[data-wallpaper-sampled]')) globalThis.wallpaperDraws++;
   return drawImage.apply(this, args);
  };
  Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => true});
  globalThis.dispatchEvent(new Event('focus'));
 });
 await closeDialog(page);
 await page.emulateMedia({reducedMotion: 'no-preference'});
 await canvas().waitFor();
 await page.waitForFunction(() => !document.querySelector('[data-app-background="custom"] video').paused);
 const baseline = await page.evaluate(() => ({
  draws: globalThis.wallpaperDraws,
  time: document.querySelector('[data-app-background="custom"] video').currentTime
 }));
 await page.waitForTimeout(1200);
 const measurement = await page.evaluate(() => ({
  draws: globalThis.wallpaperDraws,
  time: document.querySelector('[data-app-background="custom"] video').currentTime
 }));
 const frames = measurement.draws - baseline.draws;
 assert.ok(frames >= 12 && frames <= 22, `15fps cap drew ${frames} frames in 1.2s`);
 assert.ok(measurement.time - baseline.time > 0.75, 'frame cap must not slow down source video');
 await page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => false});
  globalThis.dispatchEvent(new Event('blur'));
 });
 assert.equal(await video.evaluate(v => v.paused), true);
 const still = await canvas().evaluate(c => c.getContext('2d').getImageData(32, 32, 1, 1).data[3]);
 assert.equal(still, 255, 'the last canvas image stays visible while paused');
 await page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => true});
  globalThis.dispatchEvent(new Event('focus'));
 });
 await page.waitForFunction(() => !document.querySelector('[data-app-background="custom"] video').paused);
 await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', {configurable: true, value: true});
  document.dispatchEvent(new Event('visibilitychange'));
 });
 assert.equal(await video.evaluate(v => v.paused), true);
 await page.evaluate(() => {
  Object.defineProperty(document, 'hidden', {configurable: true, value: false});
  document.dispatchEvent(new Event('visibilitychange'));
 });
 await page.reload();
 await navigate(page, groupB);
 await openAppearance(page);
 assert.equal(await rate('15 кадров/с').getAttribute('aria-pressed'), 'true');
 assert.equal(await pause().getAttribute('aria-checked'), 'true');
 assert.equal(await pauseHidden().getAttribute('aria-checked'), 'true');
 await rate('Авто, как в файле').click();
 assert.equal(await canvas().count(), 0);
 console.log(
  `PASS: native auto, 15fps output (${frames} canvas frames/1.2s), unchanged speed, blur/hidden pause and persistence`
 );
 await closeDialog(page);
 const setWindow = (focused, hidden) =>
  page.evaluate(
   ({focused, hidden}) => {
    Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => focused});
    Object.defineProperty(document, 'hidden', {configurable: true, value: hidden});
    globalThis.dispatchEvent(new Event(focused ? 'focus' : 'blur'));
    document.dispatchEvent(new Event('visibilitychange'));
   },
   {focused, hidden}
  );
 const expectPaused = paused =>
  page.waitForFunction(paused => {
   const video = document.querySelector('[data-app-background="custom"] video');
   return video && video.paused === paused;
  }, paused);
 for (const focusChoice of [false, true]) {
  for (const hiddenChoice of [false, true]) {
   await setWindow(true, false);
   await openAppearance(page);
   if ((await pause().isChecked()) !== focusChoice) await pause().click();
   if ((await pauseHidden().isChecked()) !== hiddenChoice) await pauseHidden().click();
   await closeDialog(page);
   await expectPaused(false);
   await setWindow(false, false);
   await expectPaused(focusChoice);
   await setWindow(true, true);
   await expectPaused(hiddenChoice);
   await setWindow(true, false);
   await expectPaused(false);
  }
 }
 console.log(
  'PASS: all four independent focus/hidden preferences on actual playback; visible on second monitor only pauses by opt-in'
 );
}

async function main() {
 let args = ['--no-sandbox'];
 let executablePath = process.env.CHROME_PATH;
 if (process.env.SPARTICUZ_PATH) {
  const slim = require(process.env.SPARTICUZ_PATH).default || require(process.env.SPARTICUZ_PATH);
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
  page.setDefaultTimeout(7500);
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
  await button(page, groupA.name).waitFor();
  const blue = await artwork(page, 'Общий', '#0000ff', ['#292a68', '#4179a2', '#f7a984']);
  const red = await artwork(page, 'Студия', '#ff0000', ['#233450', '#615271', '#a690b4']);
  const green = await artwork(page, 'Мастерская', '#00ff00', ['#0c463e', '#428471', '#f1b591']);
  await openAppearance(page);
  await openCatalog(page, page.getByRole('region', exact('Текущий фон')));
  await pick(page, 'Выбрать файл', 'nightfall.png', 'image/png', blue);
  await button(page, 'Заменить обои').waitFor();
  await page.getByText('Текущий фон', {exact: true}).scrollIntoViewIfNeeded();
  await page.screenshot({path: path.join(output, 'sombra-wallpaper-settings.png')});
  await closeDialog(page);
  await rendered(page, '0,0,255');

  await openCatalog(page, await openGroupBackground(page, groupA), groupA);
  await pick(page, 'Выбрать личный фон группы', 'violet-sunset.png', 'image/png', red);
  await button(page, 'Заменить личный фон группы').waitFor();
  await closeDialog(page);
  await rendered(page, '255,0,0');
  await page.screenshot({path: path.join(output, 'sombra-wallpaper-group-a.png')});

  await openCatalog(page, await openGroupBackground(page, groupB), groupB);
  await pick(page, 'Выбрать личный фон группы', 'green-hills.png', 'image/png', green);
  await button(page, 'Заменить личный фон группы').waitFor();
  await pick(page, 'Заменить личный фон группы', 'not-image.png', 'image/png', Buffer.from('ordinary invalid input'));
  await page
   .getByRole('alert')
   .filter({hasText: /PNG|Поддерж|файл|формат/})
   .waitFor();
  await closeDialog(page);
  await rendered(page, '0,255,0');
  await page.screenshot({path: path.join(output, 'sombra-wallpaper-group-b.png')});

  await openDirect(page);
  await rendered(page, '0,0,255');
  await navigate(page, groupA);
  await rendered(page, '255,0,0');
  for (let i = 0; i < 3; i++) {
   await navigate(page, groupB);
   await navigate(page, groupA);
  }
  await rendered(page, '255,0,0');
  await page.reload();
  await navigate(page, groupB);
  await rendered(page, '0,255,0');
  await navigate(page, groupA);
  await rendered(page, '255,0,0');
  await openGroupBackground(page, groupA);
  await button(page, 'Использовать фон приложения').click();
  await button(page, 'Выбрать личный фон группы').waitFor();
  await closeDialog(page);
  await rendered(page, '0,0,255');
  await navigate(page, groupB);
  await rendered(page, '0,255,0');
  assert.equal(mutations, 0, 'personal group changes do not write global group artwork');

  if (process.env.WALLPAPER_VIDEO_FILE) {
   await openGroupBackground(page, groupB);
   await pick(
    page,
    'Заменить личный фон группы',
    'local.webm',
    'video/webm',
    await fs.readFile(process.env.WALLPAPER_VIDEO_FILE)
   );
   await page.waitForFunction(() => {
    return Object.keys(localStorage).some(key => {
     if (!key.startsWith('sombra.wallpaper.v1.')) return false;
     return JSON.parse(localStorage.getItem(key))?.asset?.mime === 'video/webm';
    });
   });
   await closeDialog(page);
   const v = page.locator('[data-app-background="custom"] video, [data-group-background] video').first();
   await v.waitFor();
   await page.waitForFunction(() => {
    const v = document.querySelector('[data-app-background="custom"] video, [data-group-background] video');
    return (
     v &&
     v.readyState >= 2 &&
     v.paused &&
     v.muted &&
     v.loop &&
     globalThis.getComputedStyle(v.parentElement).filter === 'brightness(0.65) saturate(1)'
    );
   });
   await navigate(page, groupA);
   await v.waitFor({state: 'detached'});
   await navigate(page, groupB);
   await v.waitFor();
   if (process.env.WALLPAPER_FPS_TEST) await testVideoPlaybackControls(page, v);
  }
  console.log(
   'PASS: real file picker and navigation UI, two independent groups, group→DM→group, fast switch, reload, invalid file, fallback' +
    (process.env.WALLPAPER_VIDEO_FILE ? ', cached reduced-motion WebM' : '')
  );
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
