import {useEffect, useRef, useState} from 'react';
import {voiceCues} from '../model/voice-cues';
import {SettingsField} from '@/shared/ui/settings-field';
import {Button} from '@/shared/ui/button';
import {AudioLevelMeter} from '@/shared/ui/audio-level-meter';
import {useMicrophoneLevel} from '../model/use-microphone-level';
import {useMediaPlayback} from '../model/use-media-playback';
import {microphoneGain} from '../model/voice-settings-rules';

type Props = {
 stream: MediaStream | null;
 pending: boolean;
 disabled: boolean;
 micVolume: number;
 volume: number;
 speaker: string;
 onStart: () => void;
 onStop: () => void;
};

export function MicrophoneTest(props: Props) {
 const active = Boolean(props.stream) || props.pending;
 return (
  <SettingsField
   className="[--settings-control-width:min(65%,calc(100%_-_14rem))]"
   label={
    <Button
     type="button"
     variant={active ? 'default' : 'secondary'}
     disabled={!active && props.disabled}
     onClick={active ? props.onStop : props.onStart}
    >
     {props.pending ? 'Отменить проверку' : active ? 'Прекратить проверку' : 'Проверка микрофона'}
    </Button>
   }
   control={
    props.stream ? (
     <MicrophonePreview {...props} stream={props.stream} />
    ) : (
     <div className="w-full">
      <AudioLevelMeter level={0} />
      {props.pending && (
       <p role="status" className="text-muted-foreground mt-1 text-xs">
        Запрашиваем доступ к микрофону…
       </p>
      )}
     </div>
    )
   }
  />
 );
}

function MicrophonePreview({stream, micVolume, volume, speaker, onStop}: Props & {stream: MediaStream}) {
 const meter = useMicrophoneLevel(stream, microphoneGain(micVolume), onStop);
 const playback = useMediaPlayback({stream, volume: volume * microphoneGain(micVolume), speaker, audioOnly: true});
 return (
  <div className="w-full space-y-1">
   <AudioLevelMeter level={meter.level} />
   {meter.signal && (
    <p
     role="status"
     className={meter.signal === 'ok' ? 'text-muted-foreground text-xs' : 'text-xs text-amber-600 dark:text-amber-400'}
    >
     {meter.signal === 'clipping'
      ? 'Перегрузка. Уменьшите громкость микрофона.'
      : meter.signal === 'quiet'
        ? 'Почти не слышно. Скажите что-нибудь или увеличьте громкость.'
        : 'Уровень голоса в норме'}
    </p>
   )}
   <audio ref={playback.attach} autoPlay onError={playback.onError} />
   <p role="status" className="text-muted-foreground text-xs">
    {playback.blocked
     ? 'Нажмите «Включить прослушивание», чтобы услышать свой голос.'
     : 'Идёт проверка — вы слышите свой голос.'}
   </p>
   {playback.blocked && (
    <Button type="button" size="sm" variant="outline" onClick={() => void playback.resume()}>
     Включить прослушивание
    </Button>
   )}
   {(meter.error || playback.message) && (
    <p role="alert" className="text-destructive text-xs">
     {meter.error || playback.message}
    </p>
   )}
  </div>
 );
}

export function SpeakerTest({speaker, volume}: {speaker: string; volume: number}) {
 const ref = useRef<HTMLAudioElement>(null);
 const [error, setError] = useState('');
 const [playing, setPlaying] = useState(false);
 useEffect(() => {
  const audio = ref.current;
  return () => audio?.pause();
 }, [speaker]);
 async function test() {
  const audio = ref.current;
  if (!audio) return;
  setError('');
  setPlaying(true);
  try {
   if (audio.setSinkId) await audio.setSinkId(speaker);
   else if (speaker && speaker !== 'default') throw new Error();
   if (ref.current !== audio) return;
   audio.volume = volume / 100;
   await audio.play();
  } catch {
   if (ref.current === audio) {
    setError('Не удалось воспроизвести сигнал. Проверьте устройство вывода.');
    setPlaying(false);
   }
  }
 }
 return (
  <div className="flex flex-wrap items-center gap-3">
   <audio ref={ref} src={voiceCues.joined} preload="none" onEnded={() => setPlaying(false)} />
   <Button type="button" variant="secondary" disabled={!volume || playing} onClick={() => void test()}>
    {playing ? 'Звучит сигнал…' : 'Проверить динамики'}
   </Button>
   <span role="status" className="text-muted-foreground text-xs">
    {error || (!volume ? 'Увеличьте громкость собеседников.' : 'Короткий сигнал на выбранном устройстве вывода.')}
   </span>
  </div>
 );
}
