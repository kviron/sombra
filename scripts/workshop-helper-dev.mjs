import {createHash} from 'node:crypto';
import {closeSync, existsSync, lstatSync, openSync, readFileSync, readSync} from 'node:fs';
import {join} from 'node:path';

const pin = 'c553ef4d60c00a4f5fd16c9fe017f569001589ff';
const maxExe = 128 * 1024 * 1024;
const hashPattern = /^[a-f0-9]{64}$/;

export const workshopRecipeFiles = [
 'build.ps1',
 'upstream.patch',
 'tests/PolicyChecks.csproj',
 'tests/Program.cs',
 'tests/session/SessionChecks.csproj',
 'tests/session/Program.cs'
];

export function workshopBuildDigest(file, limit) {
 const metadata = lstatSync(file);
 if (!metadata.isFile() || metadata.size === 0 || metadata.size > limit)
  throw new Error('Invalid Workshop build input.');
 const fd = openSync(file, 'r');
 try {
  const sha = createHash('sha256');
  const buf = Buffer.alloc(65536);
  let length = 0;
  let got;
  while ((got = readSync(fd, buf, 0, buf.length, null)) !== 0) {
   length += got;
   if (length > limit) throw new Error('Invalid Workshop build size.');
   sha.update(buf.subarray(0, got));
  }
  return sha.digest('hex');
 } finally {
  closeSync(fd);
 }
}

export function devWorkshopHelperSha(root, platform = process.platform, arch = process.arch) {
 if (platform !== 'win32' || arch !== 'x64') return undefined;
 const dev = join(root, 'tools', 'workshop-helper');
 const resources = join(root, 'src-tauri', 'resources', 'workshop-helper');
 const exe = join(resources, 'DepotDownloader.exe');
 if (!existsSync(exe)) return undefined; // Optional helper: ordinary Steam handoff.
 try {
  const stampPath = join(dev, '.build-stamp.json');
  const stats = lstatSync(stampPath);
  if (!stats.isFile() || stats.size > 4096) throw new Error('Invalid build stamp.');
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'));
  const key = [pin, ...workshopRecipeFiles.map(file => workshopBuildDigest(join(dev, file), 1024 * 1024))].join(':');
  if (
   stamp?.key !== key ||
   !hashPattern.test(stamp.exe ?? '') ||
   workshopBuildDigest(exe, maxExe) !== stamp.exe ||
   workshopBuildDigest(join(resources, 'LICENSE'), 128 * 1024) !== stamp.license
  )
   throw new Error('Outdated Workshop helper.');
  return stamp.exe;
 } catch {
  // Never start an unknown or stale executable. Only the explicit build installs it.
  throw new Error(
   'Помощник Workshop изменился или не проверен. Выполните .\\tools\\workshop-helper\\build.ps1 и запустите Sombra снова.'
  );
 }
}
