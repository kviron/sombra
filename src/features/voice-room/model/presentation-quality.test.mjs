import {deepStrictEqual} from 'node:assert/strict';
import {test} from 'node:test';
import {
 defaultPresentationQuality,
 presentationCaptureQuality,
 readPresentationQuality
} from './presentation-quality.ts';

test('presentation settings use 1080p30 by default and reject unsupported stored values', () => {
 deepStrictEqual(defaultPresentationQuality, {profile: 'custom', height: 1080, frameRate: 30});
 deepStrictEqual(readPresentationQuality(undefined), defaultPresentationQuality);
 deepStrictEqual(readPresentationQuality({profile: 'broken', height: 4096, frameRate: 0}), defaultPresentationQuality);
});

test('presentation profiles resolve to capture limits without overwriting manual preferences', () => {
 const manual = {profile: 'custom', height: 480, frameRate: 24};
 deepStrictEqual(presentationCaptureQuality({...manual, profile: 'motion'}, true), {
  width: 1920,
  height: 1080,
  frameRate: 60
 });
 deepStrictEqual(presentationCaptureQuality({...manual, profile: 'detail'}, true), {
  width: 1920,
  height: 1080,
  frameRate: 30
 });
 deepStrictEqual(presentationCaptureQuality(readPresentationQuality(manual), true), {
  width: 854,
  height: 480,
  frameRate: 24
 });
});

test('fallback stays within native limits without reducing the saved direct settings', () => {
 const manual = readPresentationQuality({profile: 'custom', height: 1440, frameRate: 60});
 deepStrictEqual(presentationCaptureQuality(manual, false), {width: 1920, height: 1080, frameRate: 30});
 deepStrictEqual(presentationCaptureQuality(manual, true), {width: 2560, height: 1440, frameRate: 60});
 deepStrictEqual(presentationCaptureQuality({...manual, profile: 'motion'}, false), {
  width: 1280,
  height: 720,
  frameRate: 30
 });
 deepStrictEqual(presentationCaptureQuality({...manual, profile: 'detail'}, false), {
  width: 1920,
  height: 1080,
  frameRate: 5
 });
});
