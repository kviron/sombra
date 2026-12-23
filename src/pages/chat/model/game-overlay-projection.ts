import type {RoomMusicModel, Voice} from '@/features/voice-room';
import type {ChatState} from '@/shared/types';
import type {GameOverlaySnapshot} from '@/shared/types/game-overlay';
import {projectOverlay} from './game-overlay-rules';

export type OverlayBridgeOptions = {
 state: ChatState | null;
 voice: Voice;
 music: RoomMusicModel;
 participantsOnlyWhenOpen: boolean;
 volumeForUser: (user: string) => number;
 setUserVolume: (user: string, value: number) => void;
 refresh: () => Promise<unknown>;
};

export function overlayProjection(
 {state, voice, music, participantsOnlyWhenOpen, volumeForUser}: OverlayBridgeOptions,
 channel?: string
): GameOverlaySnapshot | null {
 if (!state) return null;
 const projection = projectOverlay(state, voice.room, channel);
 const room = projection.channels.find(item => item.kind === 'room');
 const overlayVoice = room && {
  room: room.id,
  muted: voice.muted,
  deaf: voice.deaf,
  micVolume: voice.micVolume,
  presenting: voice.presenting,
  busy: voice.busy,
  audioOnly: voice.audioOnly,
  presentationAudioSupported: voice.presentationAudioSupported,
  quality: voice.preferences.presentationQuality,
  error: voice.error,
  participantVolumes: Object.fromEntries(
   (state.voicePresence?.[room.id] || []).map(({user}) => [user, volumeForUser(user)])
  )
 };
 return {
  ...projection,
  participantsOnlyWhenOpen,
  selected: projection.channels.some(item => item.id === channel) ? channel : undefined,
  voice: overlayVoice,
  music: room && {
   track: music.track,
   queue: music.queue,
   playing: music.playing,
   positionMs: music.elapsed(),
   measuredAt: Date.now(),
   volume: music.volume,
   pending: music.pending,
   error: music.error,
   blocked: music.blocked,
   loadingPrivate: music.loadingPrivate,
   privateFailure: music.privateFailure || '',
   status: music.statusText(true)
  }
 };
}

export function snapshotKey(snapshot: GameOverlaySnapshot | null) {
 if (!snapshot?.music) return JSON.stringify(snapshot);
 const {measuredAt: _measuredAt, positionMs: _positionMs, ...music} = snapshot.music;
 return JSON.stringify({...snapshot, music});
}
