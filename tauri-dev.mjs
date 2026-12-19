import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {devWorkshopHelperSha} from './scripts/workshop-helper-dev.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const profile = process.env.WEBVIEW2_USER_DATA_FOLDER || join(tmpdir(), 'mines-tauri-dev-profile');
const helperSha = devWorkshopHelperSha(root);
const environment = {...process.env, WEBVIEW2_USER_DATA_FOLDER: profile};
delete environment.SOMBRA_WORKSHOP_HELPER_SHA256;
if (helperSha) environment.SOMBRA_WORKSHOP_HELPER_SHA256 = helperSha;
mkdirSync(profile, {recursive: true});
const child = spawn(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'dev', ...process.argv.slice(2)], {
 cwd: root,
 stdio: 'inherit',
 env: environment
});
child.on('error', error => {
 console.error(error);
 process.exitCode = 1;
});
child.on('exit', code => {
 process.exitCode = code ?? 1;
});
