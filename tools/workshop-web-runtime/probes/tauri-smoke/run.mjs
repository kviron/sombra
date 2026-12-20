import {spawnSync} from 'node:child_process';
import {cpSync, mkdirSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const [flag, ...extra] = process.argv.slice(2);
if (flag !== '--run-synthetic' || extra.length || process.platform !== 'win32' || process.arch !== 'x64') {
 console.error('Use an x64 Visual Studio Native Tools prompt: node tools/workshop-web-runtime/probes/tauri-smoke/run.mjs --run-synthetic');
 process.exit(2);
}

const root = fileURLToPath(new URL('.', import.meta.url));
const icon = fileURLToPath(new URL('../../../../src-tauri/icons/icon.ico', import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), 'sombra-isolated-tauri-build-'));
try {
 for (const name of ['Cargo.toml', 'build.rs', 'tauri.conf.json', 'assets', 'src'])
  cpSync(join(root, name), join(scratch, name), {recursive: true});
 mkdirSync(join(scratch, 'icons'));
 cpSync(icon, join(scratch, 'icons', 'icon.ico'));
 const run = (program, args, timeout) => {
  const result = spawnSync(program, args, {cwd: scratch, stdio: 'inherit', windowsHide: true, timeout});
  if (result.error || result.status !== 0) throw result.error ?? new Error(program + ' failed: ' + result.status);
 };
 run('cargo.exe', ['build', '--offline', '--target-dir', join(scratch, 'target')], 360_000);
 run(join(scratch, 'target', 'debug', 'sombra-tauri-shared-probe.exe'), [], 30_000);
} finally {
 rmSync(scratch, {recursive: true, force: true, maxRetries: 3});
}
