import {parse, type DefaultTreeAdapterTypes as Html} from 'parse5';

export class WorkshopWebRuntimeRequired extends Error {}

export const missingWebFiles = 'Не удалось открыть локальные файлы веб-обоев. Текущий фон не изменён.';

export const workshopWebMime = 'application/x-sombra-workshop-web+json';

const magic = 'SOMBRA-WEB/1\n';
const maxHtml = 256 * 1024;
const maxCss = 512 * 1024;
// A scripted Web envelope shares the ordinary native asset limit. Keep a
// separate smaller limit for expanded data URLs in the CSS-only document.
const maxEnvelope = 32 * 1024 * 1024;
const maxImages = (maxEnvelope / 4) * 3;
const maxDocument = 12 * 1024 * 1024;
const maxElements = 1200;
const maxDepth = 28;
const rasterMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const harmlessTags = new Set([
 'address',
 'article',
 'aside',
 'b',
 'bdi',
 'bdo',
 'blockquote',
 'br',
 'caption',
 'cite',
 'code',
 'dd',
 'div',
 'dl',
 'dt',
 'em',
 'figcaption',
 'figure',
 'footer',
 'h1',
 'h2',
 'h3',
 'h4',
 'h5',
 'h6',
 'header',
 'hr',
 'i',
 'img',
 'li',
 'main',
 'mark',
 'ol',
 'p',
 'pre',
 's',
 'section',
 'small',
 'span',
 'strong',
 'sub',
 'sup',
 'table',
 'tbody',
 'td',
 'tfoot',
 'th',
 'thead',
 'tr',
 'u',
 'ul'
]);
const activeTags = new Set([
 'script',
 'iframe',
 'object',
 'embed',
 'canvas',
 'frame',
 'frameset',
 'portal',
 'fencedframe'
]);
const policy = (nonce: string) =>
 [
  "default-src 'none'",
  `script-src 'nonce-${nonce}'`,
  "style-src 'unsafe-inline'",
  'img-src data:',
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "font-src 'none'",
  "media-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
 ].join('; ');
type Raster = {name: string; mime: string; base64: string};
type Style = {name: string; text: string};
type Envelope = {
 version: 1;
 html: string;
 styles: Style[];
 images: Raster[];
 scripts?: Style[];
 scripts_unavailable?: boolean;
};

function nameOf(raw: string) {
 const name = raw.replace(/^\.\//, '');
 const segments = name.split('/');
 return segments.every(
  part => /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,253}$/.test(part) && !part.endsWith('.') && !part.endsWith(' ')
 )
  ? segments.join('/').toLowerCase()
  : undefined;
}

// Compare declarations to archived resources only. This opens no URLs; a
// renderer may still reject unserved requests independently of this preflight.
const nativeOrigin = 'https://sombra-wallpaper.invalid/';
const nativeEntry = nativeOrigin + '__sombra_entry.html';

function nativeScriptUrl(name: string) {
 // The helper escapes path segments separately; it doesn't route arbitrary URLs.
 const parts = name.split('/');
 if (parts.every(part => /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,252}[A-Za-z0-9]$/.test(part)) && /\.(?:js|mjs)$/i.test(name))
  return nativeOrigin + parts.map(encodeURIComponent).join('/');
}

function requiredScriptUrl(source: string) {
 try {
  return new URL(source, nativeEntry).href;
 } catch {
  return '';
 }
}

function requireBundledScripts(source: Html.Document, project: Envelope) {
 const urls = new Set(
  Array.isArray(project.scripts)
   ? project.scripts.flatMap(item =>
      typeof item?.name === 'string' && typeof item.text === 'string' ? [nativeScriptUrl(item.name)] : []
     )
   : []
 );
 const pending: Html.Node[] = [source];
 while (pending.length) {
  const node = pending.pop()!;
  if (element(node) && node.tagName === 'script') {
   const src = attr(node, 'src');
   if (src !== undefined && !urls.has(requiredScriptUrl(src))) throw new Error(missingWebFiles);
  }
  if ('childNodes' in node) for (const child of node.childNodes) pending.push(child);
 }
}

function readEnvelope(text: string): Envelope {
 if (!text.startsWith(magic) || text.length > maxEnvelope) throw new Error('Веб-проект больше допустимого размера.');
 const value = JSON.parse(text.slice(magic.length)) as Partial<Envelope> | null;
 if (
  value?.version !== 1 ||
  typeof value.html !== 'string' ||
  value.html.length > maxHtml ||
  !Array.isArray(value.styles) ||
  value.styles.length > 12 ||
  !Array.isArray(value.images) ||
  value.images.length > 24
 )
  throw new Error('Не удалось прочитать веб-проект.');
 let size = 0;
 const names = new Set<string>();
 for (const style of value.styles) {
  const name = typeof style?.name === 'string' && nameOf(style.name);
  if (!name || !name.endsWith('.css') || names.has(name) || typeof style.text !== 'string')
   throw new Error('Некорректный файл стилей.');
  names.add(name);
  size += style.text.length;
 }
 if (size > maxCss) throw new Error('Стили веб-проекта больше допустимого размера.');
 size = 0;
 for (const image of value.images) {
  const name = typeof image?.name === 'string' && nameOf(image.name);
  if (
   !name ||
   names.has(name) ||
   !rasterMimes.has(image.mime) ||
   typeof image.base64 !== 'string' ||
   image.base64.length > maxEnvelope ||
   !/^[A-Za-z0-9+/]+={0,2}$/.test(image.base64)
  )
   throw new Error('Некорректный ресурс веб-проекта.');
  names.add(name);
  size += image.base64.length;
 }
 if (size > Math.ceil(maxImages / 3) * 4 + 24 * 4) throw new Error('Ресурсы веб-проекта больше допустимого размера.');
 return value as Envelope;
}

// Keep only common declarative CSS function forms. Unrecognized or obfuscated resource
// forms are rejected rather than relying solely on browser request enforcement.
const cssFunctions = new Set(
 'calc min max clamp var env rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix linear-gradient radial-gradient conic-gradient repeating-linear-gradient repeating-radial-gradient repeating-conic-gradient translate translate3d translatex translatey translatez rotate rotate3d rotatex rotatey rotatez scale scale3d scalex scaley scalez skew skewx skewy matrix matrix3d perspective cubic-bezier steps linear blur brightness contrast drop-shadow grayscale hue-rotate invert opacity saturate sepia inset circle ellipse polygon repeat minmax fit-content attr not is where has nth-child nth-last-child nth-of-type nth-last-of-type lang'.split(
  ' '
 )
);
const cssAtRules = new Set(['keyframes', '-webkit-keyframes', 'media', 'supports', 'container']);

function localCss(
 text: string,
 images: ReadonlyMap<string, string>,
 remaining: number,
 inline = false,
 source = nativeEntry
) {
 // Remove comments before scanning. Do not allow CSS escapes, secondary token syntaxes,
 // or any function/at-rule that is not deliberately included here.
 const uncommented = text.replace(/\/\*[\s\S]*?\*\//g, '');
 const local = inline ? uncommented.replace(/!\s*important/gi, '') : uncommented;
 if (local.includes('\\')) return '';
 for (const token of local.matchAll(/@([a-z-]+)|([a-z0-9_-]+)\s*\(/gi)) {
  if (token[1] && !cssAtRules.has(token[1].toLowerCase())) return '';
  if (token[2] && token[2].toLowerCase() !== 'url' && !cssFunctions.has(token[2].toLowerCase())) return '';
 }
 let size = local.length;
 if (size > remaining) throw new Error('Стили веб-проекта больше допустимого размера.');
 return local.replace(
  /url\(\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^()\s"'\\]+))\s*\)/gi,
  (original, double, single, plain) => {
   const raw = double ?? single ?? plain;
   let resource: string | undefined;
   if (typeof raw === 'string' && !raw.startsWith('/') && !/[:?#\\]/.test(raw)) {
    try {
     const url = new URL(raw, source);
     if (url.origin === new URL(nativeOrigin).origin)
      resource = nameOf(url.pathname.slice(1).split('/').map(decodeURIComponent).join('/'));
    } catch {
     /* invalid asset references do not load anything */
    }
   }
   const image = images.get(resource ?? '');
   const replacement = image ? 'url("' + image + '")' : 'url("data:,")';
   size += replacement.length - original.length;
   if (size > remaining) throw new Error('Стили веб-проекта больше допустимого размера.');
   return replacement;
  }
 );
}

const receivePlayback =
 "addEventListener('message',e=>{if(e.source===parent&&e.data?.type==='sombra-web-playback'&&typeof e.data.paused==='boolean')document.documentElement.toggleAttribute('data-sombra-paused',e.data.paused)})";

const element = (node: Html.Node): node is Html.Element => 'tagName' in node;
const attr = (node: Html.Element, name: string) => node.attrs.find(a => a.name === name)?.value;
const textOf = (node: Html.Element) =>
 node.childNodes.flatMap(child => ('value' in child ? [child.value] : [])).join('');

/** A DOM-free parser sees untrusted source; only allowlisted fresh DOM nodes can be serialized. */
export function buildWorkshopWebDocument(text: string): string {
 const project = readEnvelope(text);
 const requireRuntime = (message: string): never => {
  if (project.scripts_unavailable === true) throw new Error(missingWebFiles);
  throw new WorkshopWebRuntimeRequired(message);
 };
 const images = new Map(
  project.images.map(item => [nameOf(item.name)!, 'data:' + item.mime + ';base64,' + item.base64])
 );
 const styles = new Map(project.styles.map(item => [nameOf(item.name)!, item.text]));
 const source = parse(project.html, {scriptingEnabled: false});
 requireBundledScripts(source, project);
 const root = source.childNodes.find(node => element(node) && node.tagName === 'html') as Html.Element;
 const head = root.childNodes.find(node => element(node) && node.tagName === 'head') as Html.Element;
 const body = root.childNodes.find(node => element(node) && node.tagName === 'body') as Html.Element;
 const scratch = document.createElement('template');
 const inert = scratch.content.ownerDocument;
 const output = inert.createElement('html');
 const content = inert.createElement('body');
 const css: string[] = [];
 let cssSize = 0;
 let count = 0;
 let outputSize = 0;
 let usableInlineStyle = false;
 let authoredCss = false;
 let declaredStylesheet = false;

 const addCss = (raw: string, source?: string) => {
  authoredCss = true;
  cssSize += raw.length;
  if (cssSize > maxCss) throw new Error('Веб-проект больше допустимого размера.');
  const rewritten = localCss(raw, images, maxDocument - outputSize, false, source);
  if (!rewritten.trim()) return;
  const parsed = new CSSStyleSheet();
  parsed.replaceSync(rewritten);
  if (!parsed.cssRules.length) return;
  outputSize += rewritten.length;
  if (outputSize > maxDocument) throw new Error('Веб-проект больше допустимого размера.');
  css.push(rewritten.replaceAll('<', '\\3C '));
 };
 const copyAttrs = (from: Html.Element, to: HTMLElement) => {
  if (from.attrs.some(attribute => attribute.name.startsWith('on')))
   requireRuntime(
    'Этот веб-проект требует JavaScript или встроенной страницы. Доступно статичное превью, если оно есть.'
   );
  for (const name of ['id', 'class', 'lang', 'dir', 'title', 'alt']) {
   const value = attr(from, name);
   if (value !== undefined && value.length <= 512) to.setAttribute(name, value);
  }
  const style = attr(from, 'style');
  if (style) {
   authoredCss = true;
   const rewritten = localCss(style, images, maxDocument - outputSize, true);
   if (rewritten.trim()) {
    to.setAttribute('style', rewritten);
    if (to.style.length) {
     usableInlineStyle = true;
     outputSize += rewritten.length;
     if (outputSize > maxDocument) throw new Error('Веб-проект больше допустимого размера.');
    } else to.removeAttribute('style');
   }
  }
 };

 const visit = (target: Node, child: Html.ChildNode, depth: number) => {
  count++;
  if (count > maxElements || depth > maxDepth) throw new Error('Веб-проект больше допустимого размера.');
  if ('value' in child) {
   outputSize += child.value.length;
   if (outputSize > maxDocument) throw new Error('Веб-проект больше допустимого размера.');
   target.appendChild(inert.createTextNode(child.value));
   return;
  }
  if (!element(child)) return;
  const tag = child.tagName;
  if (tag === 'script' || tag === 'canvas' || child.attrs.some(attribute => attribute.name.startsWith('on'))) {
   requireRuntime('Этот веб-проект требует JavaScript. Доступно статичное превью, если оно есть.');
  }
  if (activeTags.has(tag))
   throw new Error(
    'Этот веб-проект требует JavaScript или встроенной страницы. Доступно статичное превью, если оно есть.'
   );
  if (child.namespaceURI !== 'http://www.w3.org/1999/xhtml') return;
  if (tag === 'style') {
   declaredStylesheet = true;
   addCss(textOf(child));
   return;
  }
  if (tag === 'link') {
   if (attr(child, 'rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) {
    authoredCss = true;
    declaredStylesheet = true;
    const name = nameOf(attr(child, 'href') ?? '');
    if (name) {
     const stylesheet = styles.get(name);
     if (!stylesheet) throw new Error('В веб-проекте нет совместимых локальных стилей.');
     addCss(stylesheet, new URL(name.split('/').map(encodeURIComponent).join('/'), nativeEntry).href);
    }
   }
   return;
  }
  if (!harmlessTags.has(tag)) return;
  const clean = inert.createElement(tag);
  copyAttrs(child, clean);
  if (tag === 'img') {
   const src = images.get(nameOf(attr(child, 'src') ?? '') ?? '');
   if (!src) return;
   outputSize += src.length;
   if (outputSize > maxDocument) throw new Error('Веб-проект больше допустимого размера.');
   clean.setAttribute('src', src);
  }
  target.appendChild(clean);
  for (const nested of child.childNodes) visit(clean, nested, depth + 1);
 };
 copyAttrs(root, output);
 copyAttrs(body, content);
 for (const child of head.childNodes) visit(scratch.content, child, 0);
 for (const child of body.childNodes) visit(content, child, 0);
 if (
  (!content.textContent?.trim() && !content.querySelector('img, hr') && !css.length && !usableInlineStyle) ||
  (authoredCss && !css.length && !usableInlineStyle) ||
  (declaredStylesheet && !css.length)
 )
  throw new Error('В веб-проекте нет совместимых локальных стилей.');
 const markup = content.outerHTML;
 if (outputSize + markup.length > maxDocument * 2) throw new Error('Веб-проект больше допустимого размера.');
 const rootTag = output.outerHTML.replace('</html>', '');
 const nonce = crypto.randomUUID();
 return (
  '<!doctype html>' +
  rootTag +
  '<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
  policy(nonce) +
  '"><meta name="referrer" content="no-referrer"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden}' +
  '@layer sombra-motion{@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-play-state:paused!important;transition:none!important}}' +
  'html[data-sombra-paused] *,html[data-sombra-paused] *::before,html[data-sombra-paused] *::after,html[data-sombra-paused],html[data-sombra-paused]::before,html[data-sombra-paused]::after{animation-play-state:paused!important;transition:none!important}}' +
  '</style><style>' +
  css.join('\n') +
  '</style><script nonce="' +
  nonce +
  '">' +
  receivePlayback +
  '</script></head>' +
  markup +
  '</html>'
 );
}

export async function readWorkshopWebDocument(blob: Blob) {
 if (blob.type !== workshopWebMime || !blob.size || blob.size > maxEnvelope)
  throw new Error('Недопустимый веб-проект.');
 return buildWorkshopWebDocument(await blob.text());
}
