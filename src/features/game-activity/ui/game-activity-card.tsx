import {useState} from 'react';
import {Gamepad2, ScreenShare, ScreenShareOff} from 'lucide-react';
import type {GameActivity} from '@/shared/types/game-overlay';
import {Button} from '@/shared/ui/button';
import {TooltipLabel} from '@/shared/ui/tooltip';

export function GameActivityCard({
 game,
 enabled,
 onToggle
}: {
 game: GameActivity;
 enabled: boolean;
 onToggle: (enabled: boolean) => Promise<unknown>;
}) {
 const [busy, setBusy] = useState(false);
 const [failed, setFailed] = useState(false);
 const toggleLabel = enabled ? 'Выключить игровой оверлей' : 'Включить игровой оверлей';
 const ToggleIcon = enabled ? ScreenShare : ScreenShareOff;

 async function toggleOverlay() {
  setBusy(true);
  setFailed(false);
  try {
   await onToggle(!enabled);
  } catch {
   setFailed(true);
  } finally {
   setBusy(false);
  }
 }

 return (
  <section aria-label="Текущая игра" className="game-activity-card px-2.5 py-3">
   <div className="flex min-w-0 items-center gap-2">
    <span className="bg-muted/75 text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
     <Gamepad2 className="size-4" aria-hidden="true" />
    </span>
    <div className="min-w-0 flex-1">
     <TooltipLabel content={game.name}>
      <p className="truncate text-sm leading-tight font-semibold">{game.name}</p>
     </TooltipLabel>
     <p className="text-muted-foreground truncate text-xs">Не публикуется</p>
    </div>
    <TooltipLabel content={toggleLabel}>
     <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground aria-pressed:text-primary"
      aria-label="Игровой оверлей"
      aria-pressed={enabled}
      disabled={busy}
      onClick={() => void toggleOverlay()}
     >
      <ToggleIcon className="size-[18px]" aria-hidden="true" />
     </Button>
    </TooltipLabel>
   </div>
   {failed && (
    <p role="alert" className="text-destructive mt-1 text-xs">
     Не удалось переключить оверлей.
    </p>
   )}
  </section>
 );
}
