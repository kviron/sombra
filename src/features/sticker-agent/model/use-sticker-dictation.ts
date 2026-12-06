import {useAui} from '@assistant-ui/react';
import {useEffect, useRef, useState} from 'react';

export const stickerPromptMaxLength = 2000;

type Recognition = InstanceType<NonNullable<Window['SpeechRecognition']>>;
type RecognitionResult = Event & {
 resultIndex: number;
 results: ArrayLike<ArrayLike<{transcript: string}> & {isFinal: boolean}>;
};

function unavailableMessage(message: string) {
 return navigator.platform.startsWith('Win') ? `${message} В Windows можно использовать Win + H.` : message;
}

export function useStickerDictation(disabled: boolean) {
 const aui = useAui();
 const active = useRef<Recognition | null>(null);
 const [recording, setRecording] = useState(false);
 const [error, setError] = useState('');

 useEffect(
  () => () => {
   const recognition = active.current;
   active.current = null;
   recognition?.abort();
  },
  []
 );

 function toggle() {
  if (active.current) {
   active.current.stop();
   return;
  }
  if (disabled) return;
  setError('');
  const SpeechRecognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
   setError(unavailableMessage('Встроенная диктовка недоступна на этом устройстве.'));
   return;
  }

  const recognition = new SpeechRecognition();
  recognition.lang = 'ru-RU';
  recognition.continuous = true;
  recognition.interimResults = false;
  const finish = () => {
   active.current = null;
   setRecording(false);
  };
  recognition.addEventListener('result', event => {
   if (active.current !== recognition) return;
   const {resultIndex, results} = event as RecognitionResult;
   const phrases = Array.from(results)
    .slice(resultIndex)
    .filter(result => result.isFinal)
    .map(result => result[0]?.transcript.trim())
    .filter(Boolean);
   if (!phrases.length) return;
   const {text} = aui.composer.getState();
   const next = [text.trimEnd(), ...phrases].filter(Boolean).join(' ');
   aui.composer.setText(next.slice(0, stickerPromptMaxLength));
   if (next.length >= stickerPromptMaxLength) recognition.stop();
  });
  recognition.addEventListener('end', () => {
   if (active.current === recognition) finish();
  });
  recognition.addEventListener('error', event => {
   if (active.current !== recognition) return;
   finish();
   const {error: reason} = event as Event & {error: string};
   if (reason === 'aborted') return;
   if (reason === 'not-allowed' || reason === 'audio-capture') {
    setError('Проверьте доступ Sombra к микрофону и попробуйте ещё раз.');
   } else if (reason === 'no-speech') {
    setError('Речь не распознана. Попробуйте ещё раз.');
   } else {
    setError(unavailableMessage('Не удалось распознать речь. Попробуйте ещё раз.'));
   }
  });

  active.current = recognition;
  try {
   recognition.start();
   setRecording(true);
  } catch {
   finish();
   setError(unavailableMessage('Не удалось запустить диктовку.'));
  }
 }

 return {recording, error, toggle};
}
