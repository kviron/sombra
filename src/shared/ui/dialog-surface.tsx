import type {ComponentProps} from 'react';
import {Dialog} from 'radix-ui';
import {cn} from '@/shared/lib/utils';

export function DialogBackdrop({className, ...props}: ComponentProps<typeof Dialog.Overlay>) {
 return <Dialog.Overlay className={cn('sombra-modal-overlay fixed inset-0', className)} {...props} />;
}

export function DialogSurface({className, ...props}: ComponentProps<typeof Dialog.Content>) {
 return <Dialog.Content className={cn('sombra-dialog-surface', className)} {...props} />;
}
