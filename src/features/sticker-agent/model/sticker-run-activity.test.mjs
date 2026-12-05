import assert from 'node:assert/strict';
import {test} from 'node:test';
import {stickerActivitySteps, stickerRunStatus} from './sticker-run-activity.ts';

test('tool events update in place and keep separate repeated calls', () => {
 const steps = [
  {name: 'generate', status: 'running'},
  {name: 'generate', status: 'done'},
  {name: 'generate', status: 'running'},
  {name: 'generate', status: 'error'},
  {name: 'read', status: 'running'}
 ];
 assert.deepEqual(stickerActivitySteps(steps, true), [
  {id: '0', name: 'generate', status: 'done'},
  {id: '2', name: 'generate', status: 'error'},
  {id: '4', name: 'read', status: 'running'}
 ]);
 assert.equal(stickerActivitySteps(steps, false).at(-1).status, 'interrupted');
});

test('a stopped run, provider refusal and approval keep distinct states', () => {
 assert.equal(stickerRunStatus({status: 'cancelled'}), 'cancelled');
 assert.equal(stickerRunStatus({status: 'answer'}, true), 'error');
 assert.equal(stickerRunStatus({status: 'answer', proposedPrompt: 'Другой вариант'}, true), 'requires-action');
 assert.equal(stickerRunStatus({status: 'review'}), 'complete');
 assert.equal(stickerRunStatus(undefined), undefined);
});
