import test from 'node:test';
import assert from 'node:assert/strict';
import {applyWorkshopProgress, assignTransferState, transferActive} from './workshop-transfer-state.ts';

test('Workshop ignores progress after cancel, completion, or auth-reset, and a previous attempt never claims a new card', () => {
 const transfer = {attempt: 'a', item: {id: '1'}, state: {phase: 'preparing'}};
 const progress = {state: 'downloading', percent: 42};
 assert.deepEqual(applyWorkshopProgress(transfer, 'a', progress).state, {phase: 'downloading', percent: 42});
 assert.equal(applyWorkshopProgress(transfer, 'b', progress), transfer);
 const warning = applyWorkshopProgress(transfer, 'a', {state: 'sessionNotSaved'});
 assert.equal(warning.sessionNotSaved, true);
 assert.equal(warning.state.phase, 'preparing');
 const canceling = assignTransferState(transfer, 'a', {phase: 'canceling'});
 assert.ok(transferActive(canceling));
 assert.equal(applyWorkshopProgress(canceling, 'a', progress), canceling);
 const complete = assignTransferState(canceling, 'a', {phase: 'complete', entry: {id: '1'}});
 assert.ok(!transferActive(complete));
 assert.equal(applyWorkshopProgress(complete, 'a', progress), complete);
 assert.equal(assignTransferState(undefined, 'a', complete.state), undefined);
});
