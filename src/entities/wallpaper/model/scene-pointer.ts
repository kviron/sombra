type SceneInput = {type: 'scene-pointer'; u: number; v: number; buttons: 0 | 1} | {type: 'scene-pointer-leave'};

export function attachScenePointer(host: HTMLElement, enabled: () => boolean, send: (input: SceneInput) => void) {
 const layer = host.closest('[data-wallpaper-transition]');
 let held = false;
 let active = false;
 let move: PointerEvent | undefined;
 let raf = 0;
 const allowed = () =>
  enabled() &&
  layer?.getAttribute('data-wallpaper-transition') === 'presented' &&
  document.hasFocus() &&
  !document.hidden &&
  !document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]');
 const empty = (event: PointerEvent) =>
  event.target instanceof HTMLElement &&
  event.target.isConnected &&
  event.target.matches('[data-wallpaper-click-surface]') &&
  window.getSelection()?.isCollapsed !== false;
 const mouse = (event: PointerEvent) => event.isTrusted && event.isPrimary && event.pointerType === 'mouse';

 function clear() {
  cancelAnimationFrame(raf);
  raf = 0;
  move = undefined;
  held = false;
  if (active) send({type: 'scene-pointer-leave'});
  active = false;
 }
 function dispatch(event: PointerEvent) {
  if (!allowed() || !empty(event)) return clear();
  const {left, top, width, height} = host.getBoundingClientRect();
  const u = (event.clientX - left) / width;
  const v = (event.clientY - top) / height;
  if (!Number.isFinite(u) || !Number.isFinite(v) || u < 0 || u > 1 || v < 0 || v > 1) return clear();
  active = true;
  send({type: 'scene-pointer', u, v, buttons: held ? 1 : 0});
 }
 function onMove(event: PointerEvent) {
  if (!mouse(event)) return;
  if (held && !(event.buttons & 1)) held = false;
  move = event;
  if (raf) return;
  raf = requestAnimationFrame(() => {
   raf = 0;
   if (move) dispatch(move);
   move = undefined;
  });
 }
 function onDown(event: PointerEvent) {
  if (
   !mouse(event) ||
   event.button !== 0 ||
   event.buttons !== 1 ||
   event.defaultPrevented ||
   event.altKey ||
   event.ctrlKey ||
   event.metaKey ||
   event.shiftKey ||
   !allowed() ||
   !empty(event)
  )
   return;
  // Do not allow a queued pre-down sample to follow the down.
  cancelAnimationFrame(raf);
  raf = 0;
  move = undefined;
  held = true;
  dispatch(event);
 }
 function onUp(event: PointerEvent) {
  if (!held || !mouse(event) || event.button !== 0) return;
  cancelAnimationFrame(raf);
  raf = 0;
  move = undefined;
  held = false;
  dispatch(event);
 }
 const observer = new MutationObserver(() => {
  if (!allowed()) clear();
 });
 if (layer) observer.observe(layer, {attributes: true, attributeFilter: ['data-wallpaper-transition']});
 window.addEventListener('pointermove', onMove, {passive: true});
 window.addEventListener('pointerdown', onDown, {passive: true});
 window.addEventListener('pointerup', onUp, {capture: true, passive: true});
 window.addEventListener('pointercancel', clear, true);
 window.addEventListener('blur', clear);
 document.documentElement.addEventListener('pointerleave', clear);
 document.addEventListener('visibilitychange', clear);
 return {
  clear,
  dispose() {
   clear();
   observer.disconnect();
   window.removeEventListener('pointermove', onMove);
   window.removeEventListener('pointerdown', onDown);
   window.removeEventListener('pointerup', onUp, true);
   window.removeEventListener('pointercancel', clear, true);
   window.removeEventListener('blur', clear);
   document.documentElement.removeEventListener('pointerleave', clear);
   document.removeEventListener('visibilitychange', clear);
  }
 };
}
