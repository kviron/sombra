import assert from 'node:assert/strict';
import {test} from 'node:test';
import {makeVoiceDiagnosticReport} from './voice-diagnostic-report.ts';

test('sends only the documented numeric measurements and allowed events', () => {
 const probe = {
  startedAt: '2026-11-29T17:45:00.000Z',
  entries: [
   {elapsedMs: 4, event: 'microphone_opened', data: {deviceId: 'private'}},
   {elapsedMs: 8, event: 'audio_first_signal', data: {stage: 'capture', value: 0.01}},
   {elapsedMs: 10, event: 'marker', data: {event: 'not_heard', label: 'private'}},
   {elapsedMs: 12, event: 'playback_started', data: {slot: 1, text: 'private'}},
   {elapsedMs: 14, event: 'ice_state', data: {slot: 1, state: 'connected', address: 'private'}},
   {elapsedMs: 800, event: 'not_an_allowed_event', data: {room: 'private'}},
   {
    elapsedMs: 1000,
    event: 'sample',
    data: {
     callId: 'private',
     levels: {inputRms: 0.02, afterNoiseRms: 0.01, outgoingRms: 0.04},
     output: {muted: true},
     sources: [
      {
       audio: [
        {type: 'outbound-rtp', window: {packetsSent: 50}, values: {packetsSent: 1234}},
        {type: 'inbound-rtp', window: {packetsReceived: 42, rms: 0.03}, values: {audioLevel: 0.9}},
        {type: 'inbound-rtp', window: {packetsReceived: 4}, values: {audioLevel: 0.08}}
       ]
      }
     ]
    }
   }
  ]
 };
 assert.deepEqual(makeVoiceDiagnosticReport(probe), {
  startedAt: Date.parse(probe.startedAt),
  events: [
   {ms: 4, kind: 'microphone_opened'},
   {ms: 8, kind: 'capture_signal'},
   {ms: 10, kind: 'not_heard'},
   {ms: 12, kind: 'playback_started', slot: 1},
   {ms: 14, kind: 'ice_connected', slot: 1}
  ],
  samples: [
   {ms: 1000, input: 0.02, filtered: 0.01, outgoing: 0.04, inbound: 0.08, sent: 50, received: 46, playbackMuted: true}
  ]
 });
});

test('only includes measurements inside the capture window and caps report length', () => {
 const entries = Array.from({length: 160}, (_, elapsedMs) => ({
  elapsedMs,
  event: 'sample',
  data: {levels: {inputRms: NaN, outgoingRms: -1}, sources: []}
 })).reverse();
 const result = makeVoiceDiagnosticReport({
  startedAt: '2026-11-29T17:45:00.000Z',
  entries: [...entries, {elapsedMs: -1, event: 'completed'}, {elapsedMs: 130001, event: 'completed'}]
 });
 assert.equal(result.samples.length, 100);
 assert.equal(result.samples[0].ms, 0);
 assert.equal(result.samples[0].input, null);
 assert.equal(result.samples[0].outgoing, null);
 assert.deepEqual(result.events, []);
});

test('omits peer telemetry throughout a multi-participant capture', () => {
 const source = {audio: [{type: 'inbound-rtp', window: {rms: 0.8, packetsReceived: 50}}]};
 const report = makeVoiceDiagnosticReport({
  startedAt: '2026-11-29T17:45:00.000Z',
  entries: [
   {elapsedMs: 500, event: 'inbound_first_audio_energy', data: {slot: 1}},
   {elapsedMs: 1000, event: 'sample', data: {transport: 'p2p', sources: [source]}},
   {elapsedMs: 2000, event: 'sample', data: {transport: 'p2p', sources: [source, source]}}
  ]
 });
 assert.deepEqual(report.events, [{ms: 2000, kind: 'multiple_peers'}]);
 assert.deepEqual(
  report.samples.map(({inbound, received}) => [inbound, received]),
  [
   [null, 0],
   [null, 0]
  ]
 );
});

test('room reports keep receiver and player evidence separate from RTP silence', () => {
 const probe = {
  startedAt: '2026-11-30T00:00:00Z',
  entries: [
   {
    elapsedMs: 1000,
    event: 'sample',
    data: {
     playback: [
      {slot: 1, decoded: 0.12, output: 0, state: 'paused', sink: 'selected', deviceId: 'private'},
      {slot: 2, decoded: null, output: null, state: 'waiting', sink: 'default'}
     ],
     sources: [
      {
       slot: 1,
       route: {local: 'relay', protocol: 'udp', rttMs: 52, address: 'private'},
       audio: [
        {
         type: 'inbound-rtp',
         values: {audioLevel: 0, jitterMs: 4},
         window: {packetsReceived: 48, packetsLost: 2, concealedSamples: 640, jitterBufferMs: 28}
        }
       ]
      }
     ]
    }
   },
   {elapsedMs: 900, event: 'camera_on'},
   {elapsedMs: 950, event: 'ice_connected', data: {slot: 1}}
  ]
 };
 const report = makeVoiceDiagnosticReport(probe, true, true);
 assert.equal(report.samples[0].inbound, 0);
 assert.deepEqual(report.samples[0].peers, [
  {
   slot: 1,
   inbound: 0,
   sent: 0,
   received: 48,
   playback: {decoded: 0.12, output: 0, state: 'paused', sink: 'selected'},
   network: {route: 'relay', protocol: 'udp', rttMs: 52, jitterMs: 4, bufferMs: 28, lost: 2, concealed: 640}
  },
  {
   slot: 2,
   inbound: null,
   sent: 0,
   received: 0,
   playback: {decoded: null, output: null, state: 'waiting', sink: 'default'}
  }
 ]);
 assert.deepEqual(report.events, [
  {ms: 900, kind: 'camera_on'},
  {ms: 950, kind: 'ice_connected', slot: 1}
 ]);
 assert.equal(makeVoiceDiagnosticReport(probe, true).samples[0].peers[0].playback, undefined);
});
