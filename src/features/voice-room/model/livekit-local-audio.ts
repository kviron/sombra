type Publication<T> = {
 mediaStreamTrack: T;
 mute: () => Promise<unknown>;
 unmute: () => Promise<unknown>;
 replaceTrack: (track: T) => Promise<unknown>;
};

/** Serialise publication, replacement, removal and mute operations. Sombra owns capture. */
export function createLiveKitLocalAudio<T extends {enabled: boolean}, P extends Publication<T>>({
 stopped,
 muted,
 publish,
 unpublish
}: {
 stopped: () => boolean;
 muted: () => boolean;
 publish: (track: T) => Promise<P>;
 unpublish: (publication: P) => Promise<unknown>;
}) {
 let current: P | undefined;
 let tail = Promise.resolve();
 function enqueue(task: () => Promise<void>) {
  const operation = tail.then(async () => {
   if (!stopped()) await task();
  });
  // A rejected operation must not prevent the owner's rollback or a subsequent device selection.
  tail = operation.catch(() => {});
  return operation;
 }
 async function applyMute() {
  if (!current || stopped()) return;
  const desired = muted();
  current.mediaStreamTrack.enabled = !desired;
  await (desired ? current.mute() : current.unmute());
  // An availability update during the async SDK operation is already queued. Keep capture closed
  // immediately even if an earlier SDK unmute just resolved.
  current.mediaStreamTrack.enabled = !muted() && !stopped();
 }
 return {
  get publication() {
   return current;
  },
  replace(track: T | null) {
   return enqueue(async () => {
    if (!track) {
     if (!current) return;
     current.mediaStreamTrack.enabled = false;
     await unpublish(current);
     current = undefined;
     return;
    }
    // LiveKit restores enabled from publication state after replacing the sender track.
    // Close the capture and publication first, then reopen only from the latest availability.
    track.enabled = false;
    if (!current) current = await publish(track);
    else if (current.mediaStreamTrack !== track) {
     await current.mute();
     if (stopped()) return;
     await current.replaceTrack(track);
    }
    await applyMute();
    if (stopped() && current) current.mediaStreamTrack.enabled = false;
   });
  },
  syncMute() {
   return enqueue(applyMute);
  }
 };
}
