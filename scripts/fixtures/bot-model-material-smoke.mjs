/* global document, getComputedStyle, window */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium} = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
const origin = process.env.SOMBRA_URL || 'http://127.0.0.1:1420';
const browser = await chromium.launch({executablePath: process.env.CHROME_PATH, args: ['--no-sandbox']});
try {
 const page = await browser.newPage({viewport: {width: 400, height: 800}});
 await page.goto(origin + '/scripts/fixtures/bot-model-material.html');
 const exact = name => ({name, exact: true});
 const dialog = page.getByRole('dialog', exact('Управление ботом'));
 await dialog.getByRole('tab', exact('Модель')).click();
 const model = dialog.getByRole('combobox', exact('Модель'));
 const reason = dialog.getByRole('combobox', exact('Уровень размышления'));
 await model.waitFor();
 const pixels = () => model.evaluate(node => getComputedStyle(node).backgroundColor);
 const dark = await pixels();
 assert.equal(await dialog.locator('.elements-settings').count(), 0);
 assert.equal(await dialog.locator('[data-slot="settings-field"]').count(), 2);
 await page.evaluate(() => document.documentElement.classList.remove('dark'));
 await page.waitForFunction(
  old => getComputedStyle(document.querySelector('[aria-label="Модель"][role="combobox"]')).backgroundColor !== old,
  dark
 );
 assert.equal(
  await model.evaluate(node => !node.matches(':disabled') && node.getBoundingClientRect().right <= window.innerWidth),
  true
 );
 await model.focus();
 await model.press('ArrowDown');
 await page.getByRole('option', exact('gpt-fixture-two')).waitFor();
 await page.keyboard.press('End');
 await page.keyboard.press('Enter');
 assert.match(await model.textContent(), /gpt-fixture-two/);
 await reason.focus();
 await reason.press('Space');
 await page.getByRole('option', exact('Высокий')).waitFor();
 await page.keyboard.press('End');
 await page.keyboard.press('Enter');
 assert.match(await reason.textContent(), /Высокий/);
 const save = dialog.getByRole('button', exact('Сохранить модель и уровень размышления'));
 await save.click();
 await page.waitForFunction(() => window.saved);
 assert.deepEqual(await page.evaluate(() => window.saved), {
  bot: 'bot-fixture',
  model: 'gpt-fixture-two',
  reasoning: 'high',
  revision: 4
 });
 await page
  .getByText('На сервере: gpt-fixture-two · высокий', exact('На сервере: gpt-fixture-two · высокий'))
  .waitFor();
 assert.equal(await save.isDisabled(), true);
 await page.goto(origin + '/scripts/fixtures/bot-model-material.html?no-catalog');
 await dialog.getByRole('tab', exact('Модель')).click();
 const custom = dialog.getByRole('textbox', exact('Идентификатор модели'));
 await custom.fill('invalid!model');
 assert.equal(await custom.getAttribute('aria-invalid'), 'true');
 assert.equal(await save.isDisabled(), true);
 console.log(
  'PASS production Bot Settings dialog, dark/light, narrow layout, keyboard selections, save payload, manual validation'
 );
} finally {
 await browser.close();
}
