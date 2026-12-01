import type {CacheInfo} from '@/shared/types';
import {FolderOpen, Undo2} from 'lucide-react';
import {SettingsField} from '@/shared/ui/settings-field';
import {Input} from '@/shared/ui/input';
import {Button} from '@/shared/ui/button';
import {TooltipLabel} from '@/shared/ui/tooltip';

export function CacheDirectoryField({
 directory,
 disabled,
 onChoose,
 onReset
}: {
 directory: NonNullable<CacheInfo['directory']>;
 disabled: boolean;
 onChoose: () => void;
 onReset: () => void;
}) {
 return (
  <SettingsField
   className="approved-cache-row"
   label="Папка кэша"
   htmlFor="attachment-cache-directory"
   description="Для всех аккаунтов на этом компьютере. При смене папки локальный кэш переносится."
   control={
    <div className="flex w-full items-center justify-end gap-2">
     <div className="relative flex min-w-0 flex-1 items-center">
      <Input
       id="attachment-cache-directory"
       readOnly
       value={directory.path}
       title={directory.path}
       className="pr-9"
       disabled={disabled}
      />
      <TooltipLabel content="Выбрать папку">
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="absolute top-1/2 right-0 -translate-y-1/2"
        aria-label="Выбрать папку кэша"
        disabled={disabled}
        onClick={onChoose}
       >
        <FolderOpen size={16} />
       </Button>
      </TooltipLabel>
     </div>
     {directory.custom && (
      <TooltipLabel content="Вернуть стандартную папку">
       <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="Вернуть стандартную папку кэша"
        disabled={disabled}
        onClick={onReset}
       >
        <Undo2 />
       </Button>
      </TooltipLabel>
     )}
    </div>
   }
  />
 );
}
