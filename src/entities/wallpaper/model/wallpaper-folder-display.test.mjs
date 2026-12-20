import assert from 'node:assert/strict';
import test from 'node:test';
import {displayWallpaperFolder} from './wallpaper-folder-display.ts';

test('strip only the display prefixes for extended drive and UNC paths', () => {
 for (const [input, expected] of [
  ['', ''],
  ['C:\\wallpapers', 'C:\\wallpapers'],
  ['\\\\?\\C:\\wallpapers', 'C:\\wallpapers'],
  ['\\\\?\\uNc\\server\\share\\wallpapers', '\\\\server\\share\\wallpapers'],
  ['\\\\?\\UNC\\server', '\\\\?\\UNC\\server'],
  ['\\\\?\\Volume{uuid}\\wallpapers', '\\\\?\\Volume{uuid}\\wallpapers'],
  ['\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1', '\\\\?\\GLOBALROOT\\Device\\HarddiskVolume1'],
  ['\\\\.\\PhysicalDrive0', '\\\\.\\PhysicalDrive0'],
  ['/home/agent/wallpapers', '/home/agent/wallpapers']
 ])
  assert.equal(displayWallpaperFolder(input), expected);
});
