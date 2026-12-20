import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {devWorkshopHelperSha, workshopRecipeFiles} from './workshop-helper-dev.mjs';

test('dev launcher activates only an explicit current local helper, without building anything', () => {
 const root = mkdtempSync(join(tmpdir(), 'sombra-dev-workshop-test-'));
 const dev = join(root, 'tools', 'workshop-helper');
 const resources = join(root, 'src-tauri', 'resources', 'workshop-helper');
 const sha = data => createHash('sha256').update(data).digest('hex');
 const fake = 'test fixture; not a runnable helper';
 try {
  assert.equal(devWorkshopHelperSha(root, 'win32', 'x64'), undefined);
  for (const file of workshopRecipeFiles) {
   mkdirSync(dirname(join(dev, file)), {recursive: true});
   writeFileSync(join(dev, file), file);
  }
  mkdirSync(resources, {recursive: true});
  writeFileSync(join(resources, 'DepotDownloader.exe'), fake);
  writeFileSync(join(resources, 'LICENSE'), fake);
  assert.throws(() => devWorkshopHelperSha(root, 'win32', 'x64'), /build\.ps1/);
  const pin = 'c553ef4d60c00a4f5fd16c9fe017f569001589ff';
  const stamp = {key: [pin, ...workshopRecipeFiles.map(sha)].join(':'), exe: sha(fake), license: sha(fake)};
  writeFileSync(join(dev, '.build-stamp.json'), JSON.stringify(stamp));
  assert.equal(devWorkshopHelperSha(root, 'win32', 'x64'), sha(fake));
  assert.equal(devWorkshopHelperSha(root, 'linux', 'x64'), undefined);
  writeFileSync(join(dev, 'upstream.patch'), 'next recipe');
  assert.throws(() => devWorkshopHelperSha(root, 'win32', 'x64'), /build\.ps1/);
  writeFileSync(join(dev, 'upstream.patch'), 'upstream.patch');
  writeFileSync(join(resources, 'DepotDownloader.exe'), 'changed bytes');
  assert.throws(() => devWorkshopHelperSha(root, 'win32', 'x64'), /build\.ps1/);
 } finally {
  rmSync(root, {recursive: true, force: true});
 }
});
