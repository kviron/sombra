import {microphoneLevel, storedMicVolume} from '../model/voice-settings-rules';
import {SettingsField} from '@/shared/ui/settings-field';
import './voice-stage.css';
import {useEffect, useState, type ReactNode} from 'react';
import {TooltipLabel} from '@/shared/ui/tooltip';
import {VoiceRoomParticipants} from './voice-room-participants';
import type {RoomMusicModel} from '../model/use-room-music';
import {MotionIcon} from '@/shared/ui/motion-icon';
import {Button} from '@/shared/ui/button';
import {Switch} from '@/shared/ui/switch';
import {Slider} from '@/shared/ui/slider';
import {OptionsSelect} from '@/shared/ui/select';
import {AudioDeviceAccess} from './audio-device-access';
import {Label} from '@/shared/ui/label';
import {Activity, Mic, MicOff, Headphones, HeadphoneOff, Video, VideoOff, PhoneOff, Settings} from 'lucide-react';
import type {Voice} from '../model/use-voice';
import type {User, VoicePresence} from '@/shared/types';
import '@/shared/ui/account-media-settings.css';
import {RoomMusicControl} from './room-music';
import {VoiceAssistantControls} from './voice-assistant-controls';
import {PresentationControl} from './presentation-control';
import {useMediaPlayback} from '../model/use-media-playback';
import {useVoiceSettings, type VoiceSettingsModel} from '../model/use-voice-settings';
import {defaultMedia} from '../model/voice-input';
import {SpeakerTest, MicrophoneTest} from './microphone-test';

/** Один поток комнаты: разметка элемента и кнопка возврата звука; воспроизведение — в модели. */
export function Media({
 stream,
 muted,
 volume,
 speaker,
 onPlayback,
 inspection,
 peerId,
 audioOnly = false,
 className
}: {
 stream: MediaStream;
 muted: boolean;
 volume: number;
 speaker?: string;
 onPlayback?: (phase: 'playing' | 'stopped', element: HTMLMediaElement) => void;
 inspection?: Voice['roomInspection'];
 peerId?: string;
 audioOnly?: boolean;
 className?: string;
}) {
 const playback = useMediaPlayback({stream, volume, speaker, audioOnly});
 const elementRef = playback.element;
 useEffect(() => {
  if (inspection && peerId && elementRef.current) return inspection.observePlayback(peerId, elementRef.current);
 }, [inspection, peerId, elementRef]);
 return (
  <>
   {audioOnly ? (
    <audio
     className={className}
     ref={playback.attach}
     autoPlay
     muted={muted}
     onError={playback.onError}
     onPlaying={event => onPlayback?.('playing', event.currentTarget)}
     onPause={event => onPlayback?.('stopped', event.currentTarget)}
     onEnded={event => onPlayback?.('stopped', event.currentTarget)}
    />
   ) : (
    <video className={className} ref={playback.attach} autoPlay playsInline muted={muted} onError={playback.onError} />
   )}
   {playback.blocked && (
    <Button variant="secondary" onClick={() => void playback.resume()}>
     Включить воспроизведение
    </Button>
   )}
   {playback.message && <small role="alert">{playback.message}</small>}
  </>
 );
}
// This is call-session infrastructure, not part of the selected conversation/stage.
// Keep one audible element per room/client; visual tiles always remain muted.
export function VoicePlayback({voice, volumeForUser}: {voice: Voice; volumeForUser: (id: string) => number}) {
 return (
  <div className="voice-playback absolute right-4 bottom-[70px] z-[3]" data-voice-room={voice.room}>
   {Object.entries(voice.streams).map(([client, stream]) => {
    // WebRTC can deliver video before audio. Don't start playback on an empty stream.
    if (!stream.getAudioTracks().some(track => track.readyState === 'live')) return null;
    const peer = voice.peers.find(peer => peer.client === client);
    const volume = voice.preferences.volume * (peer ? volumeForUser(peer.user) / 100 : 1);
    return (
     <Media
      key={`${voice.room}:${client}`}
      stream={stream}
      muted={voice.deaf}
      volume={volume}
      speaker={voice.speakerOutput}
      inspection={voice.roomInspection}
      peerId={client}
      onPlayback={(phase, element) => {
       voice.inspection.playback(client, phase, element);
       voice.roomInspection.playback(client, phase, element);
      }}
      audioOnly
     />
    );
   })}
   {Object.entries(voice.presentationStreams).map(([client, stream]) => (
    <Media
     key={voice.room + ':share:' + client}
     stream={stream}
     muted={voice.deaf}
     volume={voice.preferences.volume * ((voice.preferences.presentationVolume ?? 100) / 100)}
     speaker={voice.speakerOutput}
     audioOnly
    />
   ))}
  </div>
 );
}
function PresentationStats({read}: {read: Voice['presentationStats']}) {
 const [stats, setStats] = useState<string>();
 useEffect(() => {
  let active = true;
  const refresh = async () => {
   const value = await read().catch(() => undefined);
   if (active) setStats(value);
  };
  void refresh();
  const timer = setInterval(() => void refresh(), 2500);
  return () => {
   active = false;
   clearInterval(timer);
  };
 }, [read]);
 return stats ? (
  <span className="text-muted-foreground text-xs" title="Фактические параметры отправки">
   {stats}
  </span>
 ) : null;
}
export function VoiceStage({
 expanded,
 expandButton,
 voice: v,
 id,
 title,
 userName,
 me,
 meUser,
 presence,
 users,
 onSettings,
 diagnosticsEnabled,
 diagnostics,
 music
}: {
 expanded: boolean;
 expandButton: ReactNode;
 voice: Voice;
 id: string;
 title: string;
 userName: (id: string) => string;
 me: string;
 meUser?: User;
 presence?: VoicePresence[];
 users?: User[];
 onSettings: () => void;
 diagnosticsEnabled?: boolean;
 diagnostics?: {status: 'starting' | 'sending' | 'stopped' | 'error'; toggle: () => void};
 music?: RoomMusicModel;
}) {
 const joined = v.room === id;
 const microphoneOff = v.muted || v.deaf;
 const diagnosticStatus =
  diagnostics &&
  {
   starting: 'Запускается диагностика звонка',
   sending: 'Отправляются уровни звука и события текущего звонка. Нажмите, чтобы остановить.',
   stopped: 'Отправка данных остановлена',
   error: 'Не удалось отправить данные. Повторяем попытку'
  }[diagnostics.status];
 return (
  <div
   data-expanded={expanded || undefined}
   className="voice-stage-region [container-type:size] relative isolate flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
  >
   <VoiceRoomParticipants
    key={id}
    voice={v}
    room={id}
    presence={presence}
    users={users}
    meUser={meUser}
    me={me}
    userName={userName}
    intro={
     !joined && (
      <>
       <h1 className="text-base font-semibold">{title}</h1>
       {diagnosticsEnabled && (
        <p className="text-muted-foreground max-w-sm text-sm">
         В этой комнате включена диагностика. После входа вы можете остановить отправку кнопкой рядом с микрофоном.
        </p>
       )}
       <Button type="button" size="lg" className="min-h-10" disabled={v.busy} onClick={() => void v.join(id)}>
        {v.busy ? 'Подключение…' : 'Присоединиться'}
       </Button>
      </>
     )
    }
   >
    {joined && v.microphoneLost && (
     <p role="alert">
      Микрофон отключён.{' '}
      <Button variant="secondary" onClick={onSettings}>
       Выбрать микрофон
      </Button>
     </p>
    )}
    {v.error && (
     <p className="voice-error bg-primary text-foreground max-w-[550px] rounded-[8px] p-3.5" role="alert">
      {v.error}
     </p>
    )}
   </VoiceRoomParticipants>
   {joined && v.presenting && v.peers.length === 1 && <PresentationStats read={v.presentationStats} />}
   {joined && v.assistant && (
    <VoiceAssistantControls key={v.assistant.generation ?? id} voice={v} assistant={v.assistant} />
   )}
   {joined && (
    <div
     className="voice-controls relative mx-3 mb-3 flex shrink-0 flex-wrap items-center justify-center gap-2 self-stretch px-12 motion-safe:transition-[opacity,transform] motion-safe:duration-200 motion-safe:ease-out"
     data-auto-hide={expanded || undefined}
     role="group"
     aria-label="Управление звонком"
    >
     {diagnostics && (
      <TooltipLabel content={diagnosticStatus}>
       <Button
        type="button"
        variant="ghost"
        size="icon-lg"
        aria-label={diagnostics.status === 'stopped' ? 'Возобновить отправку данных' : 'Остановить отправку данных'}
        aria-pressed={diagnostics.status !== 'stopped'}
        className={diagnostics.status === 'stopped' ? 'text-muted-foreground' : 'text-primary'}
        onClick={diagnostics.toggle}
       >
        <Activity aria-hidden="true" />
       </Button>
      </TooltipLabel>
     )}
     <span className="sr-only" role="status">
      {diagnosticStatus}
     </span>
     <TooltipLabel content={microphoneOff ? 'Включить микрофон' : 'Выключить микрофон'}>
      <Button variant="ghost" size="icon-lg" aria-label="Микрофон" aria-pressed={microphoneOff} onClick={v.toggleMic}>
       {microphoneOff ? <MotionIcon icon={MicOff} kind="device" /> : <MotionIcon icon={Mic} kind="device" />}
      </Button>
     </TooltipLabel>
     <TooltipLabel content={v.deaf ? 'Включить звук' : 'Отключить звук'}>
      <Button variant="ghost" size="icon-lg" aria-label="Наушники" aria-pressed={v.deaf} onClick={v.toggleDeaf}>
       {v.deaf ? <MotionIcon icon={HeadphoneOff} kind="device" /> : <MotionIcon icon={Headphones} kind="device" />}
      </Button>
     </TooltipLabel>
     <TooltipLabel
      content={
       v.audioOnly
        ? 'В пилотной комнате LiveKit камера участников выключена'
        : v.camera
          ? 'Выключить камеру'
          : 'Включить камеру'
      }
     >
      <Button
       variant="ghost"
       size="icon-lg"
       disabled={v.busy || v.audioOnly || v.presenting}
       aria-label={v.camera ? 'Выключить камеру' : 'Включить камеру'}
       onClick={() => void v.toggleCamera()}
      >
       <MotionIcon icon={v.camera ? Video : VideoOff} />
      </Button>
     </TooltipLabel>
     <TooltipLabel content="Настройки голоса и видео">
      <Button variant="ghost" size="icon-lg" aria-label="Настройки голоса и видео" onClick={onSettings}>
       <MotionIcon icon={Settings} kind="settings" />
      </Button>
     </TooltipLabel>
     {music && <RoomMusicControl key={`music:${id}`} music={music} joined />}
     <PresentationControl key={`presentation:${id}`} voice={v} />
     <TooltipLabel content="Отключиться">
      <Button
       type="button"
       variant="destructive"
       size="icon-lg"
       className="border-destructive/30 bg-destructive/65 hover:bg-destructive/80 dark:bg-destructive/65 dark:hover:bg-destructive/80 size-10 rounded-xl text-white shadow-sm backdrop-blur-md"
       aria-label="Отключиться"
       onClick={v.leave}
      >
       <MotionIcon icon={PhoneOff} />
      </Button>
     </TooltipLabel>
     {expandButton}
    </div>
   )}
  </div>
 );
}
/** Одно поле выбора устройства: только разметка, данные и колбэки приходят из модели. */
function DeviceField({field}: {field: VoiceSettingsModel['fields'][number]}) {
 return (
  <SettingsField
   label={<Label htmlFor={`voice-${field.key}`}>{field.label}</Label>}
   control={
    <OptionsSelect
     id={`voice-${field.key}`}
     label={field.label}
     value={field.value}
     disabled={field.disabled}
     onValueChange={field.select}
     options={field.options}
    />
   }
   footer={
    field.missing && (
     <div className="audio-device-missing mt-1.5 min-w-0">
      <p className="text-muted-foreground my-1.5 text-[12px] leading-[1.5]" role="status">
       {field.key === 'speaker'
        ? 'Выбранные динамики недоступны. Пока используется системный выход.'
        : 'Выбранное устройство недоступно. Настройка сохранена.'}
      </p>
      <Button
       type="button"
       variant="secondary"
       size="sm"
       className="audio-device-reset"
       data-device-kind={field.kind}
       disabled={field.disabled}
       onClick={field.reset}
      >
       Использовать по умолчанию · {field.resetLabel}
      </Button>
     </div>
    )
   }
  />
 );
}

export function SettingsCallControls({voice}: {voice: Voice}) {
 const muted = voice.muted || voice.deaf;
 return (
  <div role="group" aria-label="Управление звонком" className="mr-3 ml-auto flex items-center gap-1 border-r pr-3">
   <span className="text-primary mr-2 text-xs">На связи</span>
   <TooltipLabel content={muted ? 'Включить микрофон' : 'Выключить микрофон'}>
    <Button size="icon-sm" variant="ghost" aria-label="Микрофон" aria-pressed={muted} onClick={voice.toggleMic}>
     {muted ? <MicOff className="text-destructive" /> : <Mic />}
    </Button>
   </TooltipLabel>
   <TooltipLabel content={voice.deaf ? 'Включить звук' : 'Выключить звук'}>
    <Button size="icon-sm" variant="ghost" aria-label="Наушники" aria-pressed={voice.deaf} onClick={voice.toggleDeaf}>
     {voice.deaf ? <HeadphoneOff className="text-destructive" /> : <Headphones />}
    </Button>
   </TooltipLabel>
   <TooltipLabel content="Отключиться от звонка">
    <Button size="icon-sm" variant="destructive" aria-label="Отключиться от звонка" onClick={voice.leave}>
     <PhoneOff />
    </Button>
   </TooltipLabel>
  </div>
 );
}
export function VoiceSettings({voice: v}: {voice: Voice}) {
 const settings = useVoiceSettings({voice: v});
 const p = v.preferences;
 return (
  <section className="voice-settings account-media-voice @container">
   <AudioDeviceAccess devices={settings.devices} disabled={settings.devicesDisabled} />
   <section className="media-settings-panel" aria-labelledby="voice-devices-heading">
    <h2 id="voice-devices-heading">Аудиоустройства</h2>
    <div className="voice-device-fields">
     {settings.fields.slice(0, 2).map(field => (
      <DeviceField key={field.kind} field={field} />
     ))}
     <SettingsField
      description="100% — исходный звук. Выше 100% микрофон усиливается, до 400%."
      label={<Label id="voice-mic-volume-label">Громкость микрофона · {microphoneLevel(v.micVolume)}%</Label>}
      control={
       <Slider
        aria-label="Громкость микрофона"
        min={0}
        max={400}
        step={2}
        value={[microphoneLevel(v.micVolume)]}
        onValueChange={([volume]) => v.setMicVolume(storedMicVolume(volume))}
       />
      }
     />
     <SettingsField
      label={<Label id="voice-volume-label">Громкость собеседников · {p.volume}%</Label>}
      control={
       <Slider
        aria-label="Громкость собеседников"
        min={0}
        max={100}
        value={[p.volume]}
        onValueChange={([volume]) => v.savePreferences('volume', volume)}
       />
      }
     />
     <SettingsField
      label={<Label id="presentation-volume-label">Громкость демонстрации · {p.presentationVolume}%</Label>}
      control={
       <Slider
        aria-labelledby="presentation-volume-label"
        min={0}
        max={100}
        value={[p.presentationVolume]}
        onValueChange={([volume]) => v.savePreferences('presentationVolume', volume)}
       />
      }
     />
    </div>
    <SpeakerTest key={v.speakerOutput} speaker={v.speakerOutput} volume={p.volume} />
    <MicrophoneTest
     stream={settings.testing === 'microphone' ? settings.preview : null}
     pending={settings.testing === 'microphone' && settings.requesting && !settings.preview}
     disabled={settings.testDisabled}
     micVolume={v.micVolume}
     volume={p.volume}
     speaker={v.speakerOutput}
     onStart={() => void settings.testMicrophone()}
     onStop={settings.stop}
    />
   </section>
   <div className="mb-3 flex flex-wrap items-center gap-2">
    <Button
     type="button"
     size="sm"
     variant="outline"
     disabled={!!v.room || v.busy || settings.requesting}
     onClick={() => {
      settings.stop();
      v.setMicVolume(storedMicVolume(100));
      for (const key of ['volume', 'presentationVolume', 'echo', 'noise', 'relay'] as const)
       v.savePreferences(key, defaultMedia[key]);
     }}
    >
     Вернуть рекомендуемые настройки звука
    </Button>
    <span className="text-muted-foreground text-xs">
     {v.room
      ? 'Проверка микрофона, камеры и сброс доступны после звонка.'
      : 'Громкость 100% и стандартная обработка. Устройства сохранятся.'}
    </span>
   </div>
   <details className="border-y py-4">
    <summary className="cursor-pointer font-medium">Дополнительно · обработка звука и соединение</summary>
    <section className="media-settings-panel">
     <h2>Обработка звука</h2>
     <div className="voice-processing">
      <SettingsField
       label={<Label htmlFor="voice-echo">Эхоподавление</Label>}
       control={<Switch id="voice-echo" disabled={v.busy} checked={p.echo} onCheckedChange={settings.applyEcho} />}
      />
      <SettingsField
       label={<Label htmlFor="voice-noise">Шумоподавление</Label>}
       control={
        <OptionsSelect
         id="voice-noise"
         label="Шумоподавление"
         value={p.noise}
         disabled={v.busy}
         options={settings.noiseOptions}
         onValueChange={settings.applyNoise}
        />
       }
      />
     </div>
    </section>
    <section className="media-settings-panel">
     <h2>Соединение</h2>
     <div className="voice-processing">
      <SettingsField
       description="Включите, если звук между участниками пропадает при прямом соединении. При наличии TURN новые соединения пойдут через него. По умолчанию маршрут выбирается автоматически. В комнате LiveKit звук всегда идёт через сервер."
       label={<Label htmlFor="voice-relay">Всегда через сервер</Label>}
       control={
        <Switch
         id="voice-relay"
         disabled={v.busy}
         checked={p.relay}
         onCheckedChange={checked => v.savePreferences('relay', checked)}
        />
       }
      />
     </div>
    </section>
   </details>
   <section className="media-settings-panel">
    <h2>Камера</h2>
    <div className="voice-device-fields">
     <DeviceField field={settings.fields[2]} />
     <Button
      className="justify-self-start"
      variant="secondary"
      disabled={settings.testDisabled}
      onClick={() => void settings.testCamera()}
     >
      Проверить камеру
     </Button>
    </div>
    {settings.preview?.getVideoTracks().length ? (
     <Media stream={settings.preview} muted volume={0} className="bg-card mt-4 max-h-[280px] w-full rounded-[8px]" />
    ) : null}
   </section>
   {settings.testing === 'camera' && settings.preview && (
    <Button variant="secondary" onClick={() => settings.stop()}>
     Остановить проверку
    </Button>
   )}
   <p>При проверке разрешите доступ к устройствам. Звук не передаётся другим участникам.</p>
   {settings.error && <p role="alert">{settings.error}</p>}
  </section>
 );
}
