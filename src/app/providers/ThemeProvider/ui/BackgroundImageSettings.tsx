import {useState} from 'react';
import {Button} from '@/shared/ui/button';
import {useLegacyBackground} from '../lib/legacy-background-context';

/** Existing installations can retain or remove their legacy image; the unified chooser handles new files. */
export function BackgroundImageSettings() {
 const {backgroundImage, backgroundBusy, removeBackground} = useLegacyBackground();
 const [error, setError] = useState('');
 if (!backgroundImage) return null;
 return (
  <>
   <Button
    type="button"
    variant="ghost"
    size="sm"
    disabled={backgroundBusy}
    aria-label="Удалить свой фон"
    onClick={() => {
     if (!window.confirm('Удалить ранее сохранённую фоновую картинку?')) return;
     setError('');
     void removeBackground().catch(reason =>
      setError(reason instanceof Error ? reason.message : 'Не удалось удалить картинку.')
     );
    }}
   >
    Убрать сохранённую картинку
   </Button>
   {error && (
    <p role="alert" className="text-destructive text-sm">
     {error}
    </p>
   )}
  </>
 );
}
