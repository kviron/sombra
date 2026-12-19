import {useCallback, type ComponentProps, type Ref} from 'react';
import {AlertDialog, Dialog} from 'radix-ui';
import {cn} from '@/shared/lib/utils';

const openBackdrops: HTMLDivElement[] = [];

function syncBackdrops() {
 openBackdrops.forEach((element, index) => {
  element.dataset.sombraBackdrop = index === openBackdrops.length - 1 ? 'active' : 'covered';
 });
}

/** Only the top modal paints a backdrop. Underlying dialogs keep their own focus and click layers. */
function useBackdropRef(ref: Ref<HTMLDivElement> | undefined) {
 return useCallback(
  (element: HTMLDivElement | null) => {
   if (!element) return;
   const cleanup = typeof ref === 'function' ? ref(element) : undefined;
   if (ref && typeof ref !== 'function') ref.current = element;
   openBackdrops.push(element);
   syncBackdrops();
   return () => {
    const index = openBackdrops.indexOf(element);
    if (index >= 0) openBackdrops.splice(index, 1);
    delete element.dataset.sombraBackdrop;
    syncBackdrops();
    if (typeof cleanup === 'function') cleanup();
    else if (typeof ref === 'function') ref(null);
    else if (ref) ref.current = null;
   };
  },
  [ref]
 );
}

export function DialogBackdrop({className, ref, ...props}: ComponentProps<typeof Dialog.Overlay>) {
 const track = useBackdropRef(ref);
 return <Dialog.Overlay ref={track} className={cn('sombra-modal-overlay fixed inset-0', className)} {...props} />;
}

export function DialogSurface({className, ...props}: ComponentProps<typeof Dialog.Content>) {
 return <Dialog.Content className={cn('sombra-dialog-surface', className)} {...props} />;
}

/** Legacy dialogs keep their own focus and dismissal logic but use the same material. */
export function ModalBackdrop({className, ref, ...props}: ComponentProps<'div'>) {
 const track = useBackdropRef(ref);
 return <div ref={track} className={cn('sombra-modal-overlay fixed inset-0', className)} {...props} />;
}

export function ModalSurface({className, ...props}: ComponentProps<'section'>) {
 return <section className={cn('sombra-dialog-surface', className)} {...props} />;
}

export function AlertBackdrop({className, ref, ...props}: ComponentProps<typeof AlertDialog.Overlay>) {
 const track = useBackdropRef(ref);
 return <AlertDialog.Overlay ref={track} className={cn('sombra-modal-overlay fixed inset-0', className)} {...props} />;
}

export function AlertSurface({className, ...props}: ComponentProps<typeof AlertDialog.Content>) {
 return <AlertDialog.Content className={cn('sombra-dialog-surface', className)} {...props} />;
}

/** Focus loss or a native window click is not a request to dismiss a dialog. */
export function preventNativeTitlebarOutside(event: CustomEvent<{originalEvent: Event}>) {
 const target = event.detail.originalEvent.target;
 if (target instanceof Element && target.closest('[data-native-title-bar]')) event.preventDefault();
}
