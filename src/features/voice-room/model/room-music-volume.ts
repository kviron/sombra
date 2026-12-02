const VOLUME_KEY = 'sombra-room-music-volume';

export function readRoomMusicVolume() {
 try {
  const stored = localStorage.getItem(VOLUME_KEY);
  if (stored?.trim()) {
   const volume = Number(stored);
   if (volume >= 0 && volume <= 100) return volume;
  }
 } catch {
  // При недоступном хранилище используем начальную громкость.
 }
 return 20;
}

export function saveRoomMusicVolume(volume: number) {
 try {
  localStorage.setItem(VOLUME_KEY, String(volume));
 } catch {
  // Громкость текущего сеанса обновляется и без хранилища.
 }
}
