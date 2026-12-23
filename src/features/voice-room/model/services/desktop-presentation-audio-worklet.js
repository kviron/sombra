/* global AudioWorkletProcessor, registerProcessor */
// 48 kHz stereo. Keep latency bounded even if IPC or renderer scheduling stalls.
class PresentationOutput extends AudioWorkletProcessor {
 constructor() {
  super();
  this.ring = new Float32Array(2 * 5760);
  this.read = 0;
  this.length = 0;
  this.port.onmessage = ({data}) => {
   if (!(data instanceof Float32Array) || data.length % 2 !== 0) return;
   const start = Math.max(0, data.length - this.ring.length);
   for (let i = start; i < data.length; i += 2) {
    if (this.length === this.ring.length) {
     this.read = (this.read + 2) % this.ring.length;
     this.length -= 2;
    }
    const at = (this.read + this.length) % this.ring.length;
    this.ring[at] = Number.isFinite(data[i]) ? data[i] : 0;
    this.ring[at + 1] = Number.isFinite(data[i + 1]) ? data[i + 1] : 0;
    this.length += 2;
   }
   this.port.postMessage('ready');
  };
 }
 process(_, outputs) {
  const [left, right] = outputs[0] ?? [];
  if (!left || !right) return true;
  for (let i = 0; i < left.length; i++) {
   left[i] = this.length ? this.ring[this.read] : 0;
   right[i] = this.length ? this.ring[this.read + 1] : 0;
   if (this.length) {
    this.read = (this.read + 2) % this.ring.length;
    this.length -= 2;
   }
  }
  return true;
 }
}
registerProcessor('sombra-presentation-audio', PresentationOutput);
