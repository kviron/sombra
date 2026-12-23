/** Brief startup polling burst; steady-state calls keep the normal presence cadence. */
export function createJoinPollCadence(started: number) {
 let until = started + 3000;
 let members = new Set<string>();
 const connected = new Set<string>();
 return {
  update(ids: string[], now: number) {
   const next = new Set(ids);
   for (const id of next) if (!members.has(id)) until = now + 3000;
   for (const id of members) if (!next.has(id)) connected.delete(id);
   members = next;
  },
  state(id: string, value: string | null) {
   if (value === 'connected') connected.add(id);
   else connected.delete(id);
  },
  interval(now: number) {
   const waiting = !members.size || [...members].some(id => !connected.has(id));
   return waiting && now < until ? 200 : members.size ? 700 : 1000;
  }
 };
}
