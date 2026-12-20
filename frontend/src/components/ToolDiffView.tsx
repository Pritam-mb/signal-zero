import React from 'react';
import type { ObservationDiffResponse, WaitForEdge } from '../types';

interface Props {
  diff: ObservationDiffResponse | null;
  onRefresh: (useLive: boolean) => void;
}

export const ToolDiffView: React.FC<Props> = ({ diff, onRefresh }) => {
  const pane = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const container = pane.current;
    const change = container?.querySelector<HTMLElement>('.addition')?.parentElement;
    if (container && change) {
      container.scrollTop = change.offsetTop - container.clientHeight * .18;
      container.scrollLeft = Math.max(0, container.scrollWidth / 2 - container.clientWidth * .35);
    }
  }, [diff]);

  if (!diff) {
    return (
      <div className="panel">
        <div className="panel-body empty-state">Loading inspect_junction() response diff…</div>
      </div>
    );
  }

  const base = JSON.stringify(diff.baseline, null, 2).split('\n');
  const field = diff.added_field;
  const aware = JSON.stringify({ ...Object.fromEntries(Object.entries(diff.cycle_aware).filter(([key]) => key !== field)), [field]: diff.cycle_aware[field] }, null, 2).split('\n');
  const start = base.length - 1;
  const blank = aware.length - base.length;
  const baseline = [...base.slice(0, -1), ...Array(blank).fill(' '), '}'];
  const analysis = (diff.cycle_aware.deadlock_analysis ?? {}) as {
    cycle_detected?: boolean;
    cycle_trains?: string[];
    wait_for_edges?: WaitForEdge[];
    summary?: string;
  };
  const edges = analysis.wait_for_edges ?? [];



  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            Changed Observation Tool: <code>inspect_junction()</code>
          </h3>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={() => onRefresh(false)}>
              Default Deadlock State
            </button>
            <button className="btn" onClick={() => onRefresh(true)}>
              Use Live Junction State
            </button>
          </div>
        </div>
        <div className="panel-body">
          <div className="callout" style={{ marginBottom: 14 }}>
            <strong>Controlled Experiment Variable:</strong> Only the JSON returned by{' '}
            <code>inspect_junction()</code> changes between runs. Available tools, model, system
            prompt, user instruction, temperature, 6-decision limit, and starting state are{' '}
            <strong>identical</strong>.
          </div>

          {edges.length > 0 && (
            <div className="cycle-flow">
              {edges.map((e, i) => (
                <React.Fragment key={`${e.waiting_train}-${e.requested_section}`}>
                  <span className="cycle-node">{e.waiting_train}</span>
                  <span className="cycle-edge" style={{ animationDelay: `${i * 200}ms` }}>
                    ── wants <code>{e.requested_section}</code> ──→
                  </span>
                  {(i === edges.length - 1 || edges[i + 1].waiting_train !== e.blocking_train) && (
                    <span className="cycle-node">{e.blocking_train}</span>
                  )}
                </React.Fragment>
              ))}
              {analysis.cycle_detected && (
                <span className="pill red" style={{ marginLeft: 8 }}>
                  <span className="dot" />
                  CYCLE DETECTED
                </span>
              )}
            </div>
          )}

          <div className="code-compare">
            <div className="code-scroll" ref={pane} tabIndex={0} aria-label="Aligned tool responses">
              <div className="code-sheet"><div className="code-titles"><strong>Baseline <small>v1</small></strong><strong>Cycle-aware <small>v2</small> <span className="pill green">+1 field</span></strong></div>
              {aware.map((line, i) => <div className="code-row" key={i}>
                <code>{baseline[i]}</code><code className={i >= start && i < aware.length - 1 ? 'addition' : ''}>{line}</code>
              </div>)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
