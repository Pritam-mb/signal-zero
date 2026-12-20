import React from 'react';
import type { SimEvent } from '../types';

export function SignalLamp({ color }: { color?: string }) {
  return <i aria-hidden="true" className="signal-lamp" style={{ color }} />;
}

interface Props {
  events: SimEvent[];
  selectedIndex: number;
  onSelectIndex: (idx: number) => void;
}

function eventClass(eventType: string): string {
  if (eventType.includes('cross')) return 'crossing';
  if (eventType.includes('yield')) return 'yield';
  if (eventType.includes('blocked')) return 'blocked';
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
