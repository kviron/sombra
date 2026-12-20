import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, resolve} from 'node:path';
import type {Plugin} from 'vite';

const dependency = 'webwallgl';
const moduleId = 'virtual:sombra-scene-engine';
const resolvedId = '\0' + moduleId;
const requireFromApp = createRequire(import.meta.url);

/** Read the package's declared standalone browser bundle as data, never execute it in Vite or the app origin. */
export function sceneEngineAsset(): Plugin {
 return {
  name: 'sombra-scene-engine',
  resolveId(id) {
   return id === moduleId ? resolvedId : undefined;
  },
  async load(id) {
   if (id !== resolvedId) return;
   let manifestPath: string;
   try {
    manifestPath = requireFromApp.resolve(dependency + '/package.json');
   } catch {
    this.error('The locked webwallgl dependency is missing. Run npm ci in the Sombra checkout.');
   }
   const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {main?: unknown};
   const main = manifest.main;
   // This package's import export is ESM. Its advertised script build is the default/main,
   // with no imports that would be blocked by the Scene iframe's offline CSP.
   if (typeof main !== 'string' || !/^\.\/[\w.-]+\.js$/.test(main))
    this.error('webwallgl no longer declares a standalone browser script. Re-review its sandbox integration.');
   const bundlePath = resolve(dirname(manifestPath), main);
   this.addWatchFile(bundlePath);
   return 'export default ' + JSON.stringify(await readFile(bundlePath, 'utf8')) + ';';
  }
 };
}
