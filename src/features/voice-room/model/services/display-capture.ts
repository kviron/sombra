export async function captureDisplay(surface: 'window' | 'monitor', constraints: MediaTrackConstraints) {
 if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Захват экрана недоступен в этой сборке Sombra.');
 let stream: MediaStream;
 try {
  stream = await navigator.mediaDevices.getDisplayMedia({
   video: {...constraints, displaySurface: surface},
   audio: false
  });
 } catch (error) {
  if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) return;
  throw error;
 }
 const [track] = stream.getVideoTracks();
 if (!track || track.readyState === 'ended' || track.getSettings().displaySurface !== surface) {
  stream.getTracks().forEach(item => item.stop());
  throw new Error(surface === 'window' ? 'Выберите окно приложения.' : 'Выберите целый экран.');
 }
 for (const item of stream.getTracks()) if (item !== track) item.stop();
 return track;
}
