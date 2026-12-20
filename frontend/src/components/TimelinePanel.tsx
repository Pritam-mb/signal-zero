import React from 'react';
import type { SimEvent } from '../types';

export function SignalLamp({ color }: { color?: string }) {
  return <i aria-hidden="true" className="signal-lamp" style={{ color }} />;
}

export function Divider({value,change}:{value:number;change:(v:number)=>void}) {
  function update(v:number) { change(Math.max(32,Math.min(78,Math.round(v)))); }
  return <div className="divider" role="separator" aria-label="Resize panes" aria-orientation="vertical" aria-valuemin={32} aria-valuemax={78} aria-valuenow={value} tabIndex={0}
    onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
    onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){const box=e.currentTarget.parentElement!.getBoundingClientRect();update((e.clientX-box.left)/box.width*100);}}}
    onPointerUp={e=>e.currentTarget.releasePointerCapture(e.pointerId)}
    onKeyDown={e=>{if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();e.stopPropagation();update(value+(e.key==='ArrowRight'?2:-2));}}}/>;
}

interface Props {
  events: SimEvent[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
}

function eventClass(eventType: string): string {
  if (eventType.includes('cross')) return 'crossing';
  if (eventType.includes('yield')) return 'yield';
  if (eventType.includes('blocked') || eventType.includes('deadlock')) return 'blocked';
  return '';
}

export const TimelinePanel: React.FC<Props> = ({
  events,
  selectedIndex,
  onSelectIndex,
}) => {
  const rail = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const list = rail.current;
    const item = list?.children[selectedIndex] as HTMLElement | undefined;
    if (list && item) {
      const top = item.offsetTop;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (top + item.offsetHeight > list.scrollTop + list.clientHeight)
        list.scrollTop = top + item.offsetHeight - list.clientHeight;
    }
  }, [selectedIndex, events]);
  if (!events.length) {
    return <div className="empty-state">No events recorded yet.</div>;
  }

  return (
    <div className="timeline-list" ref={rail}>
      {events.map((evt, idx) => (
        <button
          key={evt.event_id}
          type="button" aria-current={idx === selectedIndex ? "step" : undefined}
          className={`timeline-item ${eventClass(evt.event_type)} ${
            idx === selectedIndex ? 'active' : ''
          }`}
          onClick={() => onSelectIndex(idx)}
        >
          <SignalLamp /><div className="timeline-item-head">
            <span>
              v{evt.state_version} · step {evt.step} · {evt.actor}
            </span>
            <span>{evt.trains_completed}/3 crossed</span>
          </div>
          <div className="timeline-item-msg">{evt.message}</div>
        </button>
      ))}
    </div>
  );
};
