import assert from 'node:assert/strict';
import test from 'node:test';
import {workshopApplyFailureDetail} from './workshop-apply-errors.ts';

test('Apply toast admits fixed reasons only, never raw native errors or paths', () => {
 const detail = 'Сцена недоступна или её пакет не поддерживается.';
 assert.equal(workshopApplyFailureDetail(detail), detail);
 assert.equal(workshopApplyFailureDetail(new Error(detail)), detail);
 for (const reason of [detail + ' path', new Error('native helper failure'), {message: detail}, 1, undefined]) {
  assert.equal(workshopApplyFailureDetail(reason), undefined);
 }
});

test('Reports bounded Web package and native renderer failures separately', () => {
 for (const detail of [
  'Не удалось прочитать локальный HTML/CSS-проект.',
  'Веб-проект содержит изображение, которое не удалось загрузить в изолированный рендерер.',
  'Изолированный рендерер JavaScript-обоев недоступен. Можно выбрать статичное превью.'
 ]) {
  assert.equal(workshopApplyFailureDetail(new Error(detail)), detail);
  assert.equal(workshopApplyFailureDetail(detail + ' /workshop/asset'), undefined);
 }
});
