import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {devWebRuntimeSha, prepareWorkshopWebDev} from './workshop-web-runtime-dev.mjs';

const windows = {platform: 'win32', arch: 'x64'};
const source = new URL('../tools/workshop-web-runtime/', import.meta.url);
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
function setup(t) {
 const root = mkdtempSync(join(tmpdir(), 'sombra-web-dev-test-'));
 t.after(() => rmSync(root, {recursive: true, force: true}));
 const dir = join(root, 'tools', 'workshop-web-runtime');
 mkdirSync(dir, {recursive: true});
 for (const name of sources) copyFileSync(new URL(name, source), join(dir, name));
 return {root, dir, exe: join(root, 'src-tauri', 'resources', 'workshop-web-runtime', 'SombraWorkshopWeb.exe')};
}
function mockRun(calls, content = 'not a process, synthetic bytes') {
 return (command, args) => {
  calls.push(command);
  if (command === 'dotnet.exe') return '10.0.405 [sdk]\n';
  assert.equal(command, 'pwsh.exe');
  assert.equal(args.at(-2), '-OutputDirectory');
  const output = args.at(-1);
  mkdirSync(output, {recursive: true});
  writeFileSync(join(output, 'SombraWorkshopWeb.exe'), content);
 };
}

test('verifiable source-built renderer is reused without another SDK call; altered bytes are not trusted', t => {
 const {root, exe} = setup(t);
 const calls = [];
 const before = prepareWorkshopWebDev(root, {...windows, run: mockRun(calls)});
 assert.match(before, /^[a-f0-9]{64}$/);
 assert.deepEqual(calls, ['dotnet.exe', 'pwsh.exe']);
 assert.equal(
  prepareWorkshopWebDev(root, {...windows, run: () => assert.fail('cached renderer must not rebuild')}),
  before
 );
 writeFileSync(exe, 'wrong local executable');
 assert.throws(() => devWebRuntimeSha(root, 'win32', 'x64'), /не проверен/);
 const after = prepareWorkshopWebDev(root, {...windows, run: mockRun(calls, 'different generated test bytes')});
 assert.notEqual(before, after);
 assert.equal(after, devWebRuntimeSha(root, 'win32', 'x64'));
});

test('source / lockfile edits revoke the stamp and dependency failures do not launch', t => {
 const {root, dir} = setup(t);
 prepareWorkshopWebDev(root, {...windows, run: mockRun([])});
 writeFileSync(join(dir, 'AudioSpectrum.cs'), '// changed spectrum recipe');
 assert.throws(() => devWebRuntimeSha(root, 'win32', 'x64'), /не проверен/);
 assert.throws(() => prepareWorkshopWebDev(root, {...windows, run: () => '9.0.101 [sdk]'}), /\.NET SDK 10\.0\.405/);
 assert.equal(devWebRuntimeSha(root, 'linux', 'x64'), undefined);
 assert.equal(
  prepareWorkshopWebDev(root, {platform: 'win32', arch: 'arm64', run: () => assert.fail('not Windows x64')}),
  undefined
 );
});

test('stale guard and failed local build never create a verified renderer', t => {
 const {root, dir} = setup(t);
 writeFileSync(join(dir, '.dev-build-lock'), 'in progress');
 assert.throws(() => prepareWorkshopWebDev(root, {...windows, run: mockRun([])}), /уже выполняется/);
 rmSync(join(dir, '.dev-build-lock'));
 assert.throws(
  () =>
   prepareWorkshopWebDev(root, {
    ...windows,
    run(cmd) {
     if (cmd === 'dotnet.exe') return '10.0.405 [sdk]';
     throw new Error('test publish failure');
    }
   }),
  /test publish failure/
 );
 assert.equal(devWebRuntimeSha(root, 'win32', 'x64'), undefined);
});
