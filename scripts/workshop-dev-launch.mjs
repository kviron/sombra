import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {devWorkshopHelperSha} from './workshop-helper-dev.mjs';
import {prepareWorkshopWebDev} from './workshop-web-runtime-dev.mjs';

export function prepareWorkshopDev(
 root,
 {platform = process.platform, arch = process.arch, verify = devWorkshopHelperSha, run = execFileSync} = {}
) {
 if (platform !== 'win32' || arch !== 'x64')
  throw new Error('Встроенный загрузчик Workshop для dev доступен только на Windows x64.');

 try {
  const sha = verify(root, platform, arch);
  if (sha) return sha;
 } catch {
  // A stale local companion can be replaced only in the explicitly opted-in mode.
 }

 let sdks;
 try {
  sdks = run('dotnet.exe', ['--list-sdks'], {cwd: root, encoding: 'utf8', windowsHide: true});
 } catch {
  // Report dependency rather than a platform-specific process-launch error.
 }
 if (!/^10\.\d+\.\d+\s+\[/m.test(sdks ?? '')) {
  throw new Error(
   'Для сборки помощника Workshop нужен .NET 10 SDK. Установите его (winget install Microsoft.DotNet.SDK.10), откройте новый PowerShell и повторите команду.'
  );
 }

 const script = join(root, 'tools', 'workshop-helper', 'build.ps1');
 const powershellArgs = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script];
 const powershellEnv = {...process.env};
 // PowerShell 7/Windows PowerShell use different built-in module roots.
 // Let the selected child resolve its own modules rather than inherit the parent shell's list.
 for (const key of Object.keys(powershellEnv)) {
  if (key.toLowerCase() === 'psmodulepath') delete powershellEnv[key];
 }
 const options = {cwd: root, stdio: 'inherit', windowsHide: true, env: powershellEnv};
 try {
  try {
   run('pwsh.exe', powershellArgs, options);
  } catch (error) {
   if (error?.code !== 'ENOENT') throw error;
   run('powershell.exe', powershellArgs, options);
  }
 } catch {
  throw new Error('Не удалось собрать помощник Workshop. Sombra не запущена; подробности выше.');
 }
 const sha = verify(root, platform, arch);
 if (!sha) throw new Error('Сборка Workshop завершилась без проверенного помощника. Sombra не запущена.');
 return sha;
}

export function planTauriDev(root, argv, env, dependencies = {}) {
 const workshop = argv[0] === '--workshop';
 const flags = workshop ? argv.slice(1) : argv;
 const dryRun = workshop && flags.includes('--workshop-dry-run');
 const sha = workshop ? prepareWorkshopDev(root, dependencies) : devWorkshopHelperSha(root);
 const webSha = workshop ? (dependencies.prepareWeb ?? prepareWorkshopWebDev)(root, dependencies)
  : undefined; // Ordinary Windows debug preparation is shared with direct `tauri dev` in build.rs.
 const childEnv = {...env};
 for (const key of Object.keys(childEnv)) {
  if (['sombra_workshop_helper_sha256', 'sombra_workshop_web_sha256'].includes(key.toLowerCase())) delete childEnv[key];
 }
 if (sha) childEnv.SOMBRA_WORKSHOP_HELPER_SHA256 = sha;
 if (webSha) childEnv.SOMBRA_WORKSHOP_WEB_SHA256 = webSha;
 return {
  argv: [
   'node_modules/@tauri-apps/cli/tauri.js',
   'dev',
   ...flags.filter(arg => !dryRun || arg !== '--workshop-dry-run')
  ],
  env: childEnv,
  dryRun
 };
}
