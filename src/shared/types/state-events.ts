export type StateStreamEvent = {
 kind: 'connected' | 'changed' | 'voice-invalidate' | 'disconnected' | 'unsupported' | 'unauthorized';
};
