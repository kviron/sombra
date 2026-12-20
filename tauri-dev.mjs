import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {planTauriDev} from './scripts/workshop-dev-launch.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const profile = process.env.WEBVIEW2_USER_DATA_FOLDER || join(tmpdir(), 'mines-tauri-dev-profile');
let plan;
try {
 plan = planTauriDev(root, process.argv.slice(2), {...process.env, WEBVIEW2_USER_DATA_FOLDER: profile});
} catch (error) {
 console.error(error instanceof Error ? error.message : String(error));
 process.exit(1);
}
if (plan.dryRun) {
 console.log('Помощник Workshop готов. В режиме проверки Sombra не запускается.');
 process.exit(0);
}
mkdirSync(profile, {recursive: true});
const child = spawn(process.execPath, plan.argv, {
 cwd: root,
 stdio: 'inherit',
 env: plan.env
});
child.on('error', error => {
 console.error(error);
 process.exitCode = 1;
});
child.on('exit', code => {
 process.exitCode = code ?? 1;
});
