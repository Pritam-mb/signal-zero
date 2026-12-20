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
    labelY: 348,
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
  if (state === 'occupied') return '#10b981';
  if (state === 'tentative') return '#f59e0b';
  return '#3b4a5e';
}

function trainBadgeColor(status: string): string {
  switch (status) {
    case 'blocked':
      return '#ef4444';
    case 'crossing':
      return '#10b981';
    case 'completed':
      return '#10b981';
    case 'paused':
      return '#a78bfa';
    case 'holding':
      return '#f59e0b';
    default:
      return '#3b4a5e';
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
        stroke="#273449"
        strokeWidth="2.5"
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
        <svg viewBox="0 26 640 410" width="100%" role="img" aria-label="Triangle railway junction A, B, C">
          <defs>
            <marker
              id={marker}
              markerWidth="5"
              markerHeight="5"
              viewBox="0 0 8 8" refX="6"
              refY="4"
              orient="auto"
            >
              <path d="M0,1 L7,4 L0,7 Z" fill="#ef4444" />
            </marker>
            <filter id={marker + "-glow"} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Subtle center deadlock indicator */}
          {snapshot.deadlocked && (
            <g>
              <polygon
                points={`${V_TOP.x},${V_TOP.y + 44} ${V_LEFT.x + 42},${V_LEFT.y - 22} ${V_RIGHT.x - 42},${V_RIGHT.y - 22}`}
                fill="rgba(239, 68, 68, 0.09)"
                stroke="rgba(239, 68, 68, 0.36)"
                strokeWidth="1.5"
                strokeDasharray="5 4"
              />
              <text
                x="320"
                y="224"
                textAnchor="middle"
                fill="#fca5a5"
                fontSize="11.5"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
                letterSpacing="0.06em"
              >
                DEADLOCK CYCLE
              </text>
              <text
                x="320"
                y="241"
                textAnchor="middle"
                fill="#f87171"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                T1 → T2 → T3 → T1
              </text>
            </g>
          )}

          {allDone && (
            <g>
              <polygon
                points={`${V_TOP.x},${V_TOP.y + 44} ${V_LEFT.x + 42},${V_LEFT.y - 22} ${V_RIGHT.x - 42},${V_RIGHT.y - 22}`}
                fill="rgba(16, 185, 129, 0.09)"
                stroke="rgba(16, 185, 129, 0.4)"
                strokeWidth="1.5"
              />
              <text
                x="320"
                y="222"
                textAnchor="middle"
                fill="#6ee7b7"
                fontSize="13"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
                letterSpacing="0.05em"
              >
                JUNCTION CLEARED
              </text>
              <text
                x="320"
                y="242"
                textAnchor="middle"
                fill="#a7f3d0"
                fontSize="11.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {snapshot.crossing_sequence.join(' → ')}
              </text>
            </g>
          )}

          {/* Approach feeder tracks from parked trains to first section */}
          {trainIds.map((tid) => {
            const p = TRAIN_POS[tid];
            const tr = snapshot.trains[tid];
            const stroke = tr.completed
              ? '#1c2a3c'
              : tr.paused
                ? '#7c3aed'
                : tr.status === 'blocked'
                  ? '#991b1b'
                  : '#3b4a5e';
            return (
              <line
                key={`feeder-${tid}`}
                x1={p.x}
                y1={p.y}
                x2={p.entryX}
                y2={p.entryY}
                stroke={stroke}
                strokeWidth="3"
                strokeDasharray={tr.paused ? '5 5' : undefined}
              />
            );
          })}

          {/* Track sleepers under sections A, B, C */}
          {sectionIds.map((sid) => {
            const g = SECTION_GEOM[sid];
            return <g key={`slp-${sid}`}>{renderSleepers(g.x1, g.y1, g.x2, g.y2, 28)}</g>;
          })}

          {/* Triangle Track Sections A, B, C */}
          {sectionIds.map((sid) => {
            const g = SECTION_GEOM[sid];
            const sec = snapshot.sections[sid];
            const col = sectionColor(sec.state);
            return (
              <g key={sid}>
                {/* Outer rail glow */}
                <line
                  x1={g.x1}
                  y1={g.y1}
                  x2={g.x2}
                  y2={g.y2}
                  stroke={col}
                  strokeWidth={sec.state === 'free' ? 10 : 16}
                  strokeLinecap="round"
                  opacity={sec.state === 'free' ? 0.25 : 0.22}
                />
                {/* Main rail */}
                <line
                  x1={g.x1}
                  y1={g.y1}
                  x2={g.x2}
                  y2={g.y2}
                  stroke={col}
                  strokeWidth="8"
                  strokeLinecap="round"
                />
                {/* Crisp inner track highlight */}
                <line
                  x1={g.x1}
                  y1={g.y1}
                  x2={g.x2}
                  y2={g.y2}
                  stroke="#111722"
                  strokeWidth="4"
                  opacity="0.96"
                  strokeLinecap="round"
                />
                {/* Section badge */}
                <rect
                  x={g.labelX - 32}
                  y={g.labelY - 15}
                  width="64"
                  height="30"
                  rx="7"
                  fill="#0b111b"
                  stroke={col}
                  strokeWidth="1.6"
                />
                <text
                  x={g.labelX}
                  y={g.labelY}
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="11.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {sid}
                </text>
                <text
                  x={g.labelX}
                  y={g.labelY + 10.5}
                  textAnchor="middle"
                  fill={sec.holder ? col : '#64748b'}
                  fontSize="8.2"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {sec.holder ? `${sec.holder} ${sec.state === 'occupied' ? 'OCC' : 'RES'}` : 'FREE'}
                </text>
              </g>
            );
          })}

          {trainIds.filter(id => snapshot.trains[id].status === 'crossing').map(id => {
            const route = snapshot.trains[id].route;
            const first = SECTION_GEOM[route[0]];
            const next = SECTION_GEOM[route[1]];
            const origin = TRAIN_POS[id];
            const d = `M${origin.x} ${origin.y} L${first.midX} ${first.midY} L${first.x2} ${first.y2} L${next.midX} ${next.midY}`;
            return <g key={id}><path className="crossing-wake" d={d} pathLength="1" />
              <circle className="crossing-light" r="5" style={{ offsetPath: `path("${d}")` }} /></g>;
          })}

          {/* Corner junction switch nodes with pulsing red signal when deadlocked */}
          {[V_TOP, V_LEFT, V_RIGHT].map((v, i) => (
            <g key={`v-${i}`}>
              {snapshot.deadlocked && (
                <circle
                  cx={v.x}
                  cy={v.y}
                  r="11"
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="2"
                  className="signal-pulse" style={{ animationDelay: `${-i * 0.42}s` }}
                />
              )}
              <circle
                cx={v.x}
                cy={v.y}
                r="8"
                fill="#0b111b"
                stroke={snapshot.deadlocked ? '#ef4444' : allDone ? '#10b981' : '#64748b'}
                strokeWidth="2.5"
              />
              <circle
                cx={v.x}
                cy={v.y}
                r="2.5"
                fill={snapshot.deadlocked ? '#ef4444' : allDone ? '#10b981' : '#94a3b8'}
              />
            </g>
          ))}

          {/* Red blocked request arrows inside the triangle */}
          {[...blockedEdges, ...retiring.filter(old => !blockedEdges.some(e => e.tid === old.tid))].map((edge) => (
            <g key={`blk-${edge.tid}`} className={retiring.includes(edge) ? "retract-request" : undefined}>
              <path
                d={edge.path}
                fill="none"
                stroke="#ef4444"
                strokeWidth="3"
                filter={`url(#${marker}-glow)`}
                className="blocked-edge-anim"
                markerEnd={`url(#${marker})`}
              />
              <rect
                x={edge.lx - 26}
                y={edge.ly - 8}
                width="52"
                height="15"
                rx="4"
                fill="#240b10"
                stroke="rgba(239,68,68,0.65)"
                strokeWidth="1"
              />
              <text
                x={edge.lx}
                y={edge.ly + 2.5}
                textAnchor="middle"
                fill="#fecaca"
                fontSize="8"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                REQ {edge.toSec}
              </text>
            </g>
          ))}

          {/* Trains placed outside the junction */}
          {trainIds.map((tid) => {
            const p = TRAIN_POS[tid];
            const tr = snapshot.trains[tid];
            const badgeCol = trainBadgeColor(tr.status);
            const isPriority = tid === priorityTrain;
            return (
              <g key={`train-${tid}`} transform={`translate(${p.x}, ${p.y})`}>
                <rect
                  x="-50"
                  y="-25"
                  width="100"
                  height="50"
                  rx="11"
                  fill="#0f1726"
                  stroke={badgeCol}
                  strokeWidth={isPriority ? 2.5 : 1.75}
                />
                {/* Status lamp indicator */}
                <g transform="translate(-41,-15)" fill="none" stroke={badgeCol} strokeWidth="1.5">
                  <rect width="15" height="20" rx="4" /><rect x="3" y="4" width="9" height="6" rx="1"/>
                  <path d="M3 15h2m5 0h2M4 20l-3 4m10-4 3 4M3 23h9"/>
                </g>
                {isPriority && (
                  <>
                    <rect
                      x="-31"
                      y="-34"
                      width="62"
                      height="14"
                      rx="4"
                      fill="#fbbf24"
                    />
                    <text
                      x="0"
                      y="-24"
                      textAnchor="middle"
                      fill="#070b11"
                      fontSize="8.3"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      EXPRESS
                    </text>
                  </>
                )}
                <text
                  x="2"
                  y="-5"
                  textAnchor="middle"
                  fill="#f8fafc"
                  fontSize="14.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tid} {tr.crossing_order ? `#${tr.crossing_order}` : ''}
                </text>
                <text
                  x="0"
                  y="9"
                  textAnchor="middle"
                  fill="#94a3b8"
                  fontSize="9.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tr.route[0]}→{tr.route[1]}
                </text>
                <text
                  x="0"
                  y="19.5"
                  textAnchor="middle"
                  fill={badgeCol}
                  fontSize="8.3"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {tr.status.toUpperCase()}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Legend */}
      <div className="legend">
        <span className="legend-item">
          <span className="swatch" style={{ background: '#3b4a5e' }} /> Free section
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: '#f59e0b' }} /> Tentative booking
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: '#ef4444' }} /> Blocked request
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: '#10b981' }} /> Occupied / crossing
        </span>
        <span className="legend-item">
          <span className="swatch" style={{ background: '#a78bfa' }} /> Paused until other crosses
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
