/* global document, location, Option */
const form = document.querySelector('#invoke');
const select = document.querySelector('#tool');
const args = document.querySelector('#args');
const description = document.querySelector('#description');
const status = document.querySelector('#status');
const result = document.querySelector('#result');
const submit = form.querySelector('button');
const threadId = crypto.randomUUID();
const tools = new Map();
const remembered = {};
const panelKey = location.hash.slice(1);
const headers = {'X-Sombra-Panel': panelKey};

function chooseTool() {
 const tool = tools.get(select.value);
 description.textContent = tool?.description ?? '';
 const props = tool?.inputSchema?.properties ?? {};
 const defaults = Object.fromEntries(
  Object.entries(props).flatMap(([name, spec]) => {
   if (name in remembered) return [[name, remembered[name]]];
   if (!tool.inputSchema.required?.includes(name)) return [];
   return [[name, spec.enum?.[0] ?? (spec.type === 'string' ? '' : null)]];
  })
 );
 args.value = JSON.stringify(defaults, null, 2);
}

async function connect() {
 try {
  const response = await fetch('/tools', {headers});
  if (!response.ok) throw new Error();
  for (const tool of (await response.json()).tools) {
   tools.set(tool.name, tool);
   select.add(new Option(tool.name, tool.name));
  }
  chooseTool();
  submit.disabled = !tools.size;
 } catch {
  status.textContent = 'MCP недоступен. Проверьте переключатель в Sombra и обновите страницу.';
 }
}

function handleEvent(event) {
 if (event.type === 'RUN_STARTED') status.textContent = 'Вызов запущен.';
 if (event.type === 'TOOL_CALL_RESULT') {
  const data = JSON.parse(event.content);
  result.textContent = JSON.stringify(data, null, 2);
  if (data && typeof data === 'object') {
   for (const key of ['callId', 'roomId', 'probeId']) {
    if (data[key]) remembered[key] = data[key];
   }
  }
 }
 if (event.type === 'RUN_FINISHED') status.textContent = 'Вызов завершён.';
 if (event.type === 'RUN_ERROR') status.textContent = event.message;
}

select.addEventListener('change', chooseTool);
form.addEventListener('submit', async event => {
 event.preventDefault();
 let parsed;
 try {
  parsed = JSON.parse(args.value);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
 } catch {
  status.textContent = 'Аргументы должны быть объектом JSON.';
  return;
 }
 submit.disabled = true;
 result.textContent = '';
 try {
  const response = await fetch('/agent', {
   method: 'POST',
   headers: {...headers, 'Content-Type': 'application/json', Accept: 'text/event-stream'},
   body: JSON.stringify({
    threadId,
    runId: crypto.randomUUID(),
    messages: [{id: crypto.randomUUID(), role: 'user', content: select.value}],
    state: {},
    tools: [],
    context: [],
    forwardedProps: {name: select.value, arguments: parsed}
   })
  });
  if (!response.ok) throw new Error();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  while (true) {
   const {value, done} = await reader.read();
   if (done) break;
   rest += value;
   const frames = rest.split('\n\n');
   rest = frames.pop();
   for (const frame of frames) if (frame.startsWith('data: ')) handleEvent(JSON.parse(frame.slice(6)));
  }
 } catch {
  status.textContent = 'Не удалось выполнить вызов через панель.';
 } finally {
  submit.disabled = false;
 }
});
await connect();
