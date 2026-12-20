import React, { useMemo, useState } from 'react';
import type {
  AgentRunResult,
  CoreSnapshot,
  EnumCheckResult,
  ExperimentResult,
  SummaryRow,
  TrainId,
} from '../types';
import { JunctionDiagram } from './JunctionDiagram';

interface Props {
  experiment: ExperimentResult | null;
  enumCheck: EnumCheckResult | null;
  priorityTrain: TrainId;
  runningExperiment: boolean;
  onRunExperiment: () => void;
  onInspectTrace: (run: AgentRunResult) => void;
}

function countTruncations(runs: AgentRunResult[]): number {
  return runs.filter((r) =>
    r.trace.spans.some(
      (s) =>
        s.op === 'gen_ai.chat' &&
        String(s.attributes['gen_ai.response.finish_reasons'] ?? '').includes('length')
    )
  ).length;
}

function countErrors(runs: AgentRunResult[]): number {
  return runs.filter((r) => !!r.error).length;
}

function finalSnapshotOf(run: AgentRunResult): CoreSnapshot {
  const last = run.final_state.events[run.final_state.events.length - 1];
  return (last?.snapshot ?? (run.final_state as unknown)) as CoreSnapshot;
}

interface MiniBarChartProps {
  title: string;
  subtitle: string;
  rows: { label: string; value: number; display: string; color: string }[];
  maxVal?: number;
}

const MiniBarChart: React.FC<MiniBarChartProps> = ({ title, subtitle, rows, maxVal }) => {
  const max = maxVal ?? Math.max(...rows.map((r) => r.value), 0.0001);
  return (
    <div className="chart-card">
      <div className="chart-title">{title}</div>
      <div className="chart-sub">{subtitle}</div>
      <div className="chart-rows">
        {rows.map((r) => {
          const pct = Math.max(0, Math.min(100, (r.value / max) * 100));
          return (
            <div key={r.label} className="chart-row">
              <div className="chart-row-head">
                <span>{r.label}</span>
                <span className="chart-row-val">{r.display}</span>
              </div>
              <svg className="ledger-bar" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                <rect width="100" height="4" fill="#202d40"/><rect width={pct} height="4" fill={r.color}/>
              </svg>
            </div>
          );
        })}
      </div>
    </div>
  );
};

function OutputStrip({ experiment }: { experiment: ExperimentResult }) {
  const runs = [...experiment.baseline_runs, ...experiment.cycle_aware_runs];
  const samples = runs.map(run => {
    const calls = run.trace.spans.filter(s => s.op === 'gen_ai.chat');
    const values = calls.map(s => s.attributes['gen_ai.usage.output_tokens']).filter((n): n is number => typeof n === 'number');
    return { peak: values.length ? Math.max(...values) : null, length: countTruncations([run]) > 0 };
  });
  const scale = Math.max(2048, ...samples.map(s => s.peak ?? 0));
  const y = (value: number) => 104 - 64 * value / scale;
  const width = runs.length * 80 + 20;
  return <section className="chart-card token-strip"><h3>Peak output per model call</h3>
    <p>Dashed line at the 2,048-token limit. A cross marks a length truncation. A dash indicates missing usage.</p>
    <div className="timetable-scroll"><svg viewBox={`0 0 ${width} 132`} role="img" aria-label="Peak reported output tokens by run">
      <line x1="0" x2={width} y1={y(2048)} y2={y(2048)} stroke="#ef4444" strokeDasharray="4 5"/>
      {samples.map((sample,i) => {
        const x = 48 + 80 * i;
        const top = y(sample.peak ?? 0);
        return <g key={runs[i].run_id}>
          <path d={`M${x} 104V${top}`} stroke={i < experiment.baseline_runs.length ? '#f59e0b' : '#10b981'} strokeWidth="8"/>
          {sample.length && <path d={`M${x-5} ${top-5}l10 10m-10 0 10-10`} stroke="#ef4444" strokeWidth="3"/>}
          <text x={x} y={top-10}>{sample.peak ?? '—'}</text>
          <text x={x} y="124">{i < experiment.baseline_runs.length ? 'Base' : 'Aware'} {runs[i].run_index}</text>
        </g>;
      })}
    </svg></div></section>;
}

interface RunColumnProps {
  run: AgentRunResult;
  title: string;
  accent: 'red' | 'green';
  onInspectTrace: (run: AgentRunResult) => void;
}

const RunColumn: React.FC<RunColumnProps> = ({ run, title, accent, onInspectTrace }) => {
  const truncated = run.trace.spans.some(
    (s) =>
      s.op === 'gen_ai.chat' &&
      String(s.attributes['gen_ai.response.finish_reasons'] ?? '').includes('length')
  );

  return (
    <div className="panel">
      <div className="panel-header">
        <h4 className="panel-title">
          {title}
          <span className={`pill ${run.all_completed ? 'green' : accent === 'red' ? 'red' : 'amber'}`}>
            {run.all_completed
              ? `CLEARED (${run.crossing_sequence.join(' → ')})`
              : `${run.trains_completed}/3 CROSSED`}
          </span>
        </h4>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="btn"
            style={{ padding: '4px 9px', fontSize: 11 }}
            onClick={() => onInspectTrace(run)}
          >
            Trace Waterfall
          </button>
          {run.trace.sentry_trace_url && (
            <a
              href={run.trace.sentry_trace_url}
              target="_blank"
              rel="noreferrer"
              className="btn"
              style={{ padding: '4px 9px', fontSize: 11, textDecoration: 'none' }}
            >
              Sentry ↗
            </a>
          )}
        </div>
      </div>
      <div className="panel-body">
        <div className="run-stat-strip">
          <span>
            <strong>{run.tokens_total.toLocaleString()}</strong> tok
          </span>
          <span>
            <strong>${run.estimated_cost_usd.toFixed(6)}</strong>
          </span>
          <span>
            <strong>{(run.wall_time_ms / 1000).toFixed(2)}s</strong>
          </span>
          <span>
            delay <strong>{run.priority_delay ?? '—'}</strong>
          </span>
          <span>
            retries <strong>{run.retries_unchanged_state}</strong>
          </span>
        </div>

        <JunctionDiagram
          snapshot={finalSnapshotOf(run)}
          priorityTrain={run.priority_train}
          interactive={false}
        />

        <div className="timeline-list" style={{ marginTop: 12, maxHeight: 210 }}>
          {run.tool_history.length === 0 && (
            <div className="timeline-item blocked">
              <div className="timeline-item-msg">
                No tool calls emitted.
                {truncated && (
                  <span style={{ color: '#fca5a5', marginLeft: 6 }}>
                    [TRUNCATED: finish_reason=length]
                  </span>
                )}
                {run.error && (
                  <span style={{ color: '#fca5a5', marginLeft: 6 }}>[{run.error.slice(0, 70)}]</span>
                )}
              </div>
            </div>
          )}
          {run.tool_history.map((th) => (
            <div
              key={th.decision}
              className={`timeline-item ${
                th.retry_unchanged_state
                  ? 'blocked'
                  : th.tool === 'yield_tentative'
                    ? 'yield'
                    : ''
              }`}
            >
              <div className="timeline-item-head">
                <span>
                  #{th.decision} · {th.applied_action}
                </span>
                <span>
                  v{th.state_version_before}→v{th.state_version_after}
                </span>
              </div>
              <div className="timeline-item-msg">
                <code>{th.result}</code> · {th.trains_completed}/3 crossed
              </div>
            </div>
          ))}
          {truncated && run.tool_history.length > 0 && (
            <div className="timeline-item blocked">
              <div className="timeline-item-msg" style={{ color: '#fca5a5' }}>
                Next model turn hit <strong>finish_reason: "length"</strong> before emitting a yield.
              </div>
            </div>
          )}
          {run.error && run.tool_history.length > 0 && (
            <div className="timeline-item blocked">
              <div className="timeline-item-msg" style={{ color: '#fca5a5' }}>
                Model error: {run.error.slice(0, 120)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export const ComparisonPanel: React.FC<Props> = ({
  experiment,
  enumCheck,
  priorityTrain,
  runningExperiment,
  onRunExperiment,
  onInspectTrace,
}) => {
  const [baseIdx, setBaseIdx] = useState(0);
  const [awareIdx, setAwareIdx] = useState(0);

  const insights = useMemo(() => {
    if (!experiment) return null;
    const b = experiment.summary.baseline;
    const a = experiment.summary.cycle_aware;
    const bTrunc = countTruncations(experiment.baseline_runs);
    const aTrunc = countTruncations(experiment.cycle_aware_runs);
    const bErr = countErrors(experiment.baseline_runs);
    const aErr = countErrors(experiment.cycle_aware_runs);
    const costDeltaPct =
      b.total_cost_usd > 0
        ? Math.round(((a.total_cost_usd - b.total_cost_usd) / b.total_cost_usd) * 100)
        : 0;
    const wallDeltaPct =
      b.avg_wall_time_ms > 0
        ? Math.round(((a.avg_wall_time_ms - b.avg_wall_time_ms) / b.avg_wall_time_ms) * 100)
        : 0;
    return { b, a, bTrunc, aTrunc, bErr, aErr, costDeltaPct, wallDeltaPct };
  }, [experiment]);

  const rows: SummaryRow[] = experiment
    ? [
        experiment.summary.baseline,
        experiment.summary.cycle_aware,
        experiment.summary.control,
        experiment.summary.rule,
      ]
    : [];

  const selectedBase = experiment?.baseline_runs[baseIdx] ?? experiment?.baseline_runs[0] ?? null;
  const selectedAware =
    experiment?.cycle_aware_runs[awareIdx] ?? experiment?.cycle_aware_runs[0] ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Experiment Controls, Insights & Charts */}
      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            Experiment Comparison (5× Baseline vs 5× Cycle-Aware vs Control vs Rule)
          </h3>
          <button
            className="btn btn-primary"
            disabled={runningExperiment}
            onClick={onRunExperiment}
          >
            {runningExperiment ? 'Running 11 Live Runs…' : `Run 5× Experiment (${priorityTrain})`}
          </button>
        </div>
        <div className="panel-body">
          {!experiment || !insights ? (
            <div className="empty-state">
              No saved experiment results yet. Click <strong>Run 5× Experiment</strong> above (or
              run <code>python backend/run_experiment.py</code>) to collect real model traces.
            </div>
          ) : (
            <>
              {/* Key Findings Strip */}
              <div key={experiment?.created_at_epoch_ms} className="kpi-grid">
                <div className="kpi-card">
                  <div className="kpi-label">Success Lift</div>
                  <div className="kpi-value" style={{ color: '#10b981' }}>
                    {Math.round(insights.b.success_rate * 100)}% →{' '}
                    {Math.round(insights.a.success_rate * 100)}%
                  </div>
                  <div className="kpi-sub">
                    {insights.b.successes}/{insights.b.runs} vs {insights.a.successes}/
                    {insights.a.runs} cleared
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Length Truncations</div>
                  <div
                    className="kpi-value"
                    style={{ color: insights.aTrunc < insights.bTrunc ? '#10b981' : '#f59e0b' }}
                  >
                    {insights.bTrunc} → {insights.aTrunc}
                  </div>
                  <div className="kpi-sub">
                    {insights.bErr} → {insights.aErr} API errors ·{' '}
                    {insights.b.total_retries_unchanged_state +
                      insights.a.total_retries_unchanged_state}{' '}
                    retries
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Cost Delta</div>
                  <div
                    className="kpi-value"
                    style={{ color: insights.costDeltaPct <= 0 ? '#10b981' : '#f59e0b' }}
                  >
                    {insights.costDeltaPct > 0 ? '+' : ''}
                    {insights.costDeltaPct}% <small aria-hidden="true">{insights.costDeltaPct < 0 ? '↘' : insights.costDeltaPct > 0 ? '↗' : '→'}</small>
                  </div>
                  <div className="kpi-sub">
                    ${insights.b.total_cost_usd.toFixed(5)} → $
                    {insights.a.total_cost_usd.toFixed(5)}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Latency Delta</div>
                  <div
                    className="kpi-value"
                    style={{ color: insights.wallDeltaPct <= 0 ? '#10b981' : '#f59e0b' }}
                  >
                    {insights.wallDeltaPct > 0 ? '+' : ''}
                    {insights.wallDeltaPct}% <small aria-hidden="true">{insights.wallDeltaPct < 0 ? '↘' : insights.wallDeltaPct > 0 ? '↗' : '→'}</small>
                  </div>
                  <div className="kpi-sub">
                    {(insights.b.avg_wall_time_ms / 1000).toFixed(2)}s →{' '}
                    {(insights.a.avg_wall_time_ms / 1000).toFixed(2)}s avg
                  </div>
                </div>
              </div>

              {/* Clean SVG Bar Charts */}
              <div className="chart-grid">
                <MiniBarChart
                  title="Success Rate"
                  subtitle="Junctions cleared (all 3 trains crossed)"
                  maxVal={1}
                  rows={[
                    {
                      label: 'Baseline',
                      value: experiment.summary.baseline.success_rate,
                      display: `${experiment.summary.baseline.successes}/${experiment.summary.baseline.runs} (${Math.round(experiment.summary.baseline.success_rate * 100)}%)`,
                      color: '#ef4444',
                    },
                    {
                      label: 'Cycle-Aware',
                      value: experiment.summary.cycle_aware.success_rate,
                      display: `${experiment.summary.cycle_aware.successes}/${experiment.summary.cycle_aware.runs} (${Math.round(experiment.summary.cycle_aware.success_rate * 100)}%)`,
                      color: '#10b981',
                    },
                    {
                      label: 'Control',
                      value: experiment.summary.control.success_rate,
                      display: `${experiment.summary.control.successes}/${experiment.summary.control.runs} (${Math.round(experiment.summary.control.success_rate * 100)}%)`,
                      color: '#38bdf8',
                    },
                    {
                      label: 'Simple Rule',
                      value: experiment.summary.rule.success_rate,
                      display: `${experiment.summary.rule.successes}/${experiment.summary.rule.runs} (${Math.round(experiment.summary.rule.success_rate * 100)}%)`,
                      color: '#fbbf24',
                    },
                  ]}
                />
                <MiniBarChart
                  title="Average Cost per Run"
                  subtitle="Estimated USD from real token usage"
                  rows={[
                    {
                      label: 'Baseline',
                      value: experiment.summary.baseline.avg_cost_usd,
                      display: `$${experiment.summary.baseline.avg_cost_usd.toFixed(6)}`,
                      color: '#ef4444',
                    },
                    {
                      label: 'Cycle-Aware',
                      value: experiment.summary.cycle_aware.avg_cost_usd,
                      display: `$${experiment.summary.cycle_aware.avg_cost_usd.toFixed(6)}`,
                      color: '#10b981',
                    },
                    {
                      label: 'Control',
                      value: experiment.summary.control.avg_cost_usd,
                      display: `$${experiment.summary.control.avg_cost_usd.toFixed(6)}`,
                      color: '#38bdf8',
                    },
                    {
                      label: 'Simple Rule',
                      value: experiment.summary.rule.avg_cost_usd,
                      display: '$0.000000',
                      color: '#fbbf24',
                    },
                  ]}
                />
                <MiniBarChart
                  title="Average Wall Time"
                  subtitle="End-to-end decision latency"
                  rows={[
                    {
                      label: 'Baseline',
                      value: experiment.summary.baseline.avg_wall_time_ms,
                      display: `${(experiment.summary.baseline.avg_wall_time_ms / 1000).toFixed(2)}s`,
                      color: '#ef4444',
                    },
                    {
                      label: 'Cycle-Aware',
                      value: experiment.summary.cycle_aware.avg_wall_time_ms,
                      display: `${(experiment.summary.cycle_aware.avg_wall_time_ms / 1000).toFixed(2)}s`,
                      color: '#10b981',
                    },
                    {
                      label: 'Control',
                      value: experiment.summary.control.avg_wall_time_ms,
                      display: `${(experiment.summary.control.avg_wall_time_ms / 1000).toFixed(2)}s`,
                      color: '#38bdf8',
                    },
                    {
                      label: 'Simple Rule',
                      value: experiment.summary.rule.avg_wall_time_ms,
                      display: `${experiment.summary.rule.avg_wall_time_ms.toFixed(1)}ms`,
                      color: '#fbbf24',
                    },
                  ]}
                />
              </div>

              <div className="callout" style={{ marginBottom: 14 }}>
                Model: <code>{experiment.model}</code> ({experiment.provider}) · Priority:{' '}
                <strong>{experiment.priority_train}</strong> · Limit:{' '}
                <strong>{experiment.max_decisions} decisions/run</strong> · Scoring: completion
                first, then priority delay, then estimated model cost.
              </div>

              <div style={{ overflowX: 'auto' }}>
                <table className="metrics-table">
                  <thead>
                    <tr>
                      <th>Variant</th>
                      <th className="num">Successes</th>
                      <th className="num">Avg Priority Delay</th>
                      <th className="num">Retries Unchanged</th>
                      <th className="num">Avg Decisions</th>
                      <th className="num">Total Tokens</th>
                      <th className="num">Est. Cost (USD)</th>
                      <th className="num">Avg Wall Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.label}>
                        <td>
                          <strong>{row.label}</strong>
                        </td>
                        <td className="num">
                          {row.successes}/{row.runs} ({Math.round(row.success_rate * 100)}%)
                        </td>
                        <td className="num">
                          {row.avg_priority_delay !== null ? row.avg_priority_delay : '—'}
                        </td>
                        <td
                          className="num"
                          style={{
                            color: row.total_retries_unchanged_state > 0 ? '#fca5a5' : '#6ee7b7',
                          }}
                        >
                          {row.total_retries_unchanged_state}
                        </td>
                        <td className="num">{row.avg_decisions}</td>
                        <td className="num">{row.total_tokens.toLocaleString()}</td>
                        <td className="num">${row.total_cost_usd.toFixed(6)}</td>
                        <td className="num">{(row.avg_wall_time_ms / 1000).toFixed(2)}s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <OutputStrip experiment={experiment} />
              {/* Side-by-Side Comparison Replay */}
              <div style={{ marginTop: 20 }}>
                <div className="control-bar" style={{ justifyContent: 'space-between' }}>
                  <div className="control-group">
                    <span className="control-label">Baseline Run</span>
                    <select
                      className="ctrl-select"
                      value={baseIdx}
                      onChange={(e) => setBaseIdx(Number(e.target.value))}
                    >
                      {experiment.baseline_runs.map((r, i) => (
                        <option key={r.run_id} value={i}>
                          #{i + 1}: {r.all_completed ? 'CLEARED' : 'FAIL'} · {r.tokens_total} tok
                          {r.error ? ' · ERROR' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="control-group">
                    <span className="control-label">Cycle-Aware Run</span>
                    <select
                      className="ctrl-select"
                      value={awareIdx}
                      onChange={(e) => setAwareIdx(Number(e.target.value))}
                    >
                      {experiment.cycle_aware_runs.map((r, i) => (
                        <option key={r.run_id} value={i}>
                          #{i + 1}: {r.all_completed ? 'CLEARED' : 'FAIL'} · {r.tokens_total} tok ·
                          delay {r.priority_delay ?? '—'}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="replay-divider">same state, one changed tool</div><div className="diff-grid replay-pair">
                  {selectedBase && (
                    <RunColumn
                      run={selectedBase}
                      title={`Baseline #${selectedBase.run_index}`}
                      accent="red"
                      onInspectTrace={onInspectTrace}
                    />
                  )}
                  {selectedAware && (
                    <RunColumn
                      run={selectedAware}
                      title={`Cycle-Aware #${selectedAware.run_index}`}
                      accent="green"
                      onInspectTrace={onInspectTrace}
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Local 90-Schedule Simulator Check */}
      {enumCheck && (
        <div className="panel">
          <div className="panel-header">
            <h3 className="panel-title">Local 90-Schedule Simulator Check</h3>
            <span className="pill violet">Deterministic Verification</span>
          </div>
          <div className="panel-body">
            <div key={experiment?.created_at_epoch_ms} className="kpi-grid" style={{ marginBottom: 10 }}>
              <div className="kpi-card">
                <div className="kpi-label">Distinct Sequences</div>
                <div className="kpi-value">{enumCheck.total_sequences}</div>
                <div className="kpi-sub">2 turns each for T1, T2, T3</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Produced a Cycle</div>
                <div className="kpi-value" style={{ color: '#ef4444' }}>
                  {enumCheck.cyclic_cases}
                </div>
                <div className="kpi-sub">Deadlocked after 6 turns + scan</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cleared Naturally</div>
                <div className="kpi-value" style={{ color: '#10b981' }}>
                  {enumCheck.cleared_without_yield}
                </div>
                <div className="kpi-sub">Zero yields required</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cleared by Yield+Pause</div>
                <div className="kpi-value" style={{ color: '#38bdf8' }}>
                  {enumCheck.cyclic_cleared_by_yielding_any_train}/{enumCheck.cyclic_cases}
                </div>
                <div className="kpi-sub">Any single train yielding clears cycle</div>
              </div>
            </div>
            <div className="sim-disclaimer">{enumCheck.disclaimer}</div>
          </div>
        </div>
      )}
    </div>
  );
};
