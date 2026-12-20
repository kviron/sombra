import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const [flag, ...extra] = process.argv.slice(2);
const canvas = flag === '--run-synthetic-canvas';
if ((!canvas && flag !== '--run-synthetic') || extra.length || process.platform !== 'win32' || process.arch !== 'x64') {
 console.error('Use an x64 Visual Studio Native Tools prompt: node tools/workshop-web-runtime/probes/synthetic-wgc.mjs --run-synthetic');
 process.exit(2);
}

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = name => fileURLToPath(new URL(name, import.meta.url));
const presenterSource = fixture('./wgc-present.cpp');
const scratch = mkdtempSync(join(tmpdir(), 'sombra-synthetic-wgc-'));
const width = 1920;
const height = 1080;
function build(program, args, timeout, cwd = scratch) {
 const result = spawnSync(program, args, {cwd, stdio: 'inherit', windowsHide: true, timeout});
 if (result.error || result.status !== 0) throw result.error ?? new Error(program + ' failed: ' + result.status);
}
function publish(cwd) {
 build('dotnet.exe', ['publish', 'SombraWorkshopWeb.csproj', '-c', 'Release', '-r', 'win-x64',
  '--self-contained', 'true', '-p:RestoreLockedMode=true',
  '-p:NuGetLockFilePath=' + join(cwd, 'release.packages.lock.json'),
  '-p:PublishSingleFile=true','-p:EnableCompressionInSingleFile=true', '-p:IncludeNativeLibrariesForSelfExtract=true',
  '-p:DebugType=none', '-p:DebugSymbols=false', '-o', 'bin-probe'], 180_000, cwd);
}
function inject(path, anchor, after) {
 const source = readFileSync(path, 'utf8');
 if (source.indexOf(anchor) < 0 || source.indexOf(anchor) !== source.lastIndexOf(anchor))
  throw new Error('Unrecognized helper source: ' + path);
 writeFileSync(path, source.replace(anchor, anchor + after));
}

let child;
let closed;
let deadline;
try {
 const helper = join(scratch, 'isolated-helper');
 mkdirSync(helper);
 for (const name of ['Frame.cs', 'Isolation.cs', 'Package.cs', 'Program.cs', 'Renderer.cs',
  'SombraWorkshopWeb.csproj', 'global.json', 'release.packages.lock.json'])
  cpSync(join(root, name), join(helper, name));
 inject(join(helper, 'Renderer.cs'), 'using var form=new Form{', ' Text="SombraWgcSyntheticProbe",');
 inject(join(helper, 'Isolation.cs'), 'Require(ResumeThread(proc.Thread)!=uint.MaxValue);',
  '\n            Console.Error.WriteLine($"WGC_WORKER_PID={proc.Pid}");');
 let probeExe;
 if (canvas) {
  const host = join(scratch, 'trusted-host');
  mkdirSync(host);
  for (const name of ['SombraWorkshopWeb.csproj', 'global.json', 'release.packages.lock.json'])
   cpSync(join(root, name), join(host, name));
  cpSync(fixture('./wgc-canvas-host.cs'), join(host, 'Program.cs'));
  publish(host);
  build('cl.exe', ['/nologo', '/std:c++20', '/EHsc', '/O2', '/LD', fixture('./wgc-capture.cpp'),
   'd3d11.lib', 'windowsapp.lib', 'user32.lib', '/Fe:' + join(host, 'bin-probe', 'capture-probe.dll')],
   60_000, host);
  probeExe = join(host, 'bin-probe', 'SombraWorkshopWeb.exe');
 } else {
  build('cl.exe', ['/nologo', '/std:c++20', '/EHsc', presenterSource,
   'd3d11.lib', 'dcomp.lib', 'windowsapp.lib', 'user32.lib', '/Fe:presentprobe.exe'], 60_000);
  probeExe = join(scratch, 'presentprobe.exe');
 }
 publish(helper);
 const envelope = join(scratch, 'synthetic.bin');
 const script = canvas ? "const c=document.querySelector('canvas'),g=c.getContext('2d');c.width=1280;c.height=720;" +
  "function f(t){const rev=Math.floor(t/700)%2;g.fillStyle=rev?'white':'black';g.fillRect(0,0,640,720);" +
  "g.fillStyle=rev?'black':'white';g.fillRect(640,0,640,720);" +
  "g.fillStyle='hsl('+Math.floor(t/10)%360+' 90% 50%)';g.fillRect(24,24,24,24);requestAnimationFrame(f)}requestAnimationFrame(f);" :
  "const c=document.querySelector('canvas'),g=c.getContext('2d');c.width=1280;c.height=720;" +
  "function f(t){const a=g.createLinearGradient(0,0,c.width,c.height);" +
  "a.addColorStop(0,'hsl('+Math.floor(t/14)%360+' 90% 50%)');a.addColorStop(1,'#000');" +
  "g.fillStyle=a;g.fillRect(0,0,c.width,c.height);requestAnimationFrame(f)}requestAnimationFrame(f);";
 writeFileSync(envelope, 'SOMBRA-WEB/1\n' + JSON.stringify({
  version: 1,
  html: '<style>body{margin:0}canvas{width:100vw;height:100vh;display:block}</style><canvas></canvas><script src="animation.js"></script>',
  styles: [], images: [], scripts: [{name: 'animation.js', text: script}]
 }), {flag: 'wx'});

 child = spawn(join(helper, 'bin-probe', 'SombraWorkshopWeb.exe'),
  ['--supervise', envelope, String(width), String(height)], {cwd: scratch, windowsHide: true});
 child.stdin.on('error', () => {});
 closed = once(child, 'close');
 // Install the rejection handler now even when a different async read is pending.
 void closed.catch(() => {});
 deadline = setTimeout(() => child.kill(), 36_000);
 let diagnostic = '';
 child.stderr.on('data', data => {
  diagnostic += data.toString();
  if (diagnostic.length > 4096) child.kill();
 });
 const bytes = child.stdout[Symbol.asyncIterator]();
 let remainder = Buffer.alloc(0);
 async function readExact(n) {
  const sink = Buffer.allocUnsafe(n);
  let offset = 0;
  while (offset < n) {
   if (!remainder.length) {
    const next = await bytes.next();
    if (next.done) throw new Error('Isolated helper exited before its startup frame');
    remainder = next.value;
   }
   const count = Math.min(remainder.length, n - offset);
   remainder.copy(sink, offset, 0, count);
   remainder = remainder.subarray(count);
   offset += count;
  }
  return sink;
 }
 child.stdin.write('frame\n');
 // One normal frame establishes WebView startup and the existing process attestation.
 const length = (await readExact(4)).readUInt32LE();
 if (length < 45 || length > width * height * 8 + 65_536) throw new Error('Invalid startup frame length');
 const startup = await readExact(length);
 if (!startup.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
  startup.readUInt32BE(16) !== width || startup.readUInt32BE(20) !== height)
  throw new Error('Unexpected startup frame geometry');
 for (let i=0; i<10 && !diagnostic.includes('WGC_WORKER_PID='); i++)
  await new Promise(resolve => setTimeout(resolve, 10));
 const markers = [...diagnostic.matchAll(/^WGC_WORKER_PID=(\d+)\r?$/gm)];
 if (markers.length !== 1) throw new Error('Expected exactly one PID from the isolated scratch helper');
 const pid = Number(markers[0][1]);
 if (!Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid || pid === child.pid)
  throw new Error('Invalid isolated worker PID');
 build(probeExe, [String(pid)], canvas ? 28_000 : 12_000);
} finally {
 clearTimeout(deadline);
 if (child) {
  child.stdin.end('stop\n');
  const stop = setTimeout(() => child.kill(), 2000);
  try {await closed.catch(() => {});} finally {clearTimeout(stop);}
 }
 rmSync(scratch, {recursive: true, force: true, maxRetries: 3});
}
