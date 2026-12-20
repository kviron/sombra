import {useState} from 'react';
import {Button} from '@/shared/ui/button';
import {combination, defaults, shortcutNames, shortcuts, useShortcuts, type Shortcut} from '../model/shortcuts';

export function ShortcutSettings() {
 const keys = useShortcuts();
 const [record, setRecord] = useState<Shortcut>();
 const [error, setError] = useState('');
 return (
  <section className="grid gap-3 text-sm">
   <h2 className="text-xl font-semibold">Горячие клавиши</h2>
   <p className="text-muted-foreground">
    Действуют в окне Sombra. Выберите сочетание и нажмите Ctrl или Alt вместе с буквой, цифрой или стрелкой
    влево/вправо. Esc отменяет ввод. Backspace убирает сочетание для обоев.
   </p>
   {shortcuts.map(id => (
    <div key={id} className="flex items-center justify-between gap-2 border-b pb-3">
     {shortcutNames[id]}
     <Button
      variant="outline"
      aria-label={shortcutNames[id] + ', ' + (keys[id] || 'не назначено')}
      onClick={() => {
       setRecord(id);
       setError('');
      }}
      onBlur={() => setRecord(undefined)}
      onKeyDown={e => {
       if (record !== id || e.key === 'Tab') return;
       e.preventDefault();
       e.stopPropagation();
       if (e.key === 'Escape') {
        setRecord(undefined);
        setError('');
        return;
       }
       if (e.key === 'Backspace' && (id === 'wallpaperPrevious' || id === 'wallpaperNext')) {
        useShortcuts.setState({[id]: ''});
        setRecord(undefined);
        setError('');
        return;
       }
       if (['Control', 'Alt', 'Shift'].includes(e.key)) return;
       const combo = combination(e);
       if (!combo) return setError('Используйте Ctrl или Alt с буквой, цифрой или стрелкой влево/вправо.');
       const conflict = shortcuts.find(key => key !== id && keys[key] === combo);
       if (conflict) return setError('Уже используется для действия «' + shortcutNames[conflict] + '»');
       useShortcuts.setState({[id]: combo});
       setRecord(undefined);
       setError('');
      }}
     >
      {record === id
       ? 'Нажмите клавиши…'
       : (keys[id] || 'Не назначено').replace('Comma', ',').replace('ArrowLeft', '←').replace('ArrowRight', '→')}
     </Button>
    </div>
   ))}
   {error && (
    <p role="alert" className="text-destructive">
     {error}
    </p>
   )}
   <Button
    variant="secondary"
    className="justify-self-start"
    onClick={() => {
     useShortcuts.setState(defaults);
     setError('');
    }}
   >
    Сбросить сочетания
   </Button>
  </section>
 );
}
