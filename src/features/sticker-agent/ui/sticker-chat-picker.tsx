import {ChevronDown, Eraser, MessageSquare, Plus, Trash2} from 'lucide-react';
import {useRef, useState} from 'react';
import {AlertDialog} from 'radix-ui';
import {Button} from '@/shared/ui/button';
import {
 DropdownMenu,
 DropdownMenuContent,
 DropdownMenuItem,
 DropdownMenuRadioGroup,
 DropdownMenuRadioItem,
 DropdownMenuSeparator,
 DropdownMenuTrigger
} from '@/shared/ui/dropdown-menu';
import type {StickerAgentChat} from '@/shared/types';

export function StickerChatPicker({
 chats,
 selected,
 busy,
 error,
 onSelect,
 onChange
}: {
 chats: StickerAgentChat[] | undefined;
 selected: StickerAgentChat | undefined;
 busy: boolean;
 error: string;
 onSelect: (id: string) => void;
 onChange: (action: 'create' | 'clear' | 'delete') => Promise<boolean>;
}) {
 const trigger = useRef<HTMLButtonElement>(null);
 const [action, setAction] = useState<'clear' | 'delete'>();
 const deleteChat = action === 'delete';
 return (
  <>
   <DropdownMenu>
    <DropdownMenuTrigger asChild>
     <Button
      ref={trigger}
      type="button"
      variant="ghost"
      size="sm"
      className="max-w-full rounded-lg"
      aria-label="Чаты со стикер-агентом"
      disabled={busy || !chats}
     >
      <MessageSquare />
      <span className="truncate">{selected?.title || 'Чаты'}</span>
      <ChevronDown />
     </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="z-[1055] w-60">
     {chats && chats.length > 0 && (
      <>
       <DropdownMenuRadioGroup value={selected?.id ?? ''} onValueChange={onSelect}>
        {chats.map(chat => (
         <DropdownMenuRadioItem key={chat.id} value={chat.id}>
          <span className="truncate">{chat.title}</span>
         </DropdownMenuRadioItem>
        ))}
       </DropdownMenuRadioGroup>
       <DropdownMenuSeparator />
      </>
     )}
     <DropdownMenuItem disabled={!chats || chats.length >= 3} onSelect={() => void onChange('create')}>
      <Plus /> Новый чат
     </DropdownMenuItem>
     {selected && (
      <>
       <DropdownMenuItem onSelect={() => setAction('clear')}>
        <Eraser /> Очистить чат
       </DropdownMenuItem>
       <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setAction('delete')}>
        <Trash2 /> Удалить чат
       </DropdownMenuItem>
      </>
     )}
    </DropdownMenuContent>
   </DropdownMenu>
   <AlertDialog.Root
    open={!!action}
    onOpenChange={open => {
     if (!open) setAction(undefined);
    }}
   >
    <AlertDialog.Portal>
     <AlertDialog.Overlay className="fixed inset-0 z-[1060] bg-black/55" />
     <AlertDialog.Content
      className="border-border bg-background text-foreground fixed top-1/2 left-1/2 z-[1061] w-[min(24rem,calc(100%-2rem))] -translate-1/2 rounded-xl border p-5 shadow-lg"
      onCloseAutoFocus={event => {
       event.preventDefault();
       trigger.current?.focus();
      }}
     >
      <AlertDialog.Title className="text-base font-semibold">
       {deleteChat ? 'Удалить чат?' : 'Очистить чат?'}
      </AlertDialog.Title>
      <AlertDialog.Description className="text-muted-foreground mt-2 text-sm">
       История этого чата будет удалена.
      </AlertDialog.Description>
      {error && (
       <p role="alert" className="text-destructive mt-2 text-sm">
        {error}
       </p>
      )}
      <div className="mt-5 flex justify-end gap-2">
       <AlertDialog.Cancel asChild>
        <Button type="button" variant="ghost">
         Отмена
        </Button>
       </AlertDialog.Cancel>
       <Button
        type="button"
        variant="destructive"
        disabled={busy}
        onClick={() => {
         if (action)
          void onChange(action).then(changed => {
           if (changed) setAction(undefined);
          });
        }}
       >
        {deleteChat ? 'Удалить чат' : 'Очистить чат'}
       </Button>
      </div>
     </AlertDialog.Content>
    </AlertDialog.Portal>
   </AlertDialog.Root>
  </>
 );
}
