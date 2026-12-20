import React, { useMemo, useState } from 'react';
import type { AgentRunResult, CapturedSpan } from '../types';

interface Props {
  run: AgentRunResult | null;
}

function spanFlag(span: CapturedSpan): { label: string; anomaly: boolean } | null {
  if (span.attributes['signal_zero.retry_unchanged_state'] === true) {
    return { label: 'RETRY UNCHANGED', anomaly: true };
  }
  if (span.attributes['error.type']) {
    return { label: String(span.attributes['error.type']), anomaly: true };
  }
  const finish = String(span.attributes['gen_ai.response.finish_reasons'] ?? '');
  if (span.op === 'gen_ai.chat' && finish.includes('length')) {
    return { label: 'TRUNCATED: length', anomaly: true };
  }
  if (span.op === 'gen_ai.chat' && finish.includes('tool_calls')) {
    return { label: 'tool_calls', anomaly: false };
  }
  if (span.op === 'gen_ai.execute_tool' && span.attributes['signal_zero.state_changed'] === true) {
    return { label: 'state changed', anomaly: false };
  }
  return null;
}

function barKind(span: CapturedSpan, anomaly: boolean): string {
  if (anomaly) return 'anomaly';
  if (span.op === 'gen_ai.invoke_agent') return 'agent';
  if (span.op === 'gen_ai.chat') return 'chat';
  return 'tool';
}

export const TraceWaterfall: React.FC<Props> = ({ run }) => {
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);

  const [cursor, setCursor] = useState<number | null>(null);
  const spans = run?.trace?.spans ?? [];
  const totalDur = useMemo(() => {
    if (!spans.length) return 1;
    const maxEnd = Math.max(...spans.map((s) => s.rel_start_ms + Math.max(s.duration_ms, 1)));
    return Math.max(maxEnd, 1);
  }, [spans]);

  const selected = spans.find((s) => s.span_id === selectedSpanId) ?? spans[0] ?? null;

  if (!run) {
    return (
      <div className="panel">
        <div className="panel-body empty-state">
          Run the AI Dispatcher (Baseline or Cycle-Aware) or load an experiment run to inspect its
          real Sentry GenAI span waterfall.
        </div>
      </div>
    );
  }

  const quickChips = selected
    ? [
        selected.attributes['gen_ai.request.model']
          ? { k: 'model', v: String(selected.attributes['gen_ai.request.model']) }
          : null,
        selected.attributes['gen_ai.usage.input_tokens'] !== undefined
          ? { k: 'in_tokens', v: String(selected.attributes['gen_ai.usage.input_tokens']) }
          : null,
        selected.attributes['gen_ai.usage.output_tokens'] !== undefined
          ? { k: 'out_tokens', v: String(selected.attributes['gen_ai.usage.output_tokens']) }
          : null,
        selected.attributes['gen_ai.response.finish_reasons']
          ? { k: 'finish', v: String(selected.attributes['gen_ai.response.finish_reasons']) }
          : null,
        selected.attributes['signal_zero.state_version_before'] !== undefined
          ? {
              k: 'state_version',
              v: `v${selected.attributes['signal_zero.state_version_before']} → v${selected.attributes['signal_zero.state_version_after'] ?? '?'}`,
            }
          : null,
        selected.attributes['signal_zero.result']
          ? { k: 'result', v: String(selected.attributes['signal_zero.result']) }
          : null,
        selected.attributes['signal_zero.estimated_cost_usd'] !== undefined
          ? {
              k: 'est_cost',
              v: `$${Number(selected.attributes['signal_zero.estimated_cost_usd']).toFixed(6)}`,
            }
          : null,
      ].filter(Boolean) as { k: string; v: string }[]
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Run summary KPIs */}
      <div className="kpi-grid" key={run.run_id}>
        <div className="kpi-card">
          <div className="kpi-label">Outcome</div>
          <div
            className="kpi-value"
            style={{ color: run.all_completed ? '#10b981' : '#ef4444' }}
          >
            {run.all_completed ? 'CLEARED' : `${run.trains_completed}/3`}
          </div>
          <div className="kpi-sub">
            {run.crossing_sequence.length ? run.crossing_sequence.join(' → ') : 'No crossings'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Priority Delay ({run.priority_train})</div>
          <div className="kpi-value">
            {run.priority_delay !== null ? run.priority_delay : '—'}
          </div>
          <div className="kpi-sub">
            {run.priority_crossing_position
              ? `Crossed #${run.priority_crossing_position}`
              : 'Did not cross'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Retries Unchanged</div>
          <div
            className="kpi-value"
            style={{ color: run.retries_unchanged_state > 0 ? '#ef4444' : '#10b981' }}
          >
            {run.retries_unchanged_state}
          </div>
          <div className="kpi-sub">
            {run.decisions_used}/{run.max_decisions} decisions used
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Tokens / Cost</div>
          <div className="kpi-value">{run.tokens_total.toLocaleString()}</div>
          <div className="kpi-sub">
            ${run.estimated_cost_usd.toFixed(6)} · {(run.wall_time_ms / 1000).toFixed(2)}s
          </div>
        </div>
      </div>

      {run.error && <div className="error-banner">Run error: {run.error}</div>}

      {/* Trace header & waterfall */}
      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            Sentry Agent Trace
            <span className={`pill ${run.variant === 'cycle_aware' ? 'green' : 'amber'}`}>
              {run.variant}
            </span>
            <span className="pill">{run.model}</span>
          </h3>
          <div className="status-pills">
            <span className="pill">trace: {run.trace.trace_id.slice(0, 10)}…</span>
            <span className={`pill ${run.trace.sentry_cloud_enabled ? 'green' : 'amber'}`}>
              <span className="dot" />
              {run.trace.sentry_cloud_enabled ? 'Sentry Cloud Sent' : 'Local SDK Capture'}
            </span>
            {run.trace.sentry_trace_url && (
              <a
                href={run.trace.sentry_trace_url}
                target="_blank"
                rel="noreferrer"
                className="btn btn-primary"
                style={{ padding: '4px 10px', fontSize: 11, textDecoration: 'none' }}
              >
                Open in Sentry ↗
              </a>
            )}
          </div>
        </div>
        <div className="panel-body">
          <div className="callout" style={{ marginBottom: 12 }}>
            <strong>Service prompt:</strong> "{run.prompt}" &nbsp;·&nbsp;{' '}
            <strong>Hierarchy:</strong> <code>gen_ai.chat</code> and{' '}
            <code>gen_ai.execute_tool</code> are closed as <em>siblings</em> under{' '}
            <code>gen_ai.invoke_agent</code> so model latency never mixes with simulator execution.
          </div>

          <div className="timetable-scroll"><div className="span-list" onPointerMove={event => {
            const track = event.currentTarget.querySelector('.span-bar-track')?.getBoundingClientRect();
            if (!track) return;
            const x = (event.clientX - track.left) / track.width;
            setCursor(x >= 0 && x <= 1 ? x : null);
          }} onPointerLeave={() => setCursor(null)}>
            <div className="span-row timetable-head"><span>Operation / span</span><div className="tick-labels">{[0,.25,.5,.75,1].map(n => <span key={n}>{Math.round(n * totalDur)} ms</span>)}</div><span>In / out</span><span>Duration</span></div>
            {spans.map((sp) => {
              const isRoot = !sp.parent_span_id;
              const flag = spanFlag(sp);
              const kind = barKind(sp, flag?.anomaly ?? false);
              const leftPct = (sp.rel_start_ms / totalDur) * 100;
              const widthPct = Math.max((sp.duration_ms / totalDur) * 100, 1.5);
              const isSelected = selected?.span_id === sp.span_id;
              const inTok = sp.attributes['gen_ai.usage.input_tokens'];
              const outTok = sp.attributes['gen_ai.usage.output_tokens'];

              return (
                <div
                  key={sp.span_id}
                  className={`span-row ${isSelected ? 'selected' : ''} ${
                    flag?.anomaly ? 'anomaly' : ''
                  }`}
                  role="button" tabIndex={0} aria-pressed={isSelected}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSpanId(sp.span_id); } }}
                  onClick={() => setSelectedSpanId(sp.span_id)}
                >
                  <div className="span-label" style={{ paddingLeft: isRoot ? 0 : 18 }}>
                    <span className="span-op">
                      {sp.op}
                      {flag && (
                        <span className={`span-flag ${flag.anomaly ? '' : 'ok'}`}>
                          {flag.label}
                        </span>
                      )}
                    </span>
                    <span className="span-name">{sp.name}</span>
                  </div>
                  <div className="span-bar-track">{cursor !== null && <i className="time-cursor" style={{ left: `${cursor * 100}%` }} />}
                    <div
                      className={`span-bar ${kind}`}
                      style={{
                        left: `${Math.min(leftPct, 98)}%`,
                        width: `${Math.min(widthPct, 100 - Math.min(leftPct, 98))}%`,
                      }}
                    />
                  </div>
                  <div className="span-tok">
                    {inTok !== undefined && outTok !== undefined
                      ? `${Number(inTok)} / ${Number(outTok)} tok`
                      : '—'}
                  </div>
                  <div className="span-dur">{sp.duration_ms.toFixed(1)} ms</div>
                </div>
              );
            })}
          </div></div>
        </div>
      </div>

      {/* Selected Span Attribute Inspector */}
      {selected && (
        <div className="panel inspector" key={selected.span_id}>
          <div className="panel-header">
            <h3 className="panel-title">
              Span Attributes: <code>{selected.name}</code>
            </h3>
            <span className="pill">{selected.op}</span>
          </div>
          <div className="panel-body">
            {quickChips.length > 0 && (
              <div className="attr-chips">
                {quickChips.map((chip) => (
                  <span key={chip.k} className="attr-chip">
                    <span className="attr-chip-k">{chip.k}</span>
                    <span className="attr-chip-v">{chip.v}</span>
                  </span>
                ))}
              </div>
            )}
            <pre className="json-box">{JSON.stringify(selected.attributes, null, 2).split(/("(?:\\.|[^"\\])*"(?=\s*:)|"(?:\\.|[^"\\])*")/g).map((part,i,parts) => <span key={i} className={part.startsWith('"') ? parts[i+1]?.trimStart().startsWith(':') ? 'json-key' : 'json-string' : undefined}>{part}</span>)}</pre>
          </div>
        </div>
      )}
    </div>
  );
};
