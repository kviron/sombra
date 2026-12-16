// Bumps the project version in every place the release requires.
import {readFileSync, writeFileSync} from 'node:fs';

const next = (process.argv[2] || '').trim();
const packageText = readFileSync('package.json', 'utf8');
const current = JSON.parse(packageText).version;
if (!/^\d+\.\d+\.\d+(?:-beta\.[1-9]\d*)?$/.test(next)) throw new Error('Usage: node bump-version.mjs <version>');
if (next === current) throw new Error('Version already ' + next);

const cargo = readFileSync('Cargo.toml', 'utf8');
const cargoNext = cargo.replace(/(\[workspace\.package\][\s\S]*?version = ")([^"]+)(")/, (all, head, value, tail) => {
 if (value !== current) throw new Error(`Cargo.toml workspace version is ${value}, package.json is ${current}`);
 return head + next + tail;
});
if (cargoNext === cargo) throw new Error('Cargo.toml workspace version not found');

const lock = readFileSync('Cargo.lock', 'utf8');
const names = [];
const lockNext = lock.replace(
 /(\[\[package\]\]\r?\nname = "(sombra[a-z-]*)"\r?\nversion = ")([^"]+)(")/g,
 (all, head, name, value, tail) => {
  if (value !== current) throw new Error(`Cargo.lock ${name} is ${value}, expected ${current}`);
  names.push(name);
  return head + next + tail;
 }
);
if (!names.length) throw new Error('No workspace crates found in Cargo.lock');
writeFileSync('Cargo.toml', cargoNext);
writeFileSync('Cargo.lock', lockNext);

function updateJsonVersions(text, count) {
 let updated = 0;
 const result = text.replace(/("version":\s*")([^"]+)(")/g, (all, before, version, after) => {
  if (updated === count) return all;
  if (version !== current) throw new Error(`Expected JSON version ${current}, found ${version}`);
  updated++;
  return before + next + after;
 });
 if (updated !== count) throw new Error('Missing JSON version fields');
 return result;
}
writeFileSync('package.json', updateJsonVersions(packageText, 1));
const packageLock = readFileSync('package-lock.json', 'utf8');
const lockData = JSON.parse(packageLock);
if (lockData.version !== current || lockData.packages[''].version !== current)
 throw new Error('package-lock.json does not match package.json');
writeFileSync('package-lock.json', updateJsonVersions(packageLock, 2));

const tauri = readFileSync('src-tauri/tauri.conf.json', 'utf8');
const tauriNext = tauri.replace(/("version":\s*")([^"]+)(")/, (all, head, value, tail) => {
 if (value !== current) throw new Error(`tauri.conf.json version is ${value}, expected ${current}`);
 return head + next + tail;
});
writeFileSync('src-tauri/tauri.conf.json', tauriNext);

console.log(
 `${current} → ${next}; обновлены Cargo.toml, Cargo.lock (${names.join(', ')}), package.json, package-lock.json, tauri.conf.json`
);
