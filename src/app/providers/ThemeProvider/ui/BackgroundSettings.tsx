import {SettingsField} from '@/shared/ui/settings-field';
import {useRef, useState} from 'react';
import {ImagePlus, Trash2} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Label} from '@/shared/ui/label';
import {OptionsSelect} from '@/shared/ui/select';
import {backgroundFileAccept} from '../lib/background-image';
import {useTheme} from '../lib/useTheme';

export function BackgroundSettings() {
 const {background, backgroundImage, backgroundBusy, setBackground, uploadBackground, removeBackground} = useTheme();
 const input = useRef<HTMLInputElement>(null);
 const [error, setError] = useState('');
 const hasImage = Boolean(backgroundImage);
 const options = [
  {value: 'mesh', label: 'Градиент группы'},
  {value: 'light-beams', label: 'Световые лучи'}
 ];
 if (hasImage || background === 'custom') options.push({value: 'custom', label: 'Своя картинка'});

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
   label={<Label htmlFor="appearance-background">Фон приложения</Label>}
   control={
    <div className="grid gap-2">
     <OptionsSelect
      id="appearance-background"
      label="Фон приложения"
      value={background}
      options={options}
      onValueChange={value => {
       if (value === 'mesh' || value === 'light-beams' || (value === 'custom' && hasImage)) {
        setError('');
        setBackground(value);
       }
      }}
     />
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
       {hasImage ? 'Заменить картинку' : 'Загрузить фон'}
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
     {error && (
      <p id="appearance-background-error" className="text-destructive text-sm" role="alert">
       {error}
      </p>
     )}
    </div>
   }
  />
 );
}
