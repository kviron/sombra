import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recordingGesture} from './recording-gesture.ts';
test('voice button locks above the microphone and cancels outside the composer', () => {
 const gesture = (clientX, clientY) =>
  recordingGesture({clientX, clientY}, 120, {left: 10, right: 300, top: 90, bottom: 150});
 assert.equal(gesture(280, 120), 'hold');
 assert.equal(gesture(280, 65), 'lock');
 assert.equal(gesture(180, 65), 'cancel');
 assert.equal(gesture(305, 45), 'cancel');
 assert.equal(gesture(90, 160), 'cancel');
});
