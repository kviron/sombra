export const CLIPS_MUTED_KEY = 'sombra:clips-muted';
type ClipState = {muted: boolean; active: string | null};

/** Global sound preference, with at most one interacting clip per window. */
export function createClipPlayback(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
 let muted = true;
 try {
  muted = storage?.getItem(CLIPS_MUTED_KEY) !== 'false';
 } catch {
  /* Optional local preference. */
 }
 let state: ClipState = {muted, active: null};
 const listeners = new Set<() => void>();
 function update(next: ClipState) {
  if (next.muted === state.muted && next.active === state.active) return;
  state = next;
  listeners.forEach(listener => listener());
 }
 return {
  getSnapshot: () => state,
  subscribe(listener: () => void) {
   listeners.add(listener);
   return () => {
    listeners.delete(listener);
   };
  },
  activate(id: string) {
   update({...state, active: id});
  },
  deactivate(id: string) {
   if (state.active === id) update({...state, active: null});
  },
  toggleMuted() {
   const muted = !state.muted;
   try {
    storage?.setItem(CLIPS_MUTED_KEY, String(muted));
   } catch {
    /* Playback also works without storage. */
   }
   update({...state, muted});
  },
  syncMuted(value: string | null) {
   update({...state, muted: value !== 'false'});
  },
  refreshMuted() {
   if (!storage) return;
   try {
    update({...state, muted: storage.getItem(CLIPS_MUTED_KEY) !== 'false'});
   } catch {
    /* Preserve in-memory preference. */
   }
  }
 };
}
