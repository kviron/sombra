import {MousePointer2} from 'lucide-react';
import {useEffect, useRef} from 'react';
import {tauri} from '@/shared/api';

type CursorPoint = {x: number; y: number};

export function OverlayCursor({interactive}: {interactive: boolean}) {
 const cursor = useRef<HTMLDivElement>(null);

 useEffect(() => {
  let active = true;
  const listener = tauri.events.listenCurrentWindow<CursorPoint | null>('game-overlay-cursor', point => {
   const element = cursor.current;
   if (!element || !active) return;
   element.hidden = !point;
   if (point) element.style.transform = `translate3d(${point.x}px, ${point.y}px, 0)`;
  });
  return () => {
   active = false;
   void listener.then(stop => stop());
  };
 }, []);

 return (
  <div ref={cursor} hidden aria-hidden="true" data-interactive={interactive} className="game-overlay-cursor">
   <MousePointer2 size={20} fill="white" stroke="black" />
  </div>
 );
}
