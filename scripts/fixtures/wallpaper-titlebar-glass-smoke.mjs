/* global document, getComputedStyle */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';

const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
try {
 const page = await browser.newPage({
  colorScheme: 'dark',
  reducedMotion: 'reduce',
  viewport: {width: 1080, height: 720}
 });
 await page.goto(origin + '/scripts/fixtures/wallpaper-titlebar-stats.html');
 await page.waitForFunction(() => document.getElementById('result')?.textContent !== 'Проверка…');
 assert.equal(await page.locator('#result').textContent(), 'OK');
 const trigger = page.getByRole('button', {name: 'Статистика обоев'});
 await trigger.click();
 const panel = page.getByRole('region', {name: 'Статистика обоев'});
 await panel.waitFor();
 const id = await panel.getAttribute('id');
 const shared = radius =>
  page.waitForFunction(
   ({id, radius}) => {
    const details = document.getElementById(id);
    const sidebar = document.querySelector('[data-slot="navigation-sidebar"]');
    if (!details || !sidebar) return false;
    const a = getComputedStyle(details),
     b = getComputedStyle(sidebar);
    return (
     a.backgroundColor === b.backgroundColor &&
     a.backdropFilter === b.backdropFilter &&
     a.backdropFilter.startsWith(`blur(${radius}px)`) &&
     a.pointerEvents === 'none' &&
     details.parentElement === document.body
    );
   },
   {id, radius}
  );
 const slider = page.getByRole('slider', {name: 'Размытие стекла'});
 await slider.press('Home');
 await shared(0);
 await slider.press('End');
 await shared(28);
 await page.getByRole('button', {name: 'Светлая тема', exact: true}).click();
 await page.waitForFunction(() => !document.documentElement.classList.contains('dark'));
 await shared(28);
 await page.keyboard.press('Escape');
 await panel.waitFor({state: 'hidden'});
 console.log('PASS matching sidebar and HUD; live 0→28 px, light/dark, portal, click-through and Escape');
} finally {
 await browser.close();
}
