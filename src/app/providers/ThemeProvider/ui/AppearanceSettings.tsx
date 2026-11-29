import {useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Label} from '@/shared/ui/label';
import {getAccentColor, normalizeAccentColor} from '../lib/accent';
import {isAppearance} from '../lib/appearance';
import {useTheme} from '../lib/useTheme';

const themes = [
 {value: 'system', label: 'Как в системе'},
 {value: 'light', label: 'Светлая'},
 {value: 'dark', label: 'Тёмная'}
] as const;

function readThemeAccent() {
 const color = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
 const canvas = document.createElement('canvas');
 canvas.width = canvas.height = 1;
 const context = canvas.getContext('2d');
 if (!context) return '#000000';
 context.fillStyle = color;
 context.fillRect(0, 0, 1, 1);
 const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
 return '#' + [red, green, blue].map(channel => channel.toString(16).padStart(2, '0')).join('');
}

export function AppearanceSettings() {
 const {
  theme,
  themeMode,
  setThemeMode,
  appearance,
  appearances,
  setAppearance,
  accent,
  setAccent,
  background,
  setBackground
 } = useTheme();
 const accentColor = getAccentColor(accent, theme);
 const [hexDraft, setHexDraft] = useState<string | null>(null);
 const [hexInvalid, setHexInvalid] = useState(false);
 const [previewColor, setPreviewColor] = useState<string | null>(null);
 const currentColor = previewColor ?? accentColor;

 function previewAccent(color: `#${string}`) {
  setPreviewColor(color);
  setAccent(color);
 }

 return (
  <section aria-labelledby="appearance-heading" className="grid gap-3">
   <h2 id="appearance-heading" className="text-sm font-semibold">
    Оформление приложения
   </h2>
   <div className="grid gap-2">
    <div className="settings-field">
     <Label htmlFor="appearance-theme">Тема</Label>
     <OptionsSelect
      id="appearance-theme"
      label="Тема"
      value={themeMode}
      options={themes}
      onValueChange={mode => {
       if (mode === 'system' || mode === 'light' || mode === 'dark') setThemeMode(mode);
      }}
     />
    </div>
    <div className="settings-field">
     <Label htmlFor="appearance-preset">Оформление</Label>
     <OptionsSelect
      id="appearance-preset"
      label="Оформление"
      value={appearance}
      options={appearances.map(item => ({value: item.id, label: item.label}))}
      onValueChange={value => {
       if (isAppearance(value)) setAppearance(value);
      }}
     />
    </div>
    <div className="settings-field">
     <Label htmlFor="appearance-background">Фон приложения</Label>
     <OptionsSelect
      id="appearance-background"
      label="Фон приложения"
      value={background}
      options={[
       {value: 'mesh', label: 'Градиент группы'},
       {value: 'light-beams', label: 'Световые лучи'}
      ]}
      onValueChange={value => {
       if (value === 'mesh' || value === 'light-beams') setBackground(value);
      }}
     />
    </div>
    <div className="settings-field">
     <Label htmlFor="appearance-accent">Акцентный цвет</Label>
     <div className="flex flex-wrap items-center gap-2">
      <div className="border-input focus-within:ring-ring/50 relative grid size-8 place-items-center rounded-lg border focus-within:ring-3">
       <span
        aria-hidden="true"
        className="bg-primary size-6 rounded-sm"
        style={{backgroundColor: currentColor ?? undefined}}
       />
       <Input
        id="appearance-accent"
        type="color"
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        value={currentColor ?? '#000000'}
        onClick={event => {
         if (!currentColor) event.currentTarget.value = readThemeAccent();
        }}
        onChange={event => {
         const color = normalizeAccentColor(event.target.value);
         if (color) previewAccent(color);
         setHexDraft(null);
         setHexInvalid(false);
        }}
       />
      </div>
      <Input
       aria-label="HEX акцентного цвета"
       aria-invalid={hexInvalid || undefined}
       aria-describedby={hexInvalid ? 'appearance-accent-error' : undefined}
       className="min-w-0 flex-1"
       placeholder="Из оформления"
       spellCheck={false}
       maxLength={7}
       value={hexDraft ?? currentColor?.toUpperCase() ?? ''}
       onChange={event => {
        const value = event.target.value;
        const color = normalizeAccentColor(value);
        setHexDraft(value);
        setHexInvalid(false);
        if (color) previewAccent(color);
       }}
       onBlur={() => {
        if (hexDraft && !normalizeAccentColor(hexDraft)) setHexInvalid(true);
        else setHexDraft(null);
       }}
       onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur();
       }}
      />
      <Button
       type="button"
       variant="ghost"
       size="icon"
       aria-label="Сбросить акцент к цвету оформления"
       title="Из оформления"
       disabled={accent === 'default' && previewColor === null && hexDraft === null}
       onClick={() => {
        setAccent('default');
        setPreviewColor(null);
        setHexDraft(null);
        setHexInvalid(false);
       }}
      >
       <RotateCcw />
      </Button>
     </div>
     {hexInvalid && (
      <p id="appearance-accent-error" className="text-destructive col-span-full text-sm">
       Введите HEX, например #58C7A5.
      </p>
     )}
    </div>
   </div>
  </section>
 );
}
