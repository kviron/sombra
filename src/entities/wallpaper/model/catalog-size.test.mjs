import test from 'node:test';
import assert from 'node:assert/strict';
import {workshopDownloadTip, workshopSize} from './catalog.ts';

test('Workshop tips show only a known published file size', () => {
 assert.equal(workshopDownloadTip('Скачать', 208377344), 'Скачать · файл Workshop 198,72 МиБ');
 assert.equal(workshopDownloadTip('Steam', 1024), 'Steam · файл Workshop 1 КиБ');
 for (const invalid of [0, -1, 0.1, NaN, Number.MAX_SAFE_INTEGER + 1, '5000', undefined]) {
  assert.equal(workshopSize(invalid), undefined);
  assert.equal(workshopDownloadTip('Скачать', invalid), 'Скачать');
 }
});
