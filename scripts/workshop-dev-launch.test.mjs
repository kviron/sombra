import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {prepareWorkshopDev, planTauriDev} from './workshop-dev-launch.mjs';

const webSha = '8'.repeat(64);
const windows = {platform: 'win32', arch: 'x64', prepareWeb: () => webSha};
const root = join('a folder with spaces', 'Sombra');
const sha = '9'.repeat(64);

test('a current helper skips both SDK lookup and builds, and forwards the verified digest', () => {
 const env = {
  SOMBRA_WORKSHOP_HELPER_SHA256: 'untrusted',
  Sombra_Workshop_Helper_SHA256: 'other untrusted',
  Sombra_Workshop_Web_SHA256: 'do not inherit',
  KEEP: 'present'
 };
 const plan = planTauriDev(root, ['--workshop', '--no-watch'], env, {
  ...windows,
  verify: () => sha,
  run: () => assert.fail('cached helper does not require the SDK')
 });
 assert.equal(plan.env.SOMBRA_WORKSHOP_HELPER_SHA256, sha);
 assert.equal(plan.env.Sombra_Workshop_Helper_SHA256, undefined);
 assert.equal(plan.env.Sombra_Workshop_Web_SHA256, undefined);
 assert.equal(plan.env.SOMBRA_WORKSHOP_WEB_SHA256, webSha);
 assert.equal(plan.env.KEEP, 'present');
 assert.equal(env.SOMBRA_WORKSHOP_HELPER_SHA256, 'untrusted');
 assert.deepEqual(plan.argv, ['node_modules/@tauri-apps/cli/tauri.js', 'dev', '--no-watch']);
});

test('missing or stale helper builds before emitting a Tauri launch plan', () => {
 for (const media of ['missing', 'stale']) {
  let built = false;
  const calls = [];
  const plan = planTauriDev(
   root,
   ['--workshop', '--workshop-dry-run', '--no-watch'],
   {},
   {
    ...windows,
    verify() {
     calls.push('verify');
     if (built) return sha;
     if (media === 'stale') throw new Error('stale fixture');
    },
    run(exe, args, opts) {
     calls.push(exe);
     assert.equal(opts.cwd, root);
     if (exe === 'dotnet.exe') {
      assert.deepEqual(args, ['--list-sdks']);
      return '10.0.405 [C:\\Portable SDK\\sdk]\r\n';
     }
     assert.equal(exe, 'pwsh.exe');
     assert.equal(args.at(-1), join(root, 'tools', 'workshop-helper', 'build.ps1'));
     built = true;
    }
   }
  );
  assert.deepEqual(calls, ['verify', 'dotnet.exe', 'pwsh.exe', 'verify']);
  assert.equal(plan.dryRun, true);
  assert.equal(plan.env.SOMBRA_WORKSHOP_HELPER_SHA256, sha);
  assert.equal(plan.env.Sombra_Workshop_Helper_SHA256, undefined);
  assert.equal(plan.argv.at(-1), '--no-watch');
  assert.equal(plan.argv.includes('--workshop-dry-run'), false);
 }
});

test('unsupported platforms and missing SDK are explicit and cannot launch or build', () => {
 assert.throws(() => prepareWorkshopDev(root, {platform: 'linux', arch: 'x64'}), /Windows x64/);
 for (const response of ['9.0.201 [sdk]', new Error('ENOENT')]) {
  const calls = [];
  assert.throws(
   () =>
    planTauriDev(
     root,
     ['--workshop'],
     {},
     {
      ...windows,
      verify: () => undefined,
      run(exe) {
       calls.push(exe);
       if (response instanceof Error) throw response;
       return response;
      }
     }
    ),
   /\.NET 10 SDK/
  );
  assert.deepEqual(calls, ['dotnet.exe']);
 }
});

test('failed build without a verified digest never yields a launch plan', () => {
 assert.throws(
  () => prepareWorkshopDev(root, {...windows, verify: () => undefined, run: () => '10.0.100 [sdk]'}),
  /без проверенного/
 );
 const plain = planTauriDev(root, ['--no-watch'], {sombra_workshop_helper_sha256: 'untrusted'});
 assert.equal(plain.env.SOMBRA_WORKSHOP_HELPER_SHA256, undefined);
 assert.equal(plain.env.sombra_workshop_helper_sha256, undefined);
 assert.equal(plain.dryRun, false);
});

test('falls back to Windows PowerShell only if PowerShell 7 is unavailable', () => {
 const calls = [];
 let digest;
 assert.equal(
  prepareWorkshopDev(root, {
   ...windows,
   verify: () => digest,
   run(exe) {
    calls.push(exe);
    if (exe === 'dotnet.exe') return '10.0.100 [sdk]';
    if (exe === 'pwsh.exe') throw Object.assign(new Error('not installed'), {code: 'ENOENT'});
    digest = sha;
   }
  }),
  sha
 );
 assert.deepEqual(calls, ['dotnet.exe', 'pwsh.exe', 'powershell.exe']);
});

test('ordinary dev leaves Web setup to Cargo and does not request the optional Steam build', () => {
 const plan = planTauriDev(
  root,
  [],
  {SOMBRA_WORKSHOP_WEB_SHA256: 'untrusted'},
  {
   ...windows,
   prepareWeb: () => assert.fail('Cargo prepares ordinary dev'),
   run: () => assert.fail('ordinary dev must not build the optional downloader')
  }
 );
 assert.deepEqual(plan.argv, ['node_modules/@tauri-apps/cli/tauri.js', 'dev']);
 assert.equal(plan.env.SOMBRA_WORKSHOP_WEB_SHA256, undefined);
 assert.equal(plan.env.SOMBRA_WORKSHOP_HELPER_SHA256, undefined);
});
