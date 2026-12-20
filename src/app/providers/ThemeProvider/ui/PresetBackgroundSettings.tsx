import {SettingsField} from '@/shared/ui/settings-field';
import {OptionsSelect} from '@/shared/ui/select';
import {useTheme} from '../lib/useTheme';

export function PresetBackgroundSettings() {
 const {background, setBackground} = useTheme();
 return (
  <SettingsField
   label="Стандартный фон"
   htmlFor="appearance-background"
   control={
    <OptionsSelect
     id="appearance-background"
     label="Стандартный фон"
     value={background}
     options={[
      {value: 'mesh', label: 'Встроенный фон Sombra'},
      {value: 'light-beams', label: 'Световые лучи'}
     ]}
     onValueChange={value => {
      if (value === 'mesh' || value === 'light-beams') setBackground(value);
     }}
    />
   }
  />
 );
}
