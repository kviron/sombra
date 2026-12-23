/* global document */
// An opt-in local benchmark. It never outputs SDP, addresses, identities or audio.
export function joinTiming() {
 let start;
 const marks = {};
 function mark(name) {
  if (start !== undefined && marks[name] === undefined) marks[name] = Math.round(performance.now() - start);
 }
 return {
  begin() {
   start ??= performance.now();
  },
  mark,
  async finish(context, connections) {
   const meters = new Map();
   try {
    while (performance.now() - start < 12000 || start === undefined) {
     const pcs = connections.slice(0, 2);
     if (pcs.length === 2) {
      const reports = await Promise.all(pcs.map(pc => pc.getStats()));
      if (reports.every(report => [...report.values()].some(s => s.type === 'transport' && s.selectedCandidatePairId)))
       mark('bothSelectedPair');
      if (
       reports.every(report =>
        [...report.values()].some(s => s.type === 'inbound-rtp' && s.kind === 'audio' && s.packetsReceived > 0)
       )
      )
       mark('bothInboundRtp');
     }
     const outputs = [...document.querySelectorAll('audio')];
     if (
      outputs.length === 2 &&
      outputs.every(el => !el.paused && el.currentTime > 0 && el.srcObject?.getAudioTracks().length)
     ) {
      mark('bothPlaying');
      for (const el of outputs) {
       if (meters.has(el)) continue;
       const source = context.createMediaStreamSource(el.srcObject);
       const analyser = context.createAnalyser();
       source.connect(analyser);
       meters.set(el, {source, analyser});
      }
      if (
       outputs
        .map(el => meters.get(el))
        .every(({analyser}) => {
         const data = new Float32Array(analyser.fftSize);
         analyser.getFloatTimeDomainData(data);
         return data.some(v => Math.abs(v) > 0.005);
        })
      ) {
       const receiverHz = outputs.map(el => {
        const {analyser} = meters.get(el);
        const bins = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(bins);
        const peak = Math.max(...bins);
        return peak > -70 ? Math.round((bins.indexOf(peak) * context.sampleRate) / analyser.fftSize) : 0;
       });
       if (
        marks.bothInboundRtp !== undefined &&
        [440, 880].every(expected => receiverHz.some(actual => Math.abs(expected - actual) < 35))
       ) {
        mark('bothDecodedAtOutput');
        return {ok: true, joinTimingMs: marks, receiverHz};
       }
      }
     }
     await new Promise(resolve => setTimeout(resolve, 25));
    }
    return {ok: false, joinTimingMs: marks, error: 'No decoded output before timeout'};
   } finally {
    for (const {source, analyser} of meters.values()) {
     source.disconnect();
     analyser.disconnect();
    }
   }
  }
 };
}
