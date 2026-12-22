import React from 'react';
import { JsonViewer } from './TraceWaterfall';
import type { ObservationDiffResponse, WaitForEdge } from '../types';

interface Props {
  diff: ObservationDiffResponse | null;
  onRefresh: (useLive: boolean) => void;
}

export const ToolDiffView: React.FC<Props> = ({ diff, onRefresh }) => {
  if (!diff) {
    return (
      <div className="panel">
        <div className="panel-body empty-state">Loading inspect_junction() response diff…</div>
      </div>
    );
  }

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
            Tool response <code>inspect_junction()</code>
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
                  <span className="cycle-edge">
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

          {diff.edges_only && <details><summary>Edges-only observation preview</summary><JsonViewer value={diff.edges_only}/></details>}
          <p>Simulator preview. A dispatcher receives this result only after an executed inspection.</p>
          <JsonViewer key={diff.scenario+diff.state_version+diff.priority_train} value={diff.cycle_aware} base={diff.baseline} added={diff.added_field}/>

        </div>
      </div>
    </div>
  );
};
