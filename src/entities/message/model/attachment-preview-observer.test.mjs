import assert from 'node:assert/strict';
import {test} from 'node:test';
import {observeAttachmentVisibility} from './attachment-preview-observer.ts';

test('photos in one viewport share observers and unsubscribe independently', () => {
 const previous = globalThis.IntersectionObserver;
 const observers = [];
 globalThis.IntersectionObserver = class {
  constructor(notify) {
   this.notify = notify;
   observers.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
   this.disconnected = true;
  }
 };
 try {
  const viewport = {};
  const first = {};
  const second = {};
  const changes = [];
  const a = observeAttachmentVisibility(viewport, first, '0px', visible => changes.push(['a', visible]));
  const b = observeAttachmentVisibility(viewport, second, '0px', visible => changes.push(['b', visible]));
  const near = observeAttachmentVisibility(viewport, first, '600px 0px', () => {});
  assert.equal(observers.length, 2);
  observers[0].notify([
   {target: first, isIntersecting: true},
   {target: second, isIntersecting: false}
  ]);
  a.disconnect();
  assert.equal(observers[0].disconnected, undefined);
  observers[0].notify([
   {target: first, isIntersecting: false},
   {target: second, isIntersecting: true}
  ]);
  assert.deepEqual(changes, [
   ['a', true],
   ['b', false],
   ['b', true]
  ]);
  b.disconnect();
  near.disconnect();
  assert.ok(observers.every(observer => observer.disconnected));
 } finally {
  globalThis.IntersectionObserver = previous;
 }
});
