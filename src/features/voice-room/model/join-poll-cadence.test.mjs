import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createJoinPollCadence} from './join-poll-cadence.ts';

test('bounded startup burst and immediate steady cadence after connection', () => {
 const p = createJoinPollCadence(100);
 assert.equal(p.interval(100), 200);
 assert.equal(p.interval(3100), 1000);
 p.update(['a'], 4000);
 assert.equal(p.interval(4000), 200);
 p.state('a', 'connected');
 assert.equal(p.interval(4100), 700);
 p.update(['a', 'b'], 5000);
 assert.equal(p.interval(5000), 200);
 p.update(['a', 'b'], 7999);
 assert.equal(p.interval(8000), 700);
 p.update([], 9000);
 assert.equal(p.interval(9000), 1000);
 p.update(['a'], 11000);
 assert.equal(p.interval(11000), 200);
});
