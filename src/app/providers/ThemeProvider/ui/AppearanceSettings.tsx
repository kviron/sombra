import {SettingsField} from '@/shared/ui/settings-field';
import {Tabs, TabsContent, TabsList, TabsTrigger} from '@/shared/ui/tabs';
import {useEffect, useRef, useState} from 'react';
import {RotateCcw} from 'lucide-react';
import {Button} from '@/shared/ui/button';
import {Input} from '@/shared/ui/input';
import {OptionsSelect} from '@/shared/ui/select';
import {Label} from '@/shared/ui/label';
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
  <SettingsField
   label={<Label htmlFor="glass-color">Цвет стекла</Label>}
   description="Оттенок применяется после короткой паузы. Не меняет цвет текста или обоев."
   control={
    <div className="flex items-center gap-2">
     <Input
      id="glass-color"
      type="color"
      value={displayedColor ?? '#b7a5e8'}
      onChange={event => change(event.currentTarget.value)}
      className="size-8 cursor-pointer p-1"
     />
     <span className="text-muted-foreground text-xs">{displayedColor ?? 'Без оттенка'}</span>
     <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      aria-label="Сбросить цвет стекла"
      disabled={displayedColor === null}
      onClick={reset}
     >
      <RotateCcw />
     </Button>
    </div>
   }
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

export function AppearanceSettings({steamScope, signInScope}: {steamScope?: string; signInScope?: string}) {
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
  accent,
  setAccent
 } = useTheme();
 const accentColor = getAccentColor(accent, theme);
 const [activeTab, setActiveTab] = useState('theme');
 const [hexDraft, setHexDraft] = useState<string | null>(null);
 const [hexInvalid, setHexInvalid] = useState(false);
 const [previewColor, setPreviewColor] = useState<string | null>(null);
 const currentColor = previewColor ?? accentColor;

 function previewAccent(color: `#${string}`) {
  setPreviewColor(color);
  setAccent(color);
 }

 return (
  <section aria-label="Оформление приложения" className="grid gap-3">
   <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 gap-4">
    <TabsList aria-label="Внешний вид" className="w-full max-w-72">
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
      <SettingsField
       label={<Label htmlFor="glass-tint">Затемнение стекла</Label>}
       description="0% убирает общее затемнение. Размытие и локальные подложки под текстом остаются."
       control={
        <div className="flex items-center gap-2">
         <input
          id="glass-tint"
          type="range"
          min={0}
          max={100}
          step={1}
          value={glassTint}
          onChange={event => setGlassTint(event.currentTarget.valueAsNumber)}
          className="accent-primary min-w-0 flex-1"
          aria-valuetext={glassTint + '%'}
         />
         <output htmlFor="glass-tint" className="text-muted-foreground w-9 shrink-0 text-right text-xs tabular-nums">
          {glassTint}%
         </output>
         <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Сбросить затемнение стекла"
          disabled={glassTint === DEFAULT_GLASS_TINT}
          onClick={() => setGlassTint(DEFAULT_GLASS_TINT)}
         >
          <RotateCcw />
         </Button>
        </div>
       }
      />
      <GlassColorField color={glassColor} onApply={setGlassColor} />
      <SettingsField
       label={<Label htmlFor="glass-blur">Размытие стекла</Label>}
       description="Общая сила размытия панелей. Сообщения и фон за модальным окном не меняются."
       control={
        <div className="flex items-center gap-2">
         <input
          id="glass-blur"
          type="range"
          min={0}
          max={MAX_GLASS_BLUR}
          step={1}
          value={glassBlur}
          onChange={event => setGlassBlur(event.currentTarget.valueAsNumber)}
          className="accent-primary min-w-0 flex-1"
          aria-valuetext={glassBlur + ' пикс.'}
         />
         <output htmlFor="glass-blur" className="text-muted-foreground w-12 shrink-0 text-right text-xs tabular-nums">
          {glassBlur} px
         </output>
         <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Сбросить размытие стекла"
          disabled={glassBlur === DEFAULT_GLASS_BLUR}
          onClick={() => setGlassBlur(DEFAULT_GLASS_BLUR)}
         >
          <RotateCcw />
         </Button>
        </div>
       }
      />
      <SettingsField
       label={<Label htmlFor="appearance-accent">Акцентный цвет</Label>}
       control={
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
       }
       footer={
        hexInvalid && (
         <p id="appearance-accent-error" className="text-destructive text-sm">
          Введите HEX, например #58C7A5.
         </p>
        )
       }
      />
     </div>
    </TabsContent>
    <TabsContent value="background" className="min-w-0">
     <BackgroundSettings steamScope={steamScope} signInScope={signInScope} />
    </TabsContent>
   </Tabs>
  </section>
 );
}
