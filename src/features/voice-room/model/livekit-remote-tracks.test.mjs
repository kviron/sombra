import assert from 'node:assert/strict';
import test from 'node:test';
import {liveKitRemoteTracks} from './livekit-remote-tracks.ts';

test('only the authorized assistant camera accompanies room audio', () => {
 const audio = {kind: 'audio'};
 const video = {kind: 'video'};
 const microphone = {track: {mediaStreamTrack: audio}};
 const camera = {isMuted: false, track: {mediaStreamTrack: video}};
 const publications = new Map([
  ['microphone', microphone],
  ['camera', camera]
 ]);
 const participant = {getTrackPublication: source => publications.get(source)};
 const participants = new Map([
  ['bot', participant],
  ['human', participant]
 ]);
 const sources = {Microphone: 'microphone', Camera: 'camera'};
 const assistant = {kind: 'assistant', client: 'bot', user: 'sombra'};

 assert.deepEqual(liveKitRemoteTracks({...assistant, client: 'missing'}, participants, sources), {
  audio: undefined,
  video: undefined
 });
 assert.deepEqual(liveKitRemoteTracks({client: 'human', user: 'other'}, participants, sources), {
  audio,
  video: undefined
 });
 assert.deepEqual(liveKitRemoteTracks(assistant, participants, sources), {audio, video});

 camera.isMuted = true;
 assert.deepEqual(liveKitRemoteTracks(assistant, participants, sources), {audio, video: undefined});
 camera.isMuted = false;
 publications.delete('camera');
 assert.deepEqual(liveKitRemoteTracks(assistant, participants, sources), {audio, video: undefined});

 publications.delete('microphone');
 const replacementVideo = {kind: 'video'};
 publications.set('camera', {isMuted: false, track: {mediaStreamTrack: replacementVideo}});
 assert.deepEqual(liveKitRemoteTracks(assistant, participants, sources), {audio: undefined, video: replacementVideo});
 publications.set('microphone', microphone);
 assert.deepEqual(liveKitRemoteTracks(assistant, participants, sources), {audio, video: replacementVideo});
});
