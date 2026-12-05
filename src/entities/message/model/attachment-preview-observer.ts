type VisibilityListener = (visible: boolean) => void;
type ViewportObserver = {observer: IntersectionObserver; listeners: Map<Element, VisibilityListener>};

// One observer per viewport and margin, independent of the number of photos in the history.
const byViewport = new WeakMap<Element | Document, Map<string, ViewportObserver>>();

export function observeAttachmentVisibility(
 root: Element | null,
 element: Element,
 margin: string,
 listener: VisibilityListener
) {
 const key = root ?? document;
 let margins = byViewport.get(key);
 if (!margins) {
  margins = new Map();
  byViewport.set(key, margins);
 }
 let shared = margins.get(margin);
 if (!shared) {
  const listeners = new Map<Element, VisibilityListener>();
  const observer = new IntersectionObserver(
   entries => {
    for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
   },
   {root, rootMargin: margin}
  );
  shared = {observer, listeners};
  margins.set(margin, shared);
 }
 const {observer, listeners} = shared;
 listeners.set(element, listener);
 observer.observe(element);
 return {
  recheck: () => {
   if (listeners.get(element) !== listener) return;
   observer.unobserve(element);
   observer.observe(element);
  },
  disconnect: () => {
   if (listeners.get(element) !== listener) return;
   listeners.delete(element);
   observer.unobserve(element);
   if (!listeners.size) {
    observer.disconnect();
    margins.delete(margin);
   }
  }
 };
}
