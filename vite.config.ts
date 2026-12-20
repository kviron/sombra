import {backendPreview} from './backend-preview.ts';
import {sceneEngineAsset} from './scene-engine-vite.ts';
import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
 server: {
  watch: {ignored: ['**/target/**', '**/data/**', '**/shots/**', '**/node_modules/**']},
  proxy: {'/api': 'http://127.0.0.1:3847'}
 },
 preview: {proxy: {'/api': 'http://127.0.0.1:3847'}},
 plugins: [backendPreview(), sceneEngineAsset(), react(), tailwindcss()],
 resolve: {
  // Keep asset URLs inside this worktree when node_modules is a Windows junction.
  preserveSymlinks: true,
  alias: {'@': fileURLToPath(new URL('./src', import.meta.url))}
 },
 base: './',
 build: {
  outDir: 'dist',
  rolldownOptions: {input: ['index.html', 'direct-message-popup.html', 'game-overlay.html']}
 }
});
