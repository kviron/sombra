import {createHash, randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {workshopBuildDigest} from './workshop-helper-dev.mjs';

const exeName = 'SombraWorkshopWeb.exe';
const maxExe = 128 * 1024 * 1024;
const sources = [
 'build.ps1',
 'SombraWorkshopWeb.csproj',
 'release.packages.lock.json',
 'global.json',
 'Frame.cs',
 'Isolation.cs',
 'Package.cs',
 'Program.cs',
 'Renderer.cs',
 'AudioLoopback.cs',
 'AudioSpectrum.cs',
 'AudioSupervisor.cs',
 'RendererAudio.cs',
 'UserPropertyDefaults.cs',
 'MediaSource.cs',
 'MediaSupervisor.cs',
 'RendererMedia.cs'
];
const hash = /^[a-f0-9]{64}$/;
const invalid = 'Web-рендерер устарел или не проверен. Обычный запуск Tauri попробует пересобрать его.';
const supported = (platform, arch) => platform === 'win32' && arch === 'x64';

function paths(root) {
 const dev = join(root, 'tools', 'workshop-web-runtime');
 const resources = join(root, 'src-tauri', 'resources', 'workshop-web-runtime');
 return {dev, resources, exe: join(resources, exeName), stamp: join(dev, '.dev-build-stamp.json')};
}

function recipe(dir) {
 return createHash('sha256')
  .update(sources.map(name => name + ':' + workshopBuildDigest(join(dir, name), 1024 * 1024)).join('\n'))
  .digest('hex');
}

export function devWebRuntimeSha(root, platform = process.platform, arch = process.arch) {
 if (!supported(platform, arch)) return undefined;
 const {dev, exe, stamp} = paths(root);
 if (!existsSync(exe)) return undefined;
 try {
  workshopBuildDigest(stamp, 4096);
  const value = JSON.parse(readFileSync(stamp, 'utf8'));
  if (value.recipe !== recipe(dev) || !hash.test(value.exe) || value.exe !== workshopBuildDigest(exe, maxExe))
   throw Error(invalid);
  return value.exe;
 } catch {
  throw Error(invalid);
 }
}

export function prepareWorkshopWebDev(
 root,
 {platform = process.platform, arch = process.arch, verifyWeb = devWebRuntimeSha, run = execFileSync} = {}
) {
 if (!supported(platform, arch)) return undefined;
 try {
  const cached = verifyWeb(root, platform, arch);
  if (cached) return cached;
 } catch {
  // A stale binary is never launched; the verified build can replace it.
 }
 const {dev, resources, exe, stamp} = paths(root);
 const sdk = JSON.parse(readFileSync(join(dev, 'global.json'), 'utf8')).sdk.version;
 let versions;
 try {
  versions = run('dotnet.exe', ['--list-sdks'], {cwd: root, encoding: 'utf8', windowsHide: true});
 } catch {
  // An unavailable SDK is reported by the pinned-version check below.
 }
 if (!(versions ?? '').split(/\r?\n/).some(line => line.startsWith(sdk + ' [')))
  throw Error(
   `Для проверяемой сборки Web-рендерера нужен уже установленный .NET SDK ${sdk}. Ничего не устанавливаю автоматически.`
  );

 const token = randomUUID();
 const output = join(dev, 'dist', 'dev-' + token);
 const staged = join(resources, exeName + '.tmp-' + token);
 const stagedStamp = stamp + '.tmp-' + token;
 const lock = join(dev, '.dev-build-lock');
 try {
  writeFileSync(lock, token, {flag: 'wx'});
 } catch {
  throw Error('Сборка Web-рендерера уже выполняется. Дождись её завершения.');
 }
 try {
  const input = recipe(dev);
  const args = ['-NoProfile', '-NonInteractive', '-File', join(dev, 'build.ps1'), '-OutputDirectory', output];
  const env = {...process.env};
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const options = {cwd: root, stdio: 'inherit', windowsHide: true, env};
  try {
   run('pwsh.exe', args, options);
  } catch (error) {
   if (error?.code !== 'ENOENT') throw error;
   run('powershell.exe', args, options);
  }
  const built = join(output, exeName);
  const digest = workshopBuildDigest(built, maxExe);
  if (input !== recipe(dev)) throw Error('Исходники Web-рендерера изменились во время сборки.');
  mkdirSync(resources, {recursive: true});
  copyFileSync(built, staged);
  if (workshopBuildDigest(staged, maxExe) !== digest) throw Error(invalid);
  writeFileSync(stagedStamp, JSON.stringify({recipe: input, exe: digest}), {flag: 'wx'});
  renameSync(staged, exe);
  renameSync(stagedStamp, stamp);
  const verified = verifyWeb(root, platform, arch);
  if (verified !== digest) throw Error(invalid);
  return verified;
 } finally {
  for (const path of [staged, stagedStamp, lock]) rmSync(path, {force: true});
  // Build output stays in this repository's ignored development folder for inspection.
 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const sha = prepareWorkshopWebDev(fileURLToPath(new URL('../', import.meta.url)));
  if (sha) console.log('SOMBRA_VERIFIED_WEB_RUNTIME=' + sha);
 } catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
 }
}
