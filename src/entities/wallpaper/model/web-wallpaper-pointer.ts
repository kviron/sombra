type Movement = Pick<PointerEvent, 'isTrusted' | 'pointerType' | 'isPrimary' | 'clientX' | 'clientY' | 'buttons'>;
type View = Pick<DOMRectReadOnly, 'left' | 'top' | 'width' | 'height'>;
type Size = Pick<View, 'width' | 'height'>;

/** Coarse position in the visible, object-cover backdrop; never physical screen coordinates. */
export function wallpaperPointer(event: Movement, view: View, image: Size) {
 if (!event.isTrusted || !event.isPrimary || event.pointerType !== 'mouse' || event.buttons) return;
 if (!(view.width > 0 && view.height > 0 && image.width > 0 && image.height > 0)) return;
 const dx = event.clientX - view.left;
 const dy = event.clientY - view.top;
 if (!(dx >= 0 && dx <= view.width && dy >= 0 && dy <= view.height)) return;
 // object-cover's source fractions include cropping after a window resize or DPI change.
 const scale = Math.max(view.width / image.width, view.height / image.height);
 const width = image.width * scale;
 const height = image.height * scale;
 const x = (dx + (width - view.width) / 2) / width;
 const y = (dy + (height - view.height) / 2) / height;
 return {x: Math.round(x * 1023), y: Math.round(y * 1023)};
}
