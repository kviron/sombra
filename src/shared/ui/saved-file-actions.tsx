import {ExternalLink, FolderOpen} from 'lucide-react';
import {toast} from 'sonner';
import {tauri} from '@/shared/api/tauri';
import {Button} from './button';
import {TooltipLabel} from './tooltip';

type SavedFileProps = {path: string; onMissing?: () => void};

export function SavedFileActions({path, onMissing}: SavedFileProps) {
 async function open(reveal: boolean) {
  try {
   await tauri.commands.files.openSavedAttachment(path, reveal);
  } catch (error) {
   if (String(error).includes('SAVED_ATTACHMENT_MISSING')) {
    onMissing?.();
    toast.error('Файл больше не найден в папке «Загрузки».');
   } else {
    toast.error(typeof error === 'string' ? error : 'Не удалось выполнить действие с файлом.');
   }
  }
 }

 return (
  <span className="inline-flex shrink-0 items-center gap-0.5">
   <TooltipLabel content="Показать в папке">
    <Button
     type="button"
     variant="ghost"
     size="icon-sm"
     aria-label="Показать в папке"
     onClick={event => {
      event.stopPropagation();
      void open(true);
     }}
    >
     <FolderOpen />
    </Button>
   </TooltipLabel>
   <TooltipLabel content="Открыть файл">
    <Button
     type="button"
     variant="ghost"
     size="icon-sm"
     aria-label="Открыть файл"
     onClick={event => {
      event.stopPropagation();
      void open(false);
     }}
    >
     <ExternalLink />
    </Button>
   </TooltipLabel>
  </span>
 );
}

export function showSavedFileToast({path, onMissing}: SavedFileProps) {
 toast.success('Файл сохранён в Загрузки', {
  description: (
   <span className="flex min-w-0 items-center justify-between gap-2">
    <span className="min-w-0 wrap-anywhere">{path}</span>
    <SavedFileActions path={path} onMissing={onMissing} />
   </span>
  ),
  duration: 8000
 });
}
