/** Local renderer identity for a specific monitor track; never part of SDP or signaling. */
export function createPresentationIdentity() {
 const monitors = new WeakMap<MediaStreamTrack, {id: string; current: () => boolean}>();
 return {
  bind(source: string, id: string, track: MediaStreamTrack, current: () => boolean) {
   if (source.startsWith('monitor:')) monitors.set(track, {id, current});
  },
  idFor(track: MediaStreamTrack) {
   const entry = monitors.get(track);
   return entry && track.readyState === 'live' && !track.muted && entry.current() ? entry.id : undefined;
  }
 };
}
