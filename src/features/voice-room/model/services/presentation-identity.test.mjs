import assert from 'node:assert/strict';
import test from 'node:test';
import {createPresentationIdentity} from './presentation-identity.ts';

test('monitor identity is local, exact, and invalid after call/source replacement', () => {
 const ids = createPresentationIdentity(),
  track = {readyState: 'live', muted: false};
 let generation = 1;
 ids.bind('monitor:2a', 'native-handle', track, () => generation === 1);
 assert.equal(ids.idFor(track), 'native-handle');
 assert.equal(ids.idFor({...track}), undefined);
 track.muted = true;
 assert.equal(ids.idFor(track), undefined);
 track.muted = false;
 generation++;
 assert.equal(ids.idFor(track), undefined);
});
test('window/OS picker/unknown and stopped track cannot authorize desktop control', () => {
 const ids = createPresentationIdentity();
 for (const source of ['window:abc', 'system', 'camera', '']) {
  const track = {readyState: 'live', muted: false};
  ids.bind(source, 'local-id', track, () => true);
  assert.equal(ids.idFor(track), undefined);
 }
 const ended = {readyState: 'ended', muted: false};
 ids.bind('monitor:2a', 'local-id', ended, () => true);
 assert.equal(ids.idFor(ended), undefined);
});
