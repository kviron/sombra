import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const [flag, ...extra] = process.argv.slice(2);
const wgc = flag === '--run-authenticated-wgc';
if ((!wgc && flag !== '--run-synthetic') || extra.length || process.platform !== 'win32' || process.arch !== 'x64') {
 console.error('Use an x64 Visual Studio Native Tools prompt: node tools/workshop-web-runtime/probes/tauri-smoke/run.mjs --run-synthetic');
 process.exit(2);
}

const root = fileURLToPath(new URL('.', import.meta.url));
const runtime = fileURLToPath(new URL('../../', import.meta.url));
const icon = fileURLToPath(new URL('../../../../src-tauri/icons/icon.ico', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'sombra-isolated-tauri-build-'));
try {
 for (const name of ['Cargo.toml', 'build.rs', 'tauri.conf.json', 'assets', 'src'])
  cpSync(join(root, name), join(scratch, name), {recursive: true});
 mkdirSync(join(scratch, 'icons'));
 cpSync(icon, join(scratch, 'icons', 'icon.ico'));
 const run = (program, args, timeout, cwd = scratch) => {
  const result = spawnSync(program, args, {cwd, stdio: 'inherit', windowsHide: true, timeout});
  if (result.error || result.status !== 0) throw result.error ?? new Error(program + ' failed: ' + result.status);
 };
 let helperArgs=[];
 if (wgc) {
  cpSync(join(root, 'wgc', 'Cargo.toml'), join(scratch, 'Cargo.toml'));
  for (const name of ['main.rs','identity.rs','capture.rs'])
   cpSync(join(root, 'wgc', name), join(scratch, 'src', name));
  cpSync(join(root, 'wgc', 'probe.js'), join(scratch, 'assets', 'probe.js'));
  // Keep the worker project outside the host Cargo sources.
  const worker=mkdtempSync(join(scratch,'helper-'));
  for (const name of ['Frame.cs','Isolation.cs','Package.cs','Program.cs','Renderer.cs',
   'SombraWorkshopWeb.csproj','global.json','release.packages.lock.json'])
   cpSync(join(runtime,name),join(worker,name));
  run('dotnet.exe',['publish','SombraWorkshopWeb.csproj','-c','Release','-r','win-x64',
   '--self-contained','true','-p:RestoreLockedMode=true',
   '-p:NuGetLockFilePath='+join(worker,'release.packages.lock.json'),'-p:PublishSingleFile=true','-p:EnableCompressionInSingleFile=true',
   '-p:IncludeNativeLibrariesForSelfExtract=true','-p:DebugType=none','-p:DebugSymbols=false',
   '-o','bin-probe'],180_000,worker);
  const helper=join(worker,'bin-probe','SombraWorkshopWeb.exe');
  helperArgs=[helper,createHash('sha256').update(readFileSync(helper)).digest('hex')];
 }
 run('cargo.exe', ['build', '--offline', '--target-dir', join(scratch, 'target')], 360_000);
 run(join(scratch, 'target', 'debug', 'sombra-tauri-shared-probe.exe'), helperArgs, wgc ? 40_000 : 30_000);
} finally {
 rmSync(scratch, {recursive: true, force: true, maxRetries: 3});
}
