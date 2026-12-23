import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import '@/app/styles/index.css';
import {useWorkshopSearch} from '@/entities/wallpaper/model/workshop-search';
import {workshopService} from '@/entities/wallpaper/model/workshop-service';
import {WorkshopOnline} from '@/entities/wallpaper/ui/workshop-online';
import {TooltipProvider} from '@/shared/ui/tooltip';

const {document, performance} = globalThis;
const steps = [];
const requests = [];
let state,
 fail = true;
const originalNow = performance.now.bind(performance);
let offset = 0;
// Only the fixture accelerates the normal 2100 ms network throttle. All requests are mocked.
performance.now = () => originalNow() + offset;
workshopService.status = async () => ({configured: true, items: [], catalogFilters: true});
workshopService.search = async request => {
 requests.push({...request});
 offset += 2200;
 const index = request.cursor ? Number(request.cursor.slice(1)) : 0;
 if (index === 4 && fail) {
  fail = false;
  throw Error('fixture transient');
 }
 const items =
  index === 1
   ? []
   : Array.from({length: 24}, (_, i) => ({
      id: String(index * 24 + i + 1),
      title: 'Fixture ' + (index * 24 + i + 1),
      tags: [],
      previewUrl: null
     }));
 return {configured: true, catalogFilters: true, items, nextCursor: index === 7 ? null : 'p' + (index + 1)};
};
function App() {
 const search = useWorkshopSearch(true, 'fixture');
 state = search;
 return h(TooltipProvider, null, h(WorkshopOnline, {search, columns: 3, onApply: () => {}, busyApplying: false}));
}
const root = document.createElement('main');
root.style.cssText = 'max-width:1000px;margin:auto;padding:16px';
document.body.appendChild(root);
createRoot(root).render(h(App));
const wait = async predicate => {
 for (let i = 0; i < 200; i++) {
  if (predicate()) return;
  await new Promise(resolve => setTimeout(resolve, 10));
 }
 throw Error('Timed out: ' + JSON.stringify({steps, requests: requests.slice(-4), count: state?.items.length}));
};
const more = () =>
 [...root.querySelectorAll('button')].find(button =>
  /\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u044c \u0435\u0449[\u0435\u0451]|\u041f\u043e\u0432\u0442\u043e\u0440\u0438\u0442\u044c/.test(
   button.textContent
  )
 );
async function run() {
 await wait(() => state?.visible?.cursor === 'p1' && !!more());
 for (let index = 1; index <= 7; index++) {
  await wait(() => more() && !more().disabled);
  more().click();
  if (index === 4) {
   await wait(() => state.visible?.error);
   if (state.items.length !== 72) throw Error('error lost earlier items');
   await wait(() => more() && !more().disabled);
   more().click();
  }
  await wait(() => state?.visible?.requested === 'p' + index && !state.pagePending && !state.visible.error);
  steps.push({page: index + 1, count: state.items.length, more: !!more() && !more().disabled});
  if (index < 7 && !more()) throw Error('pagination terminated before Steam nextCursor=null');
 }
 if (state.items.length !== 168 || more()) throw Error('expected final 168 unique and no button');
 // Switching sort away and back must start first page each time, not p7.
 state.selectSort('recent');
 await wait(
  () =>
   state.sort === 'recent' &&
   state.visible &&
   !state.pagePending &&
   state.visible.requested === undefined &&
   state.items.length === 24
 );
 state.selectSort('relevance');
 await wait(
  () =>
   state.sort === 'relevance' &&
   state.visible &&
   !state.pagePending &&
   state.visible.requested === undefined &&
   state.items.length === 24
 );
 if (requests.at(-2).cursor || requests.at(-1).cursor) throw Error('stale cursor reused on A→B→A');
 return {ok: true, steps, lastRequests: requests.slice(-2)};
}
run()
 .catch(error => ({ok: false, error: String(error), steps}))
 .then(report => fetch('/result', {method: 'POST', body: JSON.stringify(report)}));
