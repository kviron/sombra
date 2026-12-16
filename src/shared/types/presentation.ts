export type RemoteInput =
 | {type: 'pointer'; x: number; y: number; button: 'move' | 'left' | 'right' | 'up' | 'down'}
 | {type: 'key'; key: string};

export type DesktopPresentationSource = {
 id: string;
 kind: 'window' | 'monitor';
 title: string;
};

export type PresentationCaptureQuality = {width: number; height: number; frameRate: number};
