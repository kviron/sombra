import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {runInNewContext} from 'node:vm';
import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';

test('only the blank Home surface, not the new-chat control, opts into wallpaper clicks', () => {
 const source = readFileSync(new URL('./chat-transcript.tsx', import.meta.url), 'utf8');
 const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022}
 });
 const require = createRequire(import.meta.url);
 const module = {exports: {}};
 runInNewContext(outputText, {
  exports: module.exports,
  require(name) {
   if (name === 'react' || name === 'react/jsx-runtime') return require(name);
   if (name === '@/shared/ui/button') return {Button: props => createElement('button', props)};
   if (name === 'lucide-react') return {MessageCirclePlus: () => createElement('svg')};
   return {};
  }
 });
 const html = renderToStaticMarkup(
  createElement(module.exports.ChatTranscript, {
   nav: {home: true},
   chat: {},
   state: {dialogs: []},
   messages: {},
   onNewDialog() {}
  })
 );
 assert.match(html, /^<div[^>]*data-wallpaper-click-surface="true"><div/);
 assert.equal((html.match(/data-wallpaper-click-surface/g) ?? []).length, 1);
 assert.match(html, /<button>Новый чат<\/button>/);
});
