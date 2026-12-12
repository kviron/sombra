export function recordingGesture(
 point: Pick<PointerEvent, 'clientX' | 'clientY'>,
 startY: number,
 bounds: Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>
) {
 const {clientX: x, clientY: y} = point;
 if (x < bounds.left || x > bounds.right || y > bounds.bottom) return 'cancel';
 if (startY - y >= 52 && x >= bounds.right - 84) return 'lock';
 return y < bounds.top ? 'cancel' : 'hold';
}
