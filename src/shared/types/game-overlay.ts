import type {AttachmentDraft, AttachmentFile, ChatMessage, ChatState, MessagesPage, StickerImageResponse} from './chat';
import type {MusicCommand, MusicTrack} from './music';
import type {DesktopPresentationSource} from './presentation';
import type {GifItem, MediaKind} from './gifs';

export type GameActivity = {
 id: string;
 name: string;
 platform: 'windows';
 windowMode: 'windowed' | 'borderless' | 'unknown';
};

export type GameOverlayStatus = {
 enabled: boolean;
 game?: GameActivity | null;
 mode: 'hidden' | 'passive' | 'interactive';
};

export type OverlayChannel = {
 id: string;
 name: string;
 kind: 'room' | 'assistant' | 'dialog' | 'channel';
 group?: string;
 peer?: string;
};

export type OverlayTarget = {account: string; channel: string; message: string};
export type OverlayNotice = {sender: string; text: string; avatar?: string | null; target: OverlayTarget};

export type OverlayVoice = {
 room: string;
 muted: boolean;
 deaf: boolean;
 micVolume: number;
 presenting: boolean;
 busy: boolean;
 audioOnly: boolean;
 presentationAudioSupported?: boolean;
 quality: {profile: 'motion' | 'detail' | 'custom'; height: 480 | 720 | 1080 | 1440; frameRate: 5 | 12 | 24 | 30 | 60};
 error: string;
 participantVolumes: Record<string, number>;
};

export type OverlayMusic = {
 track: MusicTrack | null;
 queue: MusicTrack[];
 playing: boolean;
 positionMs: number;
 measuredAt: number;
 volume: number;
 pending: boolean;
 error: string;
 blocked: boolean;
 loadingPrivate: boolean;
 privateFailure: string;
 status: string;
};

export type GameOverlaySnapshot = {
 state: ChatState;
 channels: OverlayChannel[];
 participantsOnlyWhenOpen: boolean;
 selected?: string;
 voice?: OverlayVoice;
 music?: OverlayMusic;
};

export type GameOverlayIntent =
 | {type: 'open'; target: OverlayTarget}
 | {type: 'assistant'}
 | {type: 'select'; channel: string}
 | {
    type: 'send';
    channel: string;
    text: string;
    attachment?: AttachmentDraft;
    captureId?: string;
    attachmentId?: string;
    capturedGame?: GameActivity;
   }
 | {type: 'sticker'; channel: string; sticker: string}
 | {type: 'gif-search'; channel: string; query: string; kind?: MediaKind}
 | {type: 'gif-resolve'; channel: string; link: string}
 | {type: 'gif-send'; channel: string; link: string}
 | {type: 'sticker-image'; id: string; variant: 'original' | 'thumbnail'}
 | {type: 'presentation-sources'; room: string}
 | {type: 'presentation-preview'; room: string; sourceId: string}
 | {
    type: 'presentation-start';
    room: string;
    source:
     | {type: 'window' | 'monitor'}
     | {type: 'desktop'; sourceId: string; withAudio?: boolean}
     | {type: 'camera'; deviceId: string};
   }
 | {type: 'presentation-quality'; room: string; quality: OverlayVoice['quality']}
 | {type: 'older'; channel: string; before: string}
 | {type: 'attachment'; channel: string; message: string; attachmentId: string}
 | {type: 'seen'; channel: string; messages: string[]}
 | {type: 'voice'; room: string; op: 'mic' | 'deaf' | 'leave' | 'stop-present'}
 | {type: 'volume'; room: string; user: string; volume: number}
 | {type: 'music'; room: string; op: MusicCommand; url?: string; limit?: number}
 | {type: 'music-volume'; room: string; volume: number}
 | {type: 'music-audio'; room: string; op: 'retry' | 'enable'};

export type GameOverlayAction = GameOverlayIntent & {requestId: string; account: string};
export type GameOverlayReply = {
 requestId: string;
 error?: string;
 result?:
  | string
  | boolean
  | ChatMessage
  | MessagesPage
  | AttachmentFile
  | StickerImageResponse
  | DesktopPresentationSource[]
  | GifItem
  | GifItem[]
  | null;
};
