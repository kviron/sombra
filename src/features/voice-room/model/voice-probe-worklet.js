/* global AudioWorkletProcessor, registerProcessor */

class VoiceProbeProcessor extends AudioWorkletProcessor {
 constructor({processorOptions}) {
  super();
  this.threshold = processorOptions.threshold;
  this.firstFrame = true;
  this.done = false;
  this.continuous = processorOptions.continuous;
  this.energy = 0;
  this.length = 0;
  this.blocks = 0;
 }

 process(inputs) {
  if (this.done) return false;
  const channels = inputs[0];
  if (!channels?.[0]?.length) return true;
  if (this.firstFrame) {
   this.firstFrame = false;
   this.port.postMessage({event: 'audio_first_frame'});
  }
  let energy = 0;
  let length = 0;
  for (const channel of channels) {
   length += channel.length;
   for (const sample of channel) energy += sample * sample;
  }
  if (this.continuous) {
   this.energy += energy;
   this.length += length;
   if (++this.blocks === 32) {
    this.port.postMessage({event: 'audio_window', rms: Math.sqrt(this.energy / this.length)});
    this.energy = this.length = this.blocks = 0;
   }
   return true;
  }
  const rms = Math.sqrt(energy / length);
  if (rms < this.threshold) return true;
  this.done = true;
  this.port.postMessage({event: 'audio_first_signal', rms});
  return false;
 }
}

registerProcessor('sombra-voice-probe', VoiceProbeProcessor);
