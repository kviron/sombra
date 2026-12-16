import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync, writeSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as sleep} from 'node:timers/promises';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const [version, ...flags] = process.argv.slice(2);
const usage = 'npm run release:ship -- 0.1.41 [--include-working-tree]';
if (version === '--help' || version === '-h') {
 console.log(usage);
 process.exit(0);
}
if (
 !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-beta\.[1-9]\d*)?$/.test(version ?? '') ||
 flags.some(flag => flag !== '--include-working-tree')
) {
 throw new Error(usage);
}

const preview = version.includes('-beta.');
const repo = 'kviron/sombra';
const tag = `v${version}`;
const branch = `release/${version}`;
const artifact = `Sombra_${version}_x64-setup.exe`;
const folder = `release/${version}`;
const gitEnv = {...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never'};
const packageVersion = () => JSON.parse(readFileSync('package.json', 'utf8')).version;
const updater = () => JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8')).plugins.updater;
const digest = data => createHash('sha256').update(data).digest('hex');

function run(file, args, env = gitEnv, stdio = 'inherit') {
 const result = spawnSync(file, args, {env, stdio, windowsHide: true});
 if (result.error || result.status !== 0)
  throw new Error(`Команда завершилась с ошибкой: ${file} ${args.join(' ')}`, {cause: result.error});
}

function output(file, args, options = {}) {
 return execFileSync(file, args, {env: gitEnv, encoding: 'utf8', windowsHide: true, ...options}).trim();
}

const git = (...args) => output('git', args);
function tagCommit() {
 try {
  return git('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
 } catch (error) {
  if (error.status === 1) return '';
  throw error;
 }
}

function ghEnvironment() {
 if (gitEnv.GH_TOKEN || gitEnv.GITHUB_TOKEN) return gitEnv;
 try {
  output('gh', ['auth', 'status', '--hostname', 'github.com'], {stdio: ['ignore', 'pipe', 'pipe']});
  return gitEnv;
 } catch {
  let raw;
  try {
   raw = output('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    stdio: ['pipe', 'pipe', 'pipe']
   });
  } catch {
   throw new Error('Требуется авторизация GitHub CLI или учётные данные Git.');
  }
  const token = /^password=(.+)$/m.exec(raw)?.[1].trim();
  if (!token) throw new Error('Требуется авторизация GitHub CLI или учётные данные Git.');
  return {...gitEnv, GH_TOKEN: token};
 }
}

async function fetchAsset(url, type) {
 const response = await fetch(url, {signal: AbortSignal.timeout(90_000)});
 if (type === 'optional' && response.status === 404) return null;
 if (!response.ok) throw new Error(`HTTP ${response.status} при загрузке ${url}`);
 if (type === 'json' || type === 'optional') return response.json();
 if (type === 'text') return response.text();
 return Buffer.from(await response.arrayBuffer());
}

function compareVersion(a, b) {
 const parts = v => {
  const [base, beta] = v.split('-beta.');
  return [...base.split('.').map(Number), beta ? Number(beta) : Number.MAX_SAFE_INTEGER];
 };
 const left = parts(a),
  right = parts(b);
 return left[0] - right[0] || left[1] - right[1] || left[2] - right[2] || left[3] - right[3];
}

function checkRelease() {
 const node = process.execPath;
 const npmCli = process.env.npm_execpath;
 if (!npmCli) throw new Error(`Запустите через ${usage}`);
 const logPath = `${folder}/preflight.log`;
 mkdirSync(folder, {recursive: true});
 const log = openSync(logPath, 'w');
 const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
 const browser = gitEnv.SOMBRA_TEST_BROWSER || (existsSync(chrome) ? chrome : undefined);
 function check(label, file, args, env = gitEnv) {
  console.log(`Проверка ${label}`);
  writeSync(log, `\n=== ${label} ===\n`);
  run(file, args, env, ['ignore', log, log]);
  console.log(`PASS ${label}`);
 }
 try {
  check('конфигурации релиза', node, ['scripts/check-release-config.mjs']);
  for (const task of ['format:check', 'check:code', 'test:src', 'test:updater', 'test:avatars'])
   check(task, node, [npmCli, 'run', task]);
  check('сборки фронтенда', node, [npmCli, 'run', 'build']);
  check('WebRTC', node, ['scripts/check-voice-loopback.mjs'], {
   ...gitEnv,
   ...(browser && {SOMBRA_TEST_BROWSER: browser})
  });
  check('Rust', 'cargo', ['test', '--workspace', '--locked']);
 } catch (error) {
  throw new Error(`${error.message}\nЖурнал проверок: ${logPath}`, {cause: error});
 } finally {
  closeSync(log);
 }
}

async function prepareTag() {
 const existing = tagCommit();
 if (existing) {
  assert.equal(git('status', '--porcelain'), '', 'Для продолжения выпуска требуется чистая рабочая копия.');
  assert.equal(git('branch', '--show-current'), branch, `Переключитесь на ${branch}.`);
  assert.equal(packageVersion(), version);
  run('git', ['merge-base', '--is-ancestor', existing, 'HEAD']);
  return existing;
 }

 const live = await fetchAsset(updater().endpoints[0], 'json');
 assert.ok(compareVersion(version, live.version) > 0, `Версия должна быть новее опубликованной ${live.version}.`);
 assert.ok(compareVersion(version, packageVersion()) >= 0, `Версия должна быть не ниже ${packageVersion()}.`);
 const dirty = git('status', '--porcelain') !== '';
 if (dirty && !flags.includes('--include-working-tree'))
  throw new Error('Есть незакоммиченные изменения. Чтобы включить их в релиз, добавьте --include-working-tree.');
 if (git('branch', '--show-current') !== branch) run('git', ['switch', '-c', branch]);
 if (packageVersion() !== version) run(process.execPath, ['bump-version.mjs', version]);
 if (flags.includes('--include-working-tree')) run('git', ['add', '--all']);
 else
  run('git', [
   'add',
   '--',
   'Cargo.toml',
   'Cargo.lock',
   'package.json',
   'package-lock.json',
   'src-tauri/tauri.conf.json'
  ]);
 run('git', ['diff', '--cached', '--check']);
 checkRelease();
 if (git('status', '--porcelain')) run('git', ['commit', '-m', `Release Sombra ${version}`]);
 run('git', ['tag', tag]);
 return git('rev-parse', 'HEAD');
}

async function waitForRelease(commit, env) {
 const deadline = Date.now() + 45 * 60_000;
 let previous;
 while (Date.now() < deadline) {
  let runs;
  try {
   runs = JSON.parse(
    output(
     'gh',
     [
      'run',
      'list',
      '--repo',
      repo,
      '--workflow',
      'release.yml',
      '--branch',
      tag,
      '--commit',
      commit,
      '--limit',
      '1',
      '--json',
      'status,conclusion,url'
     ],
     {env, timeout: 30_000}
    )
   );
  } catch (error) {
   console.error('Не удалось получить статус GitHub. Повторю проверку.');
   if (error.code === 'ENOENT') throw error;
  }
  const run = runs?.[0];
  if (run && run.status !== previous) console.log(`GitHub Actions: ${run.status} ${run.url}`);
  previous = run?.status;
  if (run?.status === 'completed') {
   if (run.conclusion !== 'success') throw new Error(`GitHub Actions: ${run.conclusion} ${run.url}`);
   return;
  }
  await sleep(15_000);
 }
 throw new Error(`Сборка всё ещё идёт. Для продолжения повторите ${usage.replace('0.1.41', version)}.`);
}

async function publishMirror() {
 const [primaryUrl, stableMirror] = updater().endpoints;
 const mirrorUrl = preview ? new URL('preview.json', stableMirror) : stableMirror;
 const assetRoot = `https://github.com/${repo}/releases/download/${tag}/`;
 const manifest = await fetchAsset(preview ? assetRoot + 'latest.json' : primaryUrl, 'json');
 assert.equal(manifest.version, version);
 assert.deepEqual(manifest, await fetchAsset(assetRoot + 'latest.json', 'json'));
 const [installer, signatureText] = await Promise.all([
  fetchAsset(assetRoot + artifact, 'bytes'),
  fetchAsset(assetRoot + artifact + '.sig', 'text')
 ]);
 const signature = signatureText.trim();
 assert.ok(
  inspectedPlatforms(manifest).every(
   platform => platform.url === assetRoot + artifact && platform.signature === signature
  )
 );
 run(process.execPath, ['scripts/verify-release.mjs', '--tag', tag]);
 const mirrorRoot = new URL(`./${version}/`, mirrorUrl);
 for (const platform of inspectedPlatforms(manifest)) platform.url = new URL(artifact, mirrorRoot).href;

 mkdirSync(folder, {recursive: true});
 writeFileSync(`${folder}/${artifact}`, installer);
 writeFileSync(`${folder}/${artifact}.sig`, signatureText);
 writeFileSync(`${folder}/latest-vps.json`, JSON.stringify(manifest, null, 2) + '\n');
 const currentMirror = await fetchAsset(mirrorUrl, preview ? 'optional' : 'json');
 assert.ok(
  !currentMirror || compareVersion(currentMirror.version, version) <= 0,
  'На зеркале уже опубликована более новая версия.'
 );
 if (JSON.stringify(currentMirror) !== JSON.stringify(manifest)) {
  run(process.env.SOMBRA_RELEASE_PYTHON || 'python', ['scripts/publish-vps.py', version], {
   ...gitEnv,
   PYTHONIOENCODING: 'utf-8'
  });
 }
 const [served, mirrorInstaller, mirrorSignature] = await Promise.all([
  fetchAsset(mirrorUrl, 'json'),
  fetchAsset(new URL(artifact, mirrorRoot), 'bytes'),
  fetchAsset(new URL(artifact + '.sig', mirrorRoot), 'text')
 ]);
 assert.deepEqual(served, manifest);
 assert.equal(digest(mirrorInstaller), digest(installer));
 assert.equal(mirrorSignature.trim(), signature);
 console.log(`PASS оба канала отдают ${version}. SHA-256 ${digest(installer)}`);
}

function inspectedPlatforms(manifest) {
 assert.deepEqual(Object.keys(manifest.platforms).sort(), ['windows-x86_64', 'windows-x86_64-nsis']);
 return Object.values(manifest.platforms);
}

try {
 assert.match(git('remote', 'get-url', 'origin'), /(?:github\.com[:/])kviron\/sombra(?:\.git)?$/);
 const env = ghEnvironment();
 const commit = await prepareTag();
 const remote = git('ls-remote', '--tags', 'origin', `refs/tags/${tag}`);
 if (!remote) run('git', ['push', '--atomic', '--set-upstream', 'origin', branch, tag]);
 else assert.equal(remote.split(/\s+/)[0], commit, `Тег ${tag} на сервере указывает на другой коммит.`);
 await waitForRelease(commit, env);
 await publishMirror();
 console.log(`https://github.com/${repo}/releases/tag/${tag}`);
} catch (error) {
 console.error(error.message);
 process.exitCode = 1;
}
