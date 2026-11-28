import assert from 'node:assert/strict';
import test from 'node:test';
import {inboundVoiceMilestones, summarizeVoiceStats, voiceStatsWindow} from './voice-inspection.ts';

test('distinguishes the first observed inbound packets from the first observed audio energy', () => {
 const silence = {packetsReceived: 12, totalAudioEnergy: 0, audioLevel: 0};
 assert.deepEqual(inboundVoiceMilestones(silence), {packets: true, energy: false});
 assert.deepEqual(inboundVoiceMilestones({...silence, totalAudioEnergy: 0.02}, silence), {
  packets: false,
  energy: true
 });
 assert.deepEqual(inboundVoiceMilestones({packetsReceived: 1, audioLevel: 0.02}, silence), {
  packets: true,
  energy: true
 });
});

test('selects the negotiated route and exposes only approved fields', () => {
 const records = [
  {id: 'transport', type: 'transport', selectedCandidatePairId: 'chosen'},
  {id: 'unused', type: 'candidate-pair', state: 'succeeded', nominated: true},
  {
   id: 'chosen',
   type: 'candidate-pair',
   localCandidateId: 'local',
   remoteCandidateId: 'other',
   currentRoundTripTime: 0.042
  },
  {
   id: 'local',
   type: 'local-candidate',
   candidateType: 'relay',
   protocol: 'udp',
   relayProtocol: 'tcp',
   address: '192.0.2.1',
   port: 3333
  },
  {id: 'other', type: 'remote-candidate', candidateType: 'srflx'},
  {id: 'rx', type: 'inbound-rtp', kind: 'audio', packetsReceived: 100, jitter: 0.007},
  {id: 'video', type: 'inbound-rtp', kind: 'video', packetsReceived: 100}
 ];
 const result = summarizeVoiceStats(records);
 assert.deepEqual(result.route, {local: 'relay', remote: 'srflx', protocol: 'udp', relayProtocol: 'tcp', rttMs: 42});
 assert.equal(result.audio.length, 1);
 assert.equal(result.audio[0].values.jitterMs, 7);
 assert.doesNotMatch(JSON.stringify(result), /192\.0\.2\.1|3333/);
});

test('computes windowed levels and counters and skips reset or missing fields', () => {
 const previous = {
  packetsReceived: 100,
  packetsLost: 2,
  totalAudioEnergy: 1,
  totalSamplesDuration: 4,
  jitterBufferDelay: 1,
  jitterBufferEmittedCount: 100
 };
 const current = {
  packetsReceived: 125,
  packetsLost: 1,
  totalAudioEnergy: 1.25,
  totalSamplesDuration: 5,
  jitterBufferDelay: 1.25,
  jitterBufferEmittedCount: 125
 };
 assert.deepEqual(voiceStatsWindow(current, previous), {packetsReceived: 25, rms: 0.5, jitterBufferMs: 10});
 assert.deepEqual(voiceStatsWindow(current, undefined), {});
});
