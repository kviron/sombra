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
