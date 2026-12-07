import {useEffect, useRef, useState} from 'react';
import {useStore} from 'zustand';
import {useShallow} from 'zustand/react/shallow';
import {sessionEpoch} from '@/shared/api';
import {mediaDevicesStore, selectSpeakerOutput} from '@/shared/lib/media-devices';
import {readMedia} from './voice-input';
import {createVoiceSession} from './voice-session';
import {selectVoiceView} from './voice-selectors';

export const ASSISTANT_TALK_KEY = 'Alt + S';
const HOLD_RENEWAL_MS = 850;

export function useVoice() {
 const [session] = useState(() => createVoiceSession(readMedia()));
 const state = useStore(session.store, useShallow(selectVoiceView));
 const speakerOutput = useStore(mediaDevicesStore, devices => selectSpeakerOutput(devices, state.preferences.speaker));
 useEffect(() => {
  const accountSession = sessionEpoch();
  return () => {
   void session.actions.finishCall(accountSession === sessionEpoch());
  };
 }, [session]);
 const holdSequence = useRef(0);
 const [heldGeneration, setHeldGeneration] = useState<string>();
 const holdGeneration =
  state.assistant?.state === 'active' && !state.assistant.listening && !state.muted && !state.deaf
   ? state.assistant.generation
   : undefined;

 useEffect(() => {
  if (!holdGeneration) return;
  const listeners = new AbortController();
  const options = {signal: listeners.signal};
  let renewal: ReturnType<typeof setInterval> | undefined;
  function update(enabled: boolean) {
   void session.actions
    .controlAssistant({type: 'listen', enabled, holdSequence: ++holdSequence.current}, holdGeneration)
    .catch(() => {});
  }
  function release() {
   if (renewal === undefined) return;
   clearInterval(renewal);
   renewal = undefined;
   setHeldGeneration(undefined);
   update(false);
  }
  window.addEventListener(
   'keydown',
   event => {
    if (event.code !== 'KeyS' || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (event.repeat || renewal !== undefined) return;
    setHeldGeneration(holdGeneration);
    update(true);
    renewal = setInterval(() => update(true), HOLD_RENEWAL_MS);
   },
   options
  );
  window.addEventListener(
   'keyup',
   event => {
    if (event.code === 'KeyS' || event.key === 'Alt') release();
   },
   options
  );
  window.addEventListener('blur', release, options);
  document.addEventListener(
   'visibilitychange',
   () => {
    if (document.hidden) release();
   },
   options
  );
  return () => {
   listeners.abort();
   release();
  };
 }, [holdGeneration, session]);

 return {
  ...state,
  ...session.actions,
  store: session.store,
  inspection: session.inspection,
  roomInspection: session.roomInspection,
  speakerOutput,
  assistantTalkHeld: holdGeneration !== undefined && heldGeneration === holdGeneration
 };
}
export type Voice = ReturnType<typeof useVoice>;
