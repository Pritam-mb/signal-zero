import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { SignalLamp } from './TimelinePanel';
import type { CoreSnapshot, SectionId, TrainId } from '../types';

interface Props {
  snapshot: CoreSnapshot;
  priorityTrain: TrainId;
  onYield?: (tid: TrainId) => void;
  onRetry?: (tid: TrainId) => void;
  interactive?: boolean;
  busy?: boolean;
}

// Triangle vertices in a 640x430 viewBox
const V_TOP = { x: 320, y: 74 };
const V_LEFT = { x: 168, y: 318 };
const V_RIGHT = { x: 472, y: 318 };

// Section track segments (A: left, B: bottom, C: right)
const SECTION_GEOM: Record<
  SectionId,
  {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    midX: number;
    midY: number;
    labelX: number;
    labelY: number;
  }
> = {
  A: {
    x1: V_TOP.x,
    y1: V_TOP.y,
    x2: V_LEFT.x,
    y2: V_LEFT.y,
    midX: (V_TOP.x + V_LEFT.x) / 2,
    midY: (V_TOP.y + V_LEFT.y) / 2,
    labelX: 198,
    labelY: 184,
  },
  B: {
    x1: V_LEFT.x,
    y1: V_LEFT.y,
    x2: V_RIGHT.x,
    y2: V_RIGHT.y,
    midX: (V_LEFT.x + V_RIGHT.x) / 2,
    midY: V_LEFT.y,
    labelX: 320,
    labelY: 337,
  },
  C: {
    x1: V_RIGHT.x,
    y1: V_RIGHT.y,
    x2: V_TOP.x,
    y2: V_TOP.y,
    midX: (V_RIGHT.x + V_TOP.x) / 2,
    midY: (V_RIGHT.y + V_TOP.y) / 2,
    labelX: 442,
    labelY: 184,
  },
};

// Train parked positions outside the triangle
const TRAIN_POS: Record<TrainId, { x: number; y: number; entryX: number; entryY: number }> = {
  T1: { x: 86, y: 158, entryX: SECTION_GEOM.A.midX, entryY: SECTION_GEOM.A.midY },
  T2: { x: 320, y: 396, entryX: SECTION_GEOM.B.midX, entryY: SECTION_GEOM.B.midY },
  T3: { x: 554, y: 158, entryX: SECTION_GEOM.C.midX, entryY: SECTION_GEOM.C.midY },
};

// Inner triangle blocked-request curves with label positions
const BLOCK_ARROW: Record<
  `${SectionId}_${SectionId}`,
  { path: string; lx: number; ly: number }
> = {
  A_B: { path: 'M 258 198 Q 256 268 308 296', lx: 256, ly: 266 },
  B_C: { path: 'M 332 296 Q 384 268 382 198', lx: 384, ly: 266 },
  C_A: { path: 'M 372 182 Q 320 138 268 182', lx: 320, ly: 150 },
  A_C: { path: 'M 268 182 Q 320 138 372 182', lx: 320, ly: 150 },
  B_A: { path: 'M 308 296 Q 256 268 258 198', lx: 256, ly: 266 },
  C_B: { path: 'M 382 198 Q 384 268 332 296', lx: 384, ly: 266 },
  A_A: { path: '', lx: 0, ly: 0 },
  B_B: { path: '', lx: 0, ly: 0 },
  C_C: { path: '', lx: 0, ly: 0 },
};

// Which train holding which section blocks priority train's next request
function isRecommendedYield(snapshot: CoreSnapshot, tid: TrainId, priorityTrain: TrainId): boolean {
  if (!snapshot.deadlocked || tid === priorityTrain) return false;
  const pReq = snapshot.trains[priorityTrain]?.requested_section;
  if (!pReq) return false;
  return snapshot.sections[pReq]?.holder === tid;
}

function sectionColor(state: 'free' | 'tentative' | 'occupied'): string {
  if (state === 'occupied') return 'var(--green)';
  if (state === 'tentative') return 'var(--amber)';
  return 'var(--muted)';
}

function trainBadgeColor(status: string): string {
  switch (status) {
    case 'blocked':
      return 'var(--red)';
    case 'crossing':
      return 'var(--green)';
    case 'completed':
      return 'var(--green)';
    case 'paused':
      return 'var(--paused)';
    case 'holding':
      return 'var(--amber)';
    default:
      return 'var(--muted)';
  }
}

function renderSleepers(x1: number, y1: number, x2: number, y2: number, count = 10) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 8;
  const ny = (dx / len) * 8;
  const lines = [];
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const cx = x1 + dx * t;
    const cy = y1 + dy * t;
    lines.push(
      <line
        key={i}
        x1={cx - nx}
        y1={cy - ny}
        x2={cx + nx}
        y2={cy + ny}
        stroke="var(--strong)"
        strokeWidth="1"
        strokeLinecap="round"
      />
    );
  }
  return lines;
}

export const JunctionDiagram: React.FC<Props> = ({
  snapshot,
  priorityTrain,
  onYield,
  onRetry,
  interactive = true,
  busy = false,
}) => {
  const marker = useId().replace(/:/g, '');
  const trainIds: TrainId[] = ['T1', 'T2', 'T3'];
  const sectionIds: SectionId[] = ['A', 'B', 'C'];

  const blockedEdges = trainIds
    .map((tid) => {
      const tr = snapshot.trains[tid];
      if (!tr || tr.status !== 'blocked' || !tr.requested_section || tr.held_sections.length === 0) {
        return null;
      }
      const fromSec = tr.held_sections[0];
      const toSec = tr.requested_section;
      const key = `${fromSec}_${toSec}` as keyof typeof BLOCK_ARROW;
      return { tid, fromSec, toSec, ...BLOCK_ARROW[key] };
    })
    .filter(Boolean) as {
    tid: TrainId;
    fromSec: SectionId;
    toSec: SectionId;
    path: string;
    lx: number;
    ly: number;
  }[];

  const previous = useRef(blockedEdges);
  const [retiring, setRetiring] = useState<typeof blockedEdges>([]);
  useLayoutEffect(() => {
    const removed = previous.current.filter(old => !blockedEdges.some(edge => edge.tid === old.tid));
    previous.current = blockedEdges;
    setRetiring(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? [] : removed);
    const timeout = window.setTimeout(() => setRetiring([]), 420);
    return () => window.clearTimeout(timeout);
  }, [snapshot]);

  const allDone = snapshot.all_completed;

  return (
    <div>
      <div className={`junction-svg-wrap ${allDone ? 'cleared' : snapshot.deadlocked ? 'locked' : ''}`}>
        <div className="plate-caption"><span>Interlocking plan</span><span>Sections A—C</span></div>
        <svg viewBox="0 26 640 410" width="100%" role="img" aria-label={`Triangle railway junction. ${blockedEdges.map(e=>`${e.tid} holds ${e.fromSec} and requests ${e.toSec}, held by ${snapshot.sections[e.toSec].holder}`).join(". ")}`}>
          <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M1 1l5 2.5L1 6" fill="none" stroke="var(--red)"/></marker></defs>
          <path d="M24 48h16m-8-8v16M600 48h16m-8-8v16M24 415h16m-8-8v16M600 415h16m-8-8v16" stroke="var(--strong)"/>
          {trainIds.map(id=>{const p=TRAIN_POS[id];return <line key={id} x1={p.x} y1={p.y} x2={p.entryX} y2={p.entryY} stroke="var(--muted)" strokeWidth="1"/>})}
          {sectionIds.map(id=>{
            const g=SECTION_GEOM[id],sec=snapshot.sections[id],color=sectionColor(sec.state);
            const angle=Math.atan2(g.y2-g.y1,g.x2-g.x1)*180/Math.PI, length=Math.hypot(g.x2-g.x1,g.y2-g.y1);
            return <g key={id}>{renderSleepers(g.x1,g.y1,g.x2,g.y2,28)}
              <g transform={`translate(${g.x1},${g.y1}) rotate(${angle})`} stroke={color} strokeWidth="1.5"><path d={`M0 -3H${length} M0 3H${length}`}/></g>
              <rect x={g.x1-4} y={g.y1-4} width="8" height="8" fill="var(--panel)" stroke="var(--secondary)"/>
              <g transform={`translate(${g.labelX},${g.labelY})`}><rect x="-10" y="-13" width="20" height="20" fill="var(--panel)" stroke={color}/><text y="2">{id}</text><text className="draft-note" y="23">{sec.holder??'FREE'} {sec.holder && sec.state.toUpperCase()}</text></g>
            </g>;
          })}
          {[...blockedEdges,...retiring.filter(e=>!blockedEdges.some(b=>b.tid===e.tid))].map(e=><g key={e.tid} className={retiring.includes(e)?'retract-request':''}>
            <path d={e.path} className="blocked-edge-anim" fill="none" stroke="var(--red)" strokeWidth="1.5" markerEnd={`url(#${marker})`}/>
            <text x={e.lx} y={e.ly-5} className="request-label">REQ {e.toSec}</text><text x={e.lx} y={e.ly+7} className="request-detail">{e.tid} {e.fromSec} to {e.toSec} held by {snapshot.sections[e.toSec].holder}</text></g>)}
          <text x="320" y="217" className={snapshot.deadlocked?'aspect-red':allDone?'aspect-green':''}>{snapshot.deadlocked?'DEADLOCK CYCLE':allDone?'JUNCTION CLEARED':'SCAN ACTIVE'}</text>
          <text x="320" y="236" className="draft-note">{snapshot.deadlocked?'T1 → T2 → T3 → T1':snapshot.crossing_sequence.join(' → ')}</text>
          {trainIds.map(id=>{
            const tr=snapshot.trains[id],p=TRAIN_POS[id],col=trainBadgeColor(tr.status);
            const first=SECTION_GEOM[tr.route[0]],next=SECTION_GEOM[tr.route[1]];
            const d=`M${p.x} ${p.y} L${first.midX} ${first.midY} L${first.x2} ${first.y2} L${next.midX} ${next.midY}`;
            return <g key={id}>
              {tr.status==='crossing' && <><path className="crossing-wake" d={d} pathLength="1"/><rect x="-5" y="-2" width="10" height="4" className="crossing-light" style={{offsetPath:`path("${d}")`}}/></>}
              <g transform={`translate(${p.x},${p.y})`}>
                <rect x="-53" y="-19" width="106" height="38" fill="var(--raised)" stroke="var(--strong)"/>
                <rect x="-44" y="-9" width="7" height="7" fill={col}/>
                <text x="-18" y="-2">{id}</text><text x="26" y="-2" className="draft-note">{tr.route.join('→')}</text>
                <text y="12" className="draft-note">{tr.status.toUpperCase()} {tr.crossing_order?'#'+tr.crossing_order:''}</text>
                {id===priorityTrain && <text y="-25" className="express-text">EXPRESS</text>}
              </g>
            </g>;
          })}
        </svg>
      </div>

      {/* Legend */}
      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: 'var(--muted)' }} /> Free section
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: 'var(--amber)' }} /> Tentative booking
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: 'var(--red)' }} /> Blocked request
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: 'var(--green)' }} /> Occupied / crossing
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: 'var(--paused)' }} /> Paused until other crosses
        </span>
      </div>

      {interactive && <TrainPanels snapshot={snapshot} priorityTrain={priorityTrain} onYield={onYield} onRetry={onRetry} busy={busy} />}
    </div>
  );
};

export function TrainPanels({ snapshot, priorityTrain, onYield, onRetry, busy }: Props) {
  const trainIds: TrainId[] = ['T1', 'T2', 'T3'];
  return (
    <div className="train-cards">
      {trainIds.map((tid) => {
        const tr = snapshot.trains[tid];
        const holdsOccupied = tr.held_sections.some(
          (s) => snapshot.sections[s].state === 'occupied'
        );
        const canYield =
          !busy && !tr.completed && tr.held_sections.length > 0 && !holdsOccupied;
        const canRetry = !busy && !tr.completed && !tr.paused;
        const isPriority = tid === priorityTrain;
        const rec = isRecommendedYield(snapshot, tid, priorityTrain);

        return (
          <div key={tid} className={`train-card ${tr.status}`}>
            <div className="train-card-top">
              <div className="train-id">
                <SignalLamp color={trainBadgeColor(tr.status)} />{tid}
                {isPriority && <span className="express-tag">EXPRESS</span>}
              </div>
              <span
                className={`pill ${
                  tr.status === 'blocked'
                    ? 'red'
                    : tr.status === 'completed' || tr.status === 'crossing'
                      ? 'green'
                      : tr.status === 'paused'
                        ? 'violet'
                        : 'amber'
                }`}
              >
                {tr.completed && tr.crossing_order
                  ? `CROSSED #${tr.crossing_order}`
                  : tr.status.toUpperCase()}
              </span>
            </div>
            <div className="train-meta">
              <span>Route: {tr.route.join(' → ')}</span>
              <span>
                Holding: {tr.held_sections.length ? tr.held_sections.join(', ') : 'none'}
              </span>
              <span>Requesting: {tr.requested_section ?? '—'}</span>
            </div>
            <div className="train-actions">
              <button
                className={`btn btn-yield ${rec ? 'recommended' : ''}`}
                style={{ flex: 1 }}
                disabled={!canYield}
                onClick={() => onYield?.(tid)}
                title="Release tentative booking and pause until another train crosses"
              >
                Yield {tid}
              </button>
              <button
                className="btn"
                style={{ padding: '5px 9px', fontSize: 12 }}
                disabled={!canRetry}
                onClick={() => onRetry?.(tid)}
                title="Retry next section request"
              >
                Retry
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
