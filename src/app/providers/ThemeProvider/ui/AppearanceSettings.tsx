import {SettingsField} from '@/shared/ui/settings-field';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {useEffect, useRef, useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Label} from '@/shared/ui/label';
import {Slider} from '@/shared/ui/slider';
import {Switch} from '@/shared/ui/switch';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/shared/ui/tooltip';
import {getAccentColor, normalizeAccentColor} from '../lib/accent';
import {isAppearance} from '../lib/appearance';
import {DEFAULT_GLASS_BLUR, DEFAULT_GLASS_TINT, MAX_GLASS_BLUR} from '../lib/glass';
import {useTheme} from '../lib/useTheme';
import {AppBackground} from './AppBackground';
import {BackgroundSettings} from './BackgroundSettings';

const themes = [
 {value: 'system', label: 'Как в системе'},
 {value: 'light', label: 'Светлая'},
 {value: 'dark', label: 'Тёмная'}
] as const;

const GLASS_COLOR_PAUSE_MS = 180;
const GLASS_SWATCH = '#b7a5e8';

function ResetAppearanceValue({
 label,
 tip = label,
 disabled,
 onClick
}: {
 label: string;
 tip?: string;
 disabled: boolean;
 onClick: () => void;
}) {
 return (
  <Tooltip>
   <TooltipTrigger
    disabled={disabled}
    render={
     <Button type="button" variant="ghost" size="icon" aria-label={label} disabled={disabled} onClick={onClick} />
    }
   >
    <RotateCcw aria-hidden />
   </TooltipTrigger>
   <TooltipContent>{tip}</TooltipContent>
  </Tooltip>
 );
}

function AppearanceColorField({
 id,
 label,
 hexLabel,
 value,
 placeholder,
 description,
 defaultSwatch,
 readDefaultColor,
 resetLabel,
 canReset,
 onColorChange,
 onReset
}: {
 id: string;
 label: string;
 hexLabel: string;
 value: string | null;
 placeholder: string;
 description?: string;
 defaultSwatch?: string;
 readDefaultColor?: () => string;
 resetLabel: string;
 canReset: boolean;
 onColorChange: (value: `#${string}`) => void;
 onReset: () => void;
}) {
 const [hexDraft, setHexDraft] = useState<string | null>(null);
 const [hexInvalid, setHexInvalid] = useState(false);

 function clearHex() {
  setHexDraft(null);
  setHexInvalid(false);
 }

 return (
  <SettingsField
   label={label}
   htmlFor={id}
   description={description}
   control={
    <div data-appearance-color-picker className="flex flex-wrap items-center gap-2">
     <div className="border-input focus-within:ring-ring/50 relative grid size-8 shrink-0 place-items-center rounded-lg border focus-within:ring-3">
      <span aria-hidden className="bg-primary size-6 rounded-sm" style={{backgroundColor: value ?? defaultSwatch}} />
      <Input
       id={id}
       type="color"
       className="absolute inset-0 size-full cursor-pointer opacity-0"
       value={value ?? defaultSwatch ?? '#000000'}
       onClick={event => {
        if (!value && readDefaultColor) event.currentTarget.value = readDefaultColor();
       }}
       onChange={event => {
        const color = normalizeAccentColor(event.currentTarget.value);
        if (color) onColorChange(color);
        clearHex();
       }}
      />
     </div>
     <Input
      aria-label={hexLabel}
      aria-invalid={hexInvalid || undefined}
      aria-describedby={hexInvalid ? id + '-error' : undefined}
      className="min-w-0 flex-1"
      placeholder={placeholder}
      spellCheck={false}
      maxLength={7}
      value={hexDraft ?? value?.toUpperCase() ?? ''}
      onChange={event => {
       const next = event.target.value;
       const color = normalizeAccentColor(next);
       setHexDraft(next);
       setHexInvalid(false);
       if (color) onColorChange(color);
      }}
      onBlur={() => {
       if (hexDraft && !normalizeAccentColor(hexDraft)) setHexInvalid(true);
       else setHexDraft(null);
      }}
      onKeyDown={event => {
       if (event.key === 'Enter') event.currentTarget.blur();
      }}
     />
     <ResetAppearanceValue
      label={resetLabel}
      disabled={!canReset && hexDraft === null}
      onClick={() => {
       clearHex();
       onReset();
      }}
     />
    </div>
   }
   footer={
    hexInvalid && (
     <p id={id + '-error'} className="text-destructive text-sm">
      Введите HEX, например #58C7A5.
     </p>
    )
   }
  />
 );
}

function GlassSliderField({
 id,
 label,
 description,
 value,
 valueText,
 ariaValueText,
 max,
 defaultValue,
 resetLabel,
 onChange
}: {
 id: string;
 label: string;
 description: string;
 value: number;
 valueText: string;
 ariaValueText?: string;
 max: number;
 defaultValue: number;
 resetLabel: string;
 onChange: (value: number) => void;
}) {
 return (
  <SettingsField
   label={label}
   description={description}
   control={
    <div className="flex w-full min-w-0 items-center gap-2">
     <Slider
      id={id}
      className="h-6 min-w-0 flex-1"
      aria-label={label}
      aria-valuetext={ariaValueText ?? valueText}
      min={0}
      max={max}
      step={1}
      value={[value]}
      onValueChange={([next]) => onChange(next)}
     />
     <output aria-hidden className="text-muted-foreground w-11 shrink-0 text-right text-xs tabular-nums">
      {valueText}
     </output>
     <ResetAppearanceValue
      label={resetLabel}
      disabled={value === defaultValue}
      onClick={() => onChange(defaultValue)}
     />
    </div>
   }
  />
 );
}

function GlassColorField({color, onApply}: {color: string | null; onApply: (value: string | null) => void}) {
 const [draft, setDraft] = useState<string | null>(null);
 const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
 const pending = useRef<(() => void) | null>(null);
 const displayedColor = draft ?? color;

 useEffect(
  () => () => {
   // Closing settings or moving to another tab keeps the last edit.
   clearTimeout(timer.current);
   pending.current?.();
   pending.current = null;
  },
  []
 );

 function change(next: string) {
  clearTimeout(timer.current);
  if (next === color) {
   pending.current = null;
   setDraft(null);
   return;
  }
  setDraft(next);
  pending.current = () => onApply(next);
  timer.current = setTimeout(() => {
   const apply = pending.current;
   pending.current = null;
   apply?.();
   setDraft(null);
  }, GLASS_COLOR_PAUSE_MS);
 }

 function reset() {
  clearTimeout(timer.current);
  pending.current = null;
  setDraft(null);
  onApply(null);
 }

 return (
  <AppearanceColorField
   id="glass-color"
   label="Цвет стекла"
   hexLabel="HEX цвета стекла"
   description="Оттенок применяется после короткой паузы. Не меняет цвет текста или обоев."
   value={displayedColor}
   defaultSwatch={GLASS_SWATCH}
   placeholder="Без оттенка"
   resetLabel="Сбросить цвет стекла"
   canReset={displayedColor !== null}
   onColorChange={change}
   onReset={reset}
  />
 );
}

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

export function AppearanceSettings({signInScope}: {signInScope?: string}) {
 const {
  theme,
  themeMode,
  setThemeMode,
  appearance,
  appearances,
  setAppearance,
  glassTint,
  setGlassTint,
  glassColor,
  setGlassColor,
  glassBlur,
  setGlassBlur,
  titleBarGlass,
  setTitleBarGlass,
  accent,
  setAccent
 } = useTheme();
 const accentColor = getAccentColor(accent, theme);
 const [activeTab, setActiveTab] = useState('theme');
 const [previewColor, setPreviewColor] = useState<string | null>(null);
 const currentColor = previewColor ?? accentColor;

 return (
  <section aria-label="Оформление приложения" className="grid gap-3">
   <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
    <TabsList variant="line" aria-label="Внешний вид" className="w-full max-w-72">
     <TabsTrigger value="theme">Тема</TabsTrigger>
     <TabsTrigger data-settings-background-tab value="background" onClick={() => setActiveTab('background')}>
      Фон
     </TabsTrigger>
    </TabsList>
    <TabsContent value="theme" className="grid gap-3">
     <figure
      className="relative isolate grid gap-2 overflow-hidden rounded-xl border p-4 text-sm"
      aria-label="Пример оформления чата"
     >
      <AppBackground preview />
      <figcaption className="glass-readable text-xs">Предпросмотр переписки</figcaption>
      <div className="flex items-center gap-2">
       <span className="bg-primary text-primary-foreground grid size-8 place-items-center rounded-full">М</span>
       <div className="bg-card/90 rounded-xl px-3 py-2">
        <strong className="text-primary text-xs">Мира</strong>
        <p>Сегодня в восемь?</p>
       </div>
      </div>
      <div className="bg-primary text-primary-foreground justify-self-end rounded-xl px-3 py-2">Да, до встречи!</div>
     </figure>
     <div className="grid gap-2">
      <SettingsField
       label={<Label htmlFor="appearance-theme">Тема</Label>}
       control={
        <OptionsSelect
         id="appearance-theme"
         label="Тема"
         value={themeMode}
         options={themes}
         onValueChange={mode => {
          if (mode === 'system' || mode === 'light' || mode === 'dark') setThemeMode(mode);
         }}
        />
       }
      />
      <SettingsField
       label={<Label htmlFor="appearance-preset">Оформление</Label>}
       control={
        <OptionsSelect
         id="appearance-preset"
         label="Оформление"
         value={appearance}
         options={appearances.map(item => ({value: item.id, label: item.label}))}
         onValueChange={value => {
          if (isAppearance(value)) setAppearance(value);
         }}
        />
       }
      />
      <GlassSliderField
       id="glass-tint"
       label="Затемнение стекла"
       description="0% убирает общее затемнение. Размытие и локальные подложки под текстом остаются."
       value={glassTint}
       valueText={glassTint + '%'}
       max={100}
       defaultValue={DEFAULT_GLASS_TINT}
       resetLabel="Сбросить затемнение стекла"
       onChange={setGlassTint}
      />
      <GlassSliderField
       id="glass-blur"
       label="Размытие стекла"
       description="Общая сила размытия панелей. Сообщения и фон за модальным окном не меняются."
       value={glassBlur}
       valueText={glassBlur + ' px'}
       ariaValueText={glassBlur + ' пикс.'}
       max={MAX_GLASS_BLUR}
       defaultValue={DEFAULT_GLASS_BLUR}
       resetLabel="Сбросить размытие стекла"
       onChange={setGlassBlur}
      />
      <SettingsField
       label="Размытие заголовка окна"
       htmlFor="glass-title-bar"
       control={<Switch id="glass-title-bar" checked={titleBarGlass} onCheckedChange={setTitleBarGlass} />}
      />
      <GlassColorField color={glassColor} onApply={setGlassColor} />
      <AppearanceColorField
       id="appearance-accent"
       label="Акцентный цвет"
       hexLabel="HEX акцентного цвета"
       placeholder="Из оформления"
       value={currentColor}
       readDefaultColor={readThemeAccent}
       resetLabel="Сбросить акцент к цвету оформления"
       canReset={accent !== 'default' || previewColor !== null}
       onColorChange={color => {
        setPreviewColor(color);
        setAccent(color);
       }}
       onReset={() => {
        setPreviewColor(null);
        setAccent('default');
       }}
      />
     </div>
    </TabsContent>
    <TabsContent value="background" className="min-w-0">
     <BackgroundSettings signInScope={signInScope} />
    </TabsContent>
   </Tabs>
  </section>
 );
}
