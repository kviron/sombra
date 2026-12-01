import {SettingsField} from '@/shared/ui/settings-field';
import {useRef, useState} from 'react';
import {ImagePlus, Trash2} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {backgroundFileAccept} from '../lib/background-image';
import {useTheme} from '../lib/useTheme';

export function BackgroundImageSettings() {
 const {backgroundImage, backgroundBusy, uploadBackground, removeBackground} = useTheme();
 const input = useRef<HTMLInputElement>(null);
 const [error, setError] = useState('');
 const hasImage = Boolean(backgroundImage);

 async function update(action: () => Promise<void>) {
  setError('');
  try {
   await action();
  } catch (reason) {
   setError(reason instanceof Error ? reason.message : 'Не удалось изменить фон приложения.');
  }
 }

 return (
  <SettingsField
   label="Фоновая картинка"
   description="Загруженная картинка отображается вместо стандартного фона."
   control={
    <div className="grid gap-2">
     <div className="flex flex-wrap items-center gap-2">
      <input
       ref={input}
       id="appearance-background-file"
       type="file"
       accept={backgroundFileAccept}
       hidden
       onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void update(() => uploadBackground(file));
       }}
      />
      <Button
       type="button"
       variant="outline"
       size="sm"
       disabled={backgroundBusy}
       onClick={() => input.current?.click()}
      >
       <ImagePlus />
       {hasImage ? 'Заменить картинку' : 'Загрузить картинку'}
      </Button>
      {hasImage && (
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Удалить свой фон"
        title="Удалить свой фон"
        disabled={backgroundBusy}
        onClick={() => void update(removeBackground)}
       >
        <Trash2 />
       </Button>
      )}
     </div>
    </div>
   }
   footer={
    error && (
     <p id="appearance-background-error" className="text-destructive text-sm" role="alert">
      {error}
     </p>
    )
   }
  />
 );
}
