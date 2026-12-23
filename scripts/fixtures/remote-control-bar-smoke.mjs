import React from 'react';
import {createRoot} from 'react-dom/client';
import '@/app/styles/index.css';
import {RemoteControlBar} from '@/features/voice-room/ui/remote-control-bar';

const h = React.createElement;
const phases = ['request', 'hosting', 'available', 'waiting', 'control'];
let requests = 0,
 grants = 0,
 stops = 0;
const panel = width =>
 h(
  'section',
  {style: {width, display: 'grid', alignContent: 'start', gap: 12}},
  h('h2', {style: {fontSize: 16, fontWeight: 600}}, width + ' px'),
  ...phases.map(phase =>
   h(RemoteControlBar, {
    key: phase,
    phase,
    name: 'TestParticipant',
    viewOnly: false,
    onRequest: () => requests++,
    onAllow: () => grants++,
    onStop: () => stops++
   })
  )
 );
const root = globalThis.document.createElement('main');
root.style.cssText =
 'display:flex;align-items:flex-start;justify-content:center;gap:24px;padding:24px;min-height:100vh;background:var(--background);color:var(--foreground)';
globalThis.document.body.appendChild(root);
createRoot(root).render(h(React.Fragment, null, panel(320), panel(620)));
async function check() {
 const bars = [...root.querySelectorAll('[data-remote-phase]')];
 if (bars.length !== 10) return setTimeout(check, 50);
 await globalThis.document.fonts.ready;
 await new Promise(resolve => globalThis.requestAnimationFrame(resolve));
 const problems = [];
 for (const bar of bars) {
  const box = bar.getBoundingClientRect();
  if (bar.scrollWidth > bar.clientWidth + 1) problems.push(bar.dataset.remotePhase + ' horizontal overflow');
  if (!bar.querySelector('[role=status]')?.textContent?.trim()) problems.push('missing status text');
  for (const button of bar.querySelectorAll('button')) {
   const b = button.getBoundingClientRect();
   if (
    b.left < box.left ||
    b.right > box.right ||
    b.top < box.top ||
    b.bottom > box.bottom ||
    !button.textContent.trim() ||
    button.disabled
   )
    problems.push('button not usable: ' + button.textContent);
   button.focus({preventScroll: true});
   if (globalThis.document.activeElement !== button || !button.matches(':focus-visible'))
    problems.push('keyboard focus unavailable');
  }
 }
 bars[0].querySelector('button').click(); // Synthetic clicks must not grant control.
 bars[2].querySelector('button').click(); // Synthetic clicks must not request control.
 bars[1].querySelector('button').click(); // Revoke is always allowed.
 if (grants !== 0 || requests !== 0 || stops !== 1) problems.push('unexpected authorization or revoke');
 bars[1].querySelector('button').focus({preventScroll: true});
 await fetch('/result', {
  method: 'POST',
  body: JSON.stringify({
   ok: problems.length === 0,
   problems,
   widths: [320, 620],
   bars: bars.length,
   focus: true,
   syntheticGrant: grants,
   syntheticRequest: requests,
   revoke: stops
  })
 });
}
void check();
