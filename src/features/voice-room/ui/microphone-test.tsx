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
