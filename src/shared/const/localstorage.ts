/** Ключи хранилища в одном месте: их читают транспорт, тема и звонки. */
export const SESSION_KEY = 'mines-session';
export const JWT_KEY = 'mines-jwt';
export const THEME_KEY = 'mines-theme';
export const MEDIA_KEY = 'mines-media';
export const PARTICIPANT_VOLUME_PREFIX = 'sombra-participant-volume:';

export function participantVolumeKey(viewer: string, user: string) {
 return `${PARTICIPANT_VOLUME_PREFIX}${viewer}:${user}`;
}
