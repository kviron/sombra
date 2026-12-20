/* global document, window, FontFace, getComputedStyle, MediaRecorder, HTMLMediaElement */
/* Example: PLAYWRIGHT_PATH=/path/to/playwright CHROME_PATH=/path/to/chromium SOMBRA_URL=http://127.0.0.1:1420 node scripts/fixtures/workshop-catalog-smoke.mjs */
import assert from 'node:assert/strict';
import {mkdir, readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';
const loadModule = createRequire(import.meta.url);
const {chromium} = loadModule(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const output = process.env.WALLPAPER_SCREENSHOTS || '.';
const fixture =
 '<!doctype html><html class="dark" lang="ru"><head><meta charset="utf-8"><title>Sombra · Workshop</title></head><body style="color-scheme:dark"><div id="fixture"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => type => type; window.__vite_plugin_react_preamble_installed__ = true;</script></body></html>';

let executablePath = process.env.CHROME_PATH;
let chromiumArgs = ['--no-sandbox'];
if (process.env.SPARTICUZ_PATH) {
 const mod = loadModule(process.env.SPARTICUZ_PATH);
 const slim = mod.default ?? mod;
 executablePath = await slim.executablePath();
 chromiumArgs = slim.args;
}
const browser = await chromium.launch({executablePath, args: chromiumArgs, headless: true});
try {
 await mkdir(output, {recursive: true});
 const page = await browser.newPage({viewport: {width: 1280, height: 940}});
 page.setDefaultTimeout(7500);
 await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/catalog-fixture') return route.fulfill({body: fixture, contentType: 'text/html'});
  return route.continue();
 });
 await page.addInitScript(() => {
  globalThis.isTauri = true;
  const items = [
   {
    id: '2345678917',
    title: 'Полярная ночь',
    kind: 'video',
    tags: ['Природа', 'Ночь'],
    importKind: 'video',
    previewMime: 'image/png'
   },
   {
    id: '3456789128',
    title: 'Медные дюны',
    kind: 'scene',
    tags: ['Природа', 'Закат'],
    importKind: 'preview',
    previewMime: 'image/png'
   },
   {
    id: '4567891239',
    title: 'Огни города',
    kind: 'image',
    tags: ['Город'],
    importKind: 'image',
    previewMime: 'image/png'
   },
   {
    id: '5678912340',
    title: 'Горный горизонт',
    kind: 'video',
    tags: ['Природа'],
    importKind: 'video',
    previewMime: 'image/png'
   }
  ];
  const sample = id => {
   const c = document.createElement('canvas');
   c.width = 600;
   c.height = 340;
   const ctx = c.getContext('2d');
   const colors =
    id === '3456789128'
     ? ['#3f1730', '#e18865']
     : id === '4567891239'
       ? ['#28264b', '#963852']
       : id === '5678912340'
         ? ['#203f4a', '#94b6ae']
         : ['#101944', '#577d9c'];
   const g = ctx.createLinearGradient(0, 0, c.width, c.height);
   g.addColorStop(0, colors[0]);
   g.addColorStop(1, colors[1]);
   ctx.fillStyle = g;
   ctx.fillRect(0, 0, c.width, c.height);
   ctx.fillStyle = '#ffdeaa';
   ctx.beginPath();
   ctx.arc(435, 100, 46, 0, Math.PI * 2);
   ctx.fill();
   for (let layer = 0; layer < 5; layer++) {
    ctx.beginPath();
    ctx.moveTo(0, c.height);
    for (let x = 0; x <= c.width; x += 3)
     ctx.lineTo(x, 195 + layer * 23 + 31 * Math.cos(x / (65 + layer * 7) + layer) + 15 * Math.sin(x / 35 + layer));
    ctx.lineTo(c.width, c.height);
    ctx.closePath();
    ctx.fillStyle = 'rgba(12,21,35,' + (0.35 + 0.1 * layer) + ')';
    ctx.fill();
   }
   const bytes = new Uint8Array([...atob(c.toDataURL().split(',')[1])].map(char => char.charCodeAt(0)));
   return bytes.buffer;
  };
  const files = [
   {id: 'Янтарь.png', title: 'Янтарь.png', kind: 'image', tags: [], importKind: 'image', previewMime: 'image/png'}
  ];
  const capture = async () => {
   const canvas = document.createElement('canvas');
   canvas.width = 320;
   canvas.height = 180;
   const ctx = canvas.getContext('2d');
   const stream = canvas.captureStream(12);
   const recorder = new MediaRecorder(stream, {mimeType: 'video/webm;codecs=vp8'});
   const chunks = [];
   const finished = new Promise((resolve, reject) => {
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.onerror = reject;
    recorder.onstop = () => resolve(new Blob(chunks, {type: 'video/webm'}).arrayBuffer());
   });
   recorder.start();
   ctx.fillStyle = '#22bc87';
   ctx.fillRect(0, 0, canvas.width, canvas.height);
   await new Promise(resolve => setTimeout(resolve, 220));
   recorder.stop();
   stream.getTracks().forEach(track => track.stop());
   return finished;
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
   sessionStorage.setItem('test-media-play', 'yes');
   return play.apply(this, args);
  };
  const library = () => ({
   folder: localStorage.getItem('test-library') || 'wallpaper-library',
   items: sessionStorage.getItem('test-library-extra')
    ? [...files, {...files[0], id: 'Лазурь.png', title: 'Лазурь.png'}]
    : files,
   limited: false
  });
  const workshop = () => ({
   folder: 'uploads',
   items: sessionStorage.getItem('test-workshop-downloaded')
    ? [
       ...items,
       {...items[0], id: '9007199254740993', title: 'Тестовая карточка Steam', kind: 'video', importKind: 'video'}
      ]
    : items,
   limited: false
  });
  window.__TAURI_INTERNALS__ = {
   invoke: async (cmd, args) => {
    if (cmd === 'open_steam_workshop_item') {
     sessionStorage.setItem('test-opened-steam-item', args.id);
     return;
    }
    if (cmd === 'import_wallpaper') {
     await new Promise(resolve => {
      globalThis.completeWallpaperImport = resolve;
     });
     return {id: 'b'.repeat(32), mime: 'video/webm', source: 'desktop'};
    }
    if (cmd === 'import_workshop_wallpaper') {
     if (!sessionStorage.getItem('test-project-ok')) throw new Error('Тест: не удалось открыть проект');
     return {id: 'c'.repeat(32), mime: 'image/png', source: 'desktop'};
    }
    if (cmd === 'read_wallpaper') {
     if (args.id === 'b'.repeat(32)) return await capture();
     return sample(args.id);
    }
    if (cmd === 'remove_wallpaper') return;
    if (cmd === 'prune_wallpapers') {
     sessionStorage.setItem('test-prune-keep', JSON.stringify(args.keep));
     return 0;
    }
    if (cmd === 'read_wallpaper_catalog')
     return args.library ? library() : sessionStorage.getItem('test-workshop-folder') ? workshop() : null;
    if (cmd === 'pick_wallpaper_catalog') {
     if (!args.library) {
      sessionStorage.setItem('test-workshop-folder', 'yes');
      return workshop();
     }
     localStorage.setItem('test-library', '\\\\?\\C:\\Custom album');
     return library();
    }
    if (cmd === 'forget_wallpaper_catalog') {
     if (args.library) localStorage.removeItem('test-library');
     return;
    }
    if (cmd === 'open_wallpaper_library') {
     sessionStorage.setItem('test-library-open', library().folder);
     return;
    }
    if (cmd === 'preview_wallpaper_catalog') return args.live ? capture() : sample(args.id);
    if (cmd === 'import_wallpaper_catalog') {
     if (!args.library) {
      if (!workshop().items.some(item => item.id === args.id && item.importKind))
       throw new Error('В тестовой папке нет читаемого проекта');
      sessionStorage.setItem('test-last-installed-workshop', args.id);
     }
     return {id: 'a'.repeat(32), mime: args.library ? 'image/png' : 'video/mp4', source: 'desktop'};
    }
    if (cmd === 'remote_api' && args.request.op === 'steam_workshop_search') {
     const configured = sessionStorage.getItem('test-workshop-offline') !== '1';
     const legacy = sessionStorage.getItem('test-workshop-legacy') === '1';
     if (args.request.status_only) return {configured, ...(!legacy && {catalogFilters: true}), items: []};
     sessionStorage.setItem('test-workshop-query', JSON.stringify(args.request));
     const entries = [
      {id: '9007199254740993', title: 'Тестовая карточка Steam', kind: 'video', tags: ['Web'], previewUrl: null},
      {id: '2345678917', title: 'Локальная карточка Steam', kind: 'video', tags: ['Video'], previewUrl: null},
      {id: '9999999999', title: 'Онлайн-сцена', kind: 'scene', tags: ['Scene'], previewUrl: null},
      {id: '7777777777', title: 'Картинка с независимым превью', kind: 'image', tags: ['Video'], previewUrl: null}
     ];
     return {
      configured,
      ...(!legacy && {catalogFilters: true}),
      items: args.request.cursor
       ? [{id: '8888888888', title: 'Звёздная сцена', kind: 'scene', tags: ['Scene'], previewUrl: null}]
       : entries.filter(item => !args.request.kind || item.kind === args.request.kind),
      nextCursor: args.request.kind === 'scene' && !args.request.cursor ? 'dGVzdA==' : undefined
     };
    }
    throw new Error('Unexpected mocked command: ' + cmd);
   }
  };
 });
 await page.goto(origin + '/catalog-fixture');
 const inter = (
  await readFile(
   new URL('../../node_modules/@fontsource-variable/inter/files/inter-cyrillic-wght-normal.woff2', import.meta.url)
  )
 ).toString('base64');
 const latin = (
  await readFile(
   new URL('../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url)
  )
 ).toString('base64');
 await page.evaluate(
  async ({inter, latin}) => {
   for (const [data, unicodeRange] of [
    [inter, 'U+0400-052F'],
    [latin, 'U+0000-024F']
   ]) {
    const font = await new FontFace('Fixture Inter', 'url(data:font/woff2;base64,' + data + ')', {
     unicodeRange,
     weight: '100 900'
    }).load();
    document.fonts.add(font);
   }
   document.documentElement.style.setProperty('--app-font-sans', 'Fixture Inter, sans-serif');
   const reactModule = await import('/node_modules/.vite/deps/react.js');
   const React = reactModule.default ?? reactModule;
   const reactDom = await import('/node_modules/.vite/deps/react-dom_client.js');
   const {createRoot} = reactDom.default ?? reactDom;
   const {WorkshopCatalog} = await import('/src/entities/wallpaper/ui/workshop-catalog.tsx');
   const {WallpaperLibrary} = await import('/src/entities/wallpaper/ui/wallpaper-library.tsx');
   const {WallpaperSettings} = await import('/src/entities/wallpaper/ui/wallpaper-settings.tsx');
   const {WallpaperPlaybackSettings} =
    await import('/src/app/providers/ThemeProvider/ui/WallpaperPlaybackSettings.tsx');
   const {useWallpaperPlayback} = await import('/src/app/providers/ThemeProvider/lib/wallpaper-playback.ts');
   const {WallpaperLayer} = await import('/src/entities/wallpaper/ui/wallpaper-layer.tsx');
   const {TooltipProvider} = await import('/src/shared/ui/tooltip.tsx');
   await import('/src/app/styles/index.css?import');
   const h = React.createElement;
   function PlaybackProbe() {
    const playback = useWallpaperPlayback();
    const filter = 'brightness(' + playback.brightness + '%) saturate(' + playback.saturation + '%)';
    const blob = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    return h(
     'div',
     {hidden: true},
     h(WallpaperLayer, {url: blob, mime: 'image/gif', source: 'app', filter, onError() {}})
    );
   }
   createRoot(document.getElementById('fixture')).render(
    h(
     TooltipProvider,
     null,
     h(
      'main',
      {
       className: 'mx-auto mt-10 grid gap-4 rounded-xl border p-5',
       style: {
        width: 940,
        maxWidth: '94vw',
        margin: '40px auto',
        padding: 20,
        background: 'linear-gradient(142deg, #391e32, #142331 65%, #301f29)'
       }
      },
      h('h1', {className: 'text-lg font-semibold'}, 'Внешний вид'),
      h(WallpaperLibrary, {scope: 'app'}),
      h(WallpaperSettings, {scope: 'app', fallbackLabel: 'Встроенный фон Sombra'}),
      h(WallpaperPlaybackSettings),
      h(PlaybackProbe),
      h(WorkshopCatalog, {
       scope: 'app',
       onShare: file =>
        Promise.resolve(sessionStorage.setItem('test-shared-wallpaper', JSON.stringify([file.name, file.type])))
      })
     )
    )
   );
  },
  {inter, latin}
 );
 const device = page.getByRole('region', {name: 'Текущий фон'});
 await device.getByText('Встроенный фон Sombra', {exact: true}).waitFor();
 const chooseFile = device.getByRole('button', {name: 'Выбрать файл'});
 const replaceFile = device.getByRole('button', {name: 'Заменить обои'});
 const project = device.getByRole('button', {name: 'Импорт одного проекта'});
 const clearCache = device.getByRole('button', {name: 'Очистить кэш'});
 const reset = device.getByRole('button', {name: 'Сбросить обои'});
 assert.equal(await device.getByText(/Выбрано:|локально|локальном кэше|PNG, JPEG/).count(), 0);
 assert.equal(await project.innerText(), '');
 assert.equal(await clearCache.innerText(), '');
 await chooseFile.click();
 await device.getByRole('status', {name: ''}).filter({hasText: 'Обработка обоев…'}).waitFor();
 assert(await project.isDisabled(), 'other actions are held during import');
 await page.evaluate(() => globalThis.completeWallpaperImport());
 await device.getByText('Видео', {exact: true}).waitFor();
 await replaceFile.waitFor();
 const thumb = device.locator('img');
 await thumb.waitFor();
 await page.waitForFunction(image => image.naturalWidth === 160, await thumb.elementHandle());
 assert.equal(await device.locator('video').count(), 0, 'only a still frame is shown');
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-media-play')), null);
 assert.equal(await reset.innerText(), '');
 await page.setViewportSize({width: 350, height: 900});
 const deviceFits = await device.evaluate(el => el.scrollWidth <= el.clientWidth + 1);
 assert(deviceFits, 'device controls wrap without scrolling');
 await device.screenshot({path: path.join(output, 'sombra-device-wallpaper-narrow.png')});
 await page.setViewportSize({width: 1280, height: 940});
 await device.screenshot({path: path.join(output, 'sombra-device-wallpaper.png')});
 await project.hover();
 await page.getByRole('tooltip', {name: 'Импорт одного проекта'}).waitFor();
 await project.click();
 await device.getByRole('alert').getByText('Тест: не удалось открыть проект').waitFor();
 await device.getByText('Видео', {exact: true}).waitFor();
 const videoThumb = await thumb.getAttribute('src');
 await page.evaluate(() => sessionStorage.setItem('test-project-ok', 'yes'));
 await project.click();
 await device.getByText('Изображение', {exact: true}).waitFor();
 await thumb.waitFor();
 assert.notEqual(await thumb.getAttribute('src'), videoThumb, 'replacement thumbnail uses the new image');
 assert.equal(await device.getByRole('alert').count(), 0);
 await page.mouse.move(0, 0);
 await replaceFile.focus();
 await page.keyboard.press('Tab');
 assert(await project.evaluate(el => el === document.activeElement));
 await page.getByRole('tooltip', {name: 'Импорт одного проекта'}).waitFor();
 await page.keyboard.press('Tab');
 assert(await reset.evaluate(el => el === document.activeElement));
 await page.keyboard.press('Tab');
 assert(await clearCache.evaluate(el => el === document.activeElement));
 const consent = page.getByRole('alertdialog', {name: 'Подтвердите действие'});
 await reset.click();
 await consent.getByText('Сбросить выбранные обои?').waitFor();
 await consent.getByRole('button', {name: 'Отмена'}).click();
 await device.getByText('Изображение', {exact: true}).waitFor();
 await clearCache.click();
 await consent.getByText(/Очистить кэш обоев/).waitFor();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await device.getByRole('status').getByText('Неиспользуемых файлов старше суток нет.').waitFor();
 assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('test-prune-keep'))), ['c'.repeat(32)]);
 await reset.click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await chooseFile.waitFor();
 assert.equal(await reset.count(), 0);
 assert.equal(await device.getByText(/Выбрано:|локально|локальном кэше|PNG, JPEG/).count(), 0);
 const library = page.getByRole('region', {name: 'Мои обои'});
 const folderPath = library.getByRole('textbox', {name: 'Путь к папке с обоями'});
 await page.waitForFunction(
  () => document.querySelector('[aria-label="Путь к папке с обоями"]')?.value === 'wallpaper-library'
 );
 assert.equal(await folderPath.getAttribute('readonly'), '');
 assert.equal(await library.getByText('Steam не нужен', {exact: false}).count(), 0);
 const pickFolder = library.getByRole('button', {name: 'Выбрать папку с обоями'});
 const openFolder = library.getByRole('button', {name: 'Открыть папку'});
 const refreshFolder = library.getByRole('button', {name: 'Обновить список обоев'});
 const resetFolder = library.getByRole('button', {name: 'Вернуть стандартную папку'});
 for (const control of [pickFolder, openFolder, refreshFolder, resetFolder]) {
  assert.equal((await control.innerText()).trim(), '');
  assert.equal(await control.locator('svg').count(), 1);
 }
 await pickFolder.hover();
 await page.getByRole('tooltip', {name: 'Выбрать папку с обоями'}).waitFor();
 await pickFolder.click();
 await page.waitForFunction(
  () => document.querySelector('[aria-label="Путь к папке с обоями"]')?.value === 'C:\\Custom album'
 );
 assert.equal(await folderPath.getAttribute('title'), 'C:\\Custom album');
 await openFolder.click();
 await page.waitForFunction(() => sessionStorage.getItem('test-library-open') === '\\\\?\\C:\\Custom album');
 await library.getByRole('button', {name: 'Посмотреть обои: Янтарь.png'}).click();
 const localPreview = page.getByRole('dialog', {name: 'Янтарь.png'});
 await localPreview.locator('img').waitFor();
 await localPreview.getByRole('button', {name: 'Закрыть превью'}).click();
 await library.getByRole('button', {name: 'Применить'}).click();
 await library.getByText('Установлены обои: Янтарь.png.', {exact: true}).waitFor();
 await page.evaluate(() => sessionStorage.setItem('test-library-extra', '1'));
 assert.equal(await library.getByText('Лазурь.png', {exact: true}).count(), 0);
 await refreshFolder.click();
 await library.getByText('Лазурь.png', {exact: true}).waitFor();
 await folderPath.focus();
 await page.keyboard.press('Tab');
 await page.getByRole('tooltip', {name: 'Выбрать папку с обоями'}).waitFor();
 await resetFolder.hover();
 await page.getByRole('tooltip', {name: 'Сбросить настройку'}).waitFor();
 await resetFolder.click();
 await page.waitForFunction(
  () => document.querySelector('[aria-label="Путь к папке с обоями"]')?.value === 'wallpaper-library'
 );
 assert.match(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), /image\/png/);
 const colorCard = page.getByRole('region', {name: 'Цвет обоев'});
 const playbackCard = page.getByRole('region', {name: 'Воспроизведение видеообоев'});
 assert(await colorCard.isVisible());
 assert(await playbackCard.isVisible());
 const brightness = colorCard.getByRole('slider', {name: 'Яркость фона'});
 const saturation = colorCard.getByRole('slider', {name: 'Насыщенность фона'});
 assert.equal(await brightness.getAttribute('aria-valuetext'), '65%');
 assert.equal(await saturation.getAttribute('aria-valuetext'), '100%');
 await page.evaluate(() => {
  const key = 'sombra.wallpaper.playback.v1';
  localStorage.setItem(key, JSON.stringify({brightness: 90}));
  window.dispatchEvent(new window.StorageEvent('storage', {key}));
 });
 await page.getByRole('slider', {name: 'Яркость фона'}).and(page.locator('[aria-valuetext="90%"]')).waitFor();
 const fps = playbackCard.getByRole('group', {name: 'Частота обновления'});
 const auto = fps.getByRole('button', {name: 'Авто, как в файле'});
 const limit = fps.getByRole('button', {name: '15 кадров/с'});
 assert.equal(await auto.getAttribute('aria-pressed'), 'true');
 await limit.press('Space');
 const pause = playbackCard.getByRole('switch', {name: 'Пауза, когда окно не в фокусе'});
 const pauseHidden = playbackCard.getByRole('switch', {name: 'Пауза, когда окно свёрнуто'});
 assert.equal(await pause.getAttribute('aria-checked'), 'false');
 assert.equal(await pauseHidden.getAttribute('aria-checked'), 'true');
 for (const control of [pause, pauseHidden]) {
  assert.equal(await control.evaluate(el => !!el.closest('[data-slot="settings-field-control"]')), true);
  assert.equal(
   await control.evaluate(el => !!el.closest('[data-slot="settings-field"]')?.querySelector('[aria-describedby]')),
   true
  );
 }
 await pause.press('Space');
 await pauseHidden.press('Space');
 assert.equal(await pause.getAttribute('aria-checked'), 'true');
 assert.equal(await pauseHidden.getAttribute('aria-checked'), 'false');
 await pauseHidden.press('Space');
 assert.equal(await limit.getAttribute('aria-pressed'), 'true');
 assert.equal(await brightness.getAttribute('data-slot'), 'slider-thumb');
 assert.equal(await saturation.getAttribute('data-slot'), 'slider-thumb');
 await brightness.focus();
 await brightness.press('End');
 await saturation.focus();
 await saturation.press('Home');
 await page.waitForFunction(
  () =>
   getComputedStyle(document.querySelector('[data-wallpaper-source="app"] img')).filter ===
   'brightness(1.5) saturate(0)'
 );
 assert.deepEqual(
  await page.evaluate(() => {
   const {brightness, saturation} = JSON.parse(localStorage.getItem('sombra.wallpaper.playback.v1'));
   return {brightness, saturation};
  }),
  {brightness: 150, saturation: 0}
 );
 await page.getByRole('button', {name: 'Сбросить цвет обоев'}).click();
 assert.equal(await limit.getAttribute('aria-pressed'), 'true', 'color reset preserves playback');
 assert.equal(await pause.getAttribute('aria-checked'), 'true', 'color reset preserves pause');
 await page.waitForFunction(
  () =>
   getComputedStyle(document.querySelector('[data-wallpaper-source="app"] img')).filter ===
   'brightness(0.65) saturate(1)'
 );
 await page.screenshot({path: path.join(output, 'sombra-library-playback.png'), fullPage: true});
 await page.setViewportSize({width: 350, height: 900});
 await page.evaluate(() =>
  localStorage.setItem('test-library', 'C:/Sombra Test/Wallpaper collections/A deliberately long source folder')
 );
 await refreshFolder.click();
 await page.waitForFunction(() =>
  document.querySelector('[aria-label="Путь к папке с обоями"]')?.value.includes('A deliberately long source folder')
 );
 const controlBoxes = await Promise.all(
  [folderPath, pickFolder, openFolder, refreshFolder].map(control => control.boundingBox())
 );
 assert.ok(controlBoxes.every(box => box && box.y === controlBoxes[0].y));
 assert.ok(controlBoxes.every(box => box && box.x >= 0 && box.x + box.width <= 350));
 assert.ok((await resetFolder.boundingBox()).y < controlBoxes[0].y);
 await library.screenshot({path: path.join(output, 'sombra-library-compact-narrow.png')});
 await page.setViewportSize({width: 1280, height: 940});
 await page.getByRole('button', {name: 'Открыть каталог'}).click();
 await page.getByRole('button', {name: 'Выбрать папку Workshop или DSH'}).click();
 const first = page.getByText('Полярная ночь', {exact: true});
 await first.waitFor({state: 'attached'});
 await first.scrollIntoViewIfNeeded();
 await page.locator('li img').first().waitFor();
 await page.waitForFunction(() =>
  [...document.querySelectorAll('li img')].every(img => img.complete && img.naturalWidth === 600)
 );
 const catalogRegion = page.getByRole('region', {name: 'Каталог обоев Wallpaper Engine'});
 const sourceTabs = catalogRegion.getByRole('tablist', {name: 'Источник обоев'});
 const installedTab = sourceTabs.getByRole('tab', {name: 'Установленные', exact: true});
 const favoriteTab = sourceTabs.getByRole('tab', {name: 'Избранное', exact: true});
 const assertTabMaterial = async () => {
  assert.equal(await sourceTabs.getAttribute('data-variant'), 'line');
  for (const candidate of [sourceTabs, installedTab, favoriteTab])
   assert.equal(await candidate.evaluate(element => getComputedStyle(element).backgroundColor), 'rgba(0, 0, 0, 0)');
 };
 await assertTabMaterial();
 await page.evaluate(() => document.documentElement.classList.remove('dark'));
 await assertTabMaterial();
 await page.setViewportSize({width: 355, height: 900});
 await installedTab.focus();
 await page.keyboard.press('End');
 await page.waitForFunction(
  element => element.getAttribute('aria-selected') === 'true',
  await favoriteTab.elementHandle()
 );
 assert(
  await sourceTabs.evaluate(element => {
   const toolbar = element.closest('[data-slot="workshop-toolbar"]').getBoundingClientRect();
   return [...element.querySelectorAll('[role=tab]')].every(tab => {
    const bounds = tab.getBoundingClientRect();
    return bounds.left >= toolbar.left && bounds.right <= toolbar.right;
   });
  }),
  'every source tab remains within the narrow toolbar'
 );
 await page.keyboard.press('Home');
 await page.waitForFunction(
  () => document.querySelector('[data-slot="tabs-trigger"][aria-selected="true"]')?.textContent === 'Установленные'
 );
 await page.setViewportSize({width: 1280, height: 940});
 await page.evaluate(() => document.documentElement.classList.add('dark'));
 const workshopGrid = catalogRegion.locator('[data-workshop-grid]:visible');
 const columns = catalogRegion.getByRole('button', {name: 'Колонки каталога'});
 const gridColumns = async () =>
  (await workshopGrid.evaluate(el => getComputedStyle(el).gridTemplateColumns)).split(' ').length;
 assert.equal(await gridColumns(), 4);
 await columns.press('ArrowDown');
 await page.getByRole('menuitemradio', {name: '3 колонки'}).press('Enter');
 assert.equal(await gridColumns(), 3);
 await columns.click();
 await page.getByRole('menuitemradio', {name: '4 колонки'}).click();
 assert.equal(await gridColumns(), 4);
 assert.equal(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.catalog.columns.v1')), '4');
 await page.setViewportSize({width: 485, height: 900});
 assert.equal(await gridColumns(), 2);
 assert(await workshopGrid.evaluate(el => el.scrollWidth <= el.clientWidth));
 await page.setViewportSize({width: 355, height: 900});
 assert.equal(await gridColumns(), 1);
 await page.setViewportSize({width: 1280, height: 940});
 const installedCard = catalogRegion.getByRole('listitem').filter({hasText: 'Полярная ночь'});
 const preview = installedCard.getByRole('button', {name: 'Посмотреть обои: Полярная ночь'});
 const eyeOpacity = expected =>
  page.waitForFunction(expected => {
   const eye = document.querySelector('[aria-label="Посмотреть обои: Полярная ночь"]');
   return eye && getComputedStyle(eye).opacity === expected;
  }, expected);
 await page.getByRole('button', {name: 'Открыть поиск обоев'}).click();
 await page.getByRole('searchbox', {name: 'Поиск обоев'}).focus();
 await page.mouse.move(0, 0);
 await eyeOpacity('0');
 await installedCard.hover({position: {x: 30, y: 55}});
 await eyeOpacity('1');
 await page.screenshot({path: path.join(output, 'sombra-workshop-installed.png'), fullPage: true});
 await preview.focus();
 await page.mouse.move(0, 0);
 await eyeOpacity('1');
 const emulation = await page.context().newCDPSession(page);
 await emulation.send('Emulation.setTouchEmulationEnabled', {enabled: true, maxTouchPoints: 1});
 await page.getByRole('searchbox', {name: 'Поиск обоев'}).focus();
 await page.waitForFunction(() => window.matchMedia('(hover: none)').matches);
 await eyeOpacity('1');
 await emulation.send('Emulation.setTouchEmulationEnabled', {enabled: false});
 await emulation.detach();
 await preview.focus();
 await preview.press('Enter');
 const previewDialog = page.getByRole('dialog', {name: 'Полярная ночь'});
 await previewDialog.waitFor();
 await previewDialog.locator('[data-workshop-video-preview]').waitFor();
 assert.match(
  await page
   .locator('.sombra-modal-overlay:visible')
   .last()
   .evaluate(el => getComputedStyle(el, '::before').backdropFilter),
  /blur\(/,
  'Wallpaper preview uses the shared backdrop'
 );
 await page.screenshot({path: path.join(output, 'sombra-workshop-preview.png')});
 await previewDialog.getByRole('button', {name: 'Закрыть превью'}).click();
 await previewDialog.waitFor({state: 'hidden'});
 await page.waitForFunction(
  () => document.activeElement?.getAttribute('aria-label') === 'Посмотреть обои: Полярная ночь'
 );
 const shareCard = page.getByRole('listitem').filter({hasText: 'Медные дюны'});
 const sharePreview = shareCard.getByRole('button', {name: 'Установить превью для группы'});
 await shareCard.hover();
 await sharePreview.click();
 await consent.getByText(/заменит общий фон группы/).waitFor();
 await consent.getByRole('button', {name: 'Отмена'}).click();
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-shared-wallpaper')), null);
 await sharePreview.click();
 await consent.getByRole('button', {name: 'Подтвердить'}).click();
 await page.getByText('Общий фон группы обновлён.', {exact: true}).waitFor();
 assert.deepEqual(JSON.parse(await page.evaluate(() => sessionStorage.getItem('test-shared-wallpaper'))), [
  'Медные дюны',
  'image/png'
 ]);
 await page.getByRole('searchbox', {name: 'Поиск обоев'}).fill('закат');
 await page.getByText('Медные дюны', {exact: true}).waitFor();
 await page.getByText('Полярная ночь', {exact: true}).waitFor({state: 'detached'});
 await page.getByRole('searchbox', {name: 'Поиск обоев'}).fill('');
 const favorite = installedCard.getByRole('button', {name: 'Избранное: Полярная ночь'});
 await favorite.press('Space');
 await page.getByRole('tab', {name: 'Избранное', exact: true}).click();
 assert.equal(
  await page.getByRole('region', {name: 'Каталог обоев Wallpaper Engine'}).getByRole('listitem').count(),
  1
 );
 await catalogRegion.getByRole('listitem').filter({hasText: 'Полярная ночь'}).click();
 await page.getByText('Установлены обои: Полярная ночь.', {exact: true}).waitFor();
 assert.match(await page.evaluate(() => localStorage.getItem('sombra.wallpaper.v1.app')), /video\/mp4/);
 await page.getByRole('tab', {name: 'Steam Workshop', exact: true}).click();
 await page.getByRole('button', {name: 'Открыть поиск обоев'}).click();
 await page.getByRole('searchbox', {name: 'Поиск в Steam Workshop'}).fill('сияние');
 const downloadable = catalogRegion.getByRole('listitem').filter({hasText: 'Тестовая карточка Steam'});
 const steam = downloadable.getByRole('link', {name: 'Скачать через Steam'});
 await steam.waitFor();
 await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('test-workshop-query') || '{}').query === 'сияние');
 assert.match(await steam.getAttribute('href'), /id=9007199254740993$/);
 assert.equal(await downloadable.getByRole('button', {name: /Установить/}).count(), 0);
 await downloadable.click();
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-opened-steam-item')), null);
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-last-installed-workshop')), '2345678917');
 await steam.focus();
 await page.mouse.move(0, 0);
 assert(await steam.evaluate(el => el === document.activeElement));
 assert.equal(await steam.evaluate(el => getComputedStyle(el.parentElement).opacity), '1');
 await downloadable.screenshot({path: path.join(output, 'sombra-workshop-download-action.png')});
 await steam.press('Enter');
 await catalogRegion.getByText('В Steam нажми «Подписаться»', {exact: false}).waitFor();
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-opened-steam-item')), '9007199254740993');
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-last-installed-workshop')), '2345678917');
 const verifyFiles = catalogRegion.getByRole('button', {name: 'Проверить загрузки'});
 await verifyFiles.click();
 await steam.waitFor();
 assert.equal(await downloadable.getByRole('button', {name: /Установить/}).count(), 0);
 await page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => false});
  window.dispatchEvent(new Event('blur'));
  sessionStorage.setItem('test-workshop-downloaded', 'yes');
 });
 await steam.waitFor();
 assert.equal(await downloadable.getByRole('button', {name: /Установить/}).count(), 0);
 await page.evaluate(() => {
  Object.defineProperty(document, 'hasFocus', {configurable: true, value: () => true});
  window.dispatchEvent(new Event('focus'));
 });
 await downloadable.getByRole('button', {name: 'Установить фон', exact: true}).waitFor();
 assert.equal(await steam.count(), 0);
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-last-installed-workshop')), '2345678917');
 await downloadable.click();
 await page.getByText('Установлены обои: Тестовая карточка Steam.', {exact: true}).waitFor();
 assert.equal(await page.evaluate(() => sessionStorage.getItem('test-last-installed-workshop')), '9007199254740993');
 const localCard = catalogRegion.getByRole('listitem').filter({hasText: 'Полярная ночь'});
 await localCard.getByRole('button', {name: 'Установить: Полярная ночь', exact: true}).press('Enter');
 await page.getByText('Установлены обои: Полярная ночь.', {exact: true}).waitFor();
 const picture = catalogRegion.getByRole('listitem').filter({hasText: 'Картинка с независимым превью'});
 assert.equal(await picture.getByText('Картинка', {exact: true}).count(), 1);
 await page.getByRole('button', {name: 'Сортировка Steam'}).click();
 const newOption = page.getByRole('menuitemradio', {name: 'Недавно обновлены'});
 await newOption.hover();
 await page.waitForTimeout(500);
 assert.equal(await page.getByRole('tooltip', {name: 'Недавно обновлены'}).count(), 0);
 await newOption.click();
 await page.getByRole('button', {name: 'Тип обоев Steam'}).click();
 await page.getByRole('menuitemradio', {name: 'Сцены'}).click();
 await page.waitForFunction(() => {
  const request = JSON.parse(sessionStorage.getItem('test-workshop-query') || '{}');
  return request.sort === 'updated' && request.kind === 'scene';
 });
 await page.getByText('Онлайн-сцена', {exact: true}).waitFor();
 assert.equal(await page.getByText('Тестовая карточка Steam', {exact: true}).count(), 0);
 await page.getByRole('button', {name: 'Показать ещё'}).click();
 await page.getByText('Звёздная сцена', {exact: true}).waitFor();
 assert.equal(await page.getByText('Онлайн-сцена', {exact: true}).count(), 1);
 await page.evaluate(() => sessionStorage.setItem('test-workshop-legacy', '1'));
 await page.getByRole('tab', {name: 'Установленные', exact: true}).click();
 await page.getByRole('tab', {name: 'Steam Workshop', exact: true}).click();
 await page.getByText('Тестовая карточка Steam', {exact: true}).waitFor();
 assert.equal(await page.getByRole('button', {name: 'Сортировка Steam'}).count(), 0);
 assert.equal(await page.getByRole('button', {name: 'Тип обоев Steam'}).count(), 0);
 const legacySearch = page.getByRole('searchbox', {name: 'Поиск в Steam Workshop'});
 if (!(await legacySearch.isVisible())) await page.getByRole('button', {name: 'Открыть поиск обоев'}).click();
 await legacySearch.fill('старый сервер');
 await page.waitForFunction(() => {
  const request = JSON.parse(sessionStorage.getItem('test-workshop-query') || '{}');
  return request.query === 'старый сервер' && !('kind' in request) && !('sort' in request) && !('cursor' in request);
 });
 await page.evaluate(() => sessionStorage.setItem('test-workshop-offline', '1'));
 await page.getByRole('tab', {name: 'Установленные', exact: true}).click();
 await page.getByText('Полярная ночь', {exact: true}).waitFor();
 await page.getByRole('tab', {name: 'Steam Workshop', exact: true}).click();
 await page.getByText('Онлайн-каталог выключен.', {exact: false}).waitFor();
 await page.getByRole('tab', {name: 'Избранное', exact: true}).click();
 await page.getByText('Полярная ночь', {exact: true}).waitFor();
 console.log(
  'PASS library, wallpaper settings, catalog 3/4 columns and narrow layouts, mouse/keyboard/touch actions, separate preview, Steam handoff/foreground scan/manual install, filters and offline behavior (mock IPC).'
 );
} finally {
 await browser.close();
}
