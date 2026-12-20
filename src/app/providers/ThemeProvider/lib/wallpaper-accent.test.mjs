import {test} from 'node:test';
import assert from 'node:assert/strict';
import {adaptWallpaperAccent} from './wallpaper-accent.ts';

test('wallpaper accent follows readability in both themes and does not invent a missing color', () => {
 assert.equal(adaptWallpaperAccent(undefined, 'dark'), null);
 assert.equal(adaptWallpaperAccent('injected', 'dark'), null);
 assert.notEqual(adaptWallpaperAccent('#192a4b', 'dark'), '#192a4b');
 assert.notEqual(adaptWallpaperAccent('#efe455', 'light'), '#efe455');
 assert.equal(adaptWallpaperAccent('#1d4ed8', 'light'), '#1d4ed8');
});
