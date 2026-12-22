import React, { useMemo, useState } from 'react';
import type {
  AgentRunResult,
  CoreSnapshot,
  EnumCheckResult,
  ExperimentResult,
  SummaryRow,
  TrainId,
} from '../types';
import { Divider } from './TimelinePanel';
import { JunctionDiagram } from './JunctionDiagram';

interface Props {
  experiment: ExperimentResult | null;
  enumCheck: EnumCheckResult | null;
  priorityTrain: TrainId;
  runningExperiment: boolean;
  onRunExperiment: () => void;
  onInspectTrace: (run: AgentRunResult, spanId?: string) => void;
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

const columns = [
  ['success_rate','Success'], ['avg_priority_delay','Priority delay'], ['total_retries_unchanged_state','Retries'],
  ['avg_decisions','Decisions'], ['total_tokens','Tokens'], ['total_cost_usd','Cost'], ['avg_wall_time_ms','Wall time'],
] as const;
type Metric = typeof columns[number][0];
function formatted(key: Metric, n: number | null) {
  if (n === null) return '—';
  if (key === 'success_rate') return Math.round(n*100)+'%';
  if (key === 'total_cost_usd') return <><small>$</small>{n.toFixed(6)}</>;
  if (key === 'avg_wall_time_ms') return <>{n.toFixed(1)} <small>ms</small></>;
  return n.toLocaleString();
}

function RunEvidence({runs,inspect}:{runs:AgentRunResult[];inspect:(run:AgentRunResult,spanId?:string)=>void}) {
  const [id,setId]=useState('');
  const [spanId,setSpanId]=useState<string|null>(null);
  const run=runs.find(r=>r.run_id===id)??runs[0];
  if(!run)return null;
  const spans=run.trace.spans;
  const duration=Math.max(1,...spans.map(sp=>sp.rel_start_ms+sp.duration_ms));
  const events=run.final_state.events;
  return <div className="run-evidence"><label>Recorded run <select value={run.run_id} onChange={e=>{setId(e.target.value);setSpanId(null)}}>
    {runs.map(r=><option key={r.run_id} value={r.run_id}>#{r.run_index} · {r.trains_completed}/3 crossed</option>)}</select></label>
    <h4>Span timing</h4>{spans.map(sp=><button key={sp.span_id} className={spanId && spanId!==sp.span_id?'dim':''}
      onFocus={()=>setSpanId(sp.span_id)} onBlur={()=>setSpanId(null)} onMouseEnter={()=>setSpanId(sp.span_id)} onMouseLeave={()=>setSpanId(null)} onClick={()=>inspect(run,sp.span_id)}>
      <span>{sp.name}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none"><rect x={sp.rel_start_ms/duration*100} y="2" width={Math.max(.5,sp.duration_ms/duration*100)} height="6" fill="var(--secondary)"/></svg></button>)}
    <h4>Event timeline</h4>{events.map(event=>{
      const tool=spans.find(sp=>sp.op==='gen_ai.execute_tool' && event.state_version>Number(sp.attributes['signal_zero.state_version_before']) && event.state_version<=Number(sp.attributes['signal_zero.state_version_after']));
      return <div tabIndex={0} className={'evidence-event '+(spanId && spanId!==tool?.span_id?'dim':'')} key={event.event_id}
        onFocus={()=>setSpanId(tool?.span_id??null)} onBlur={()=>setSpanId(null)} onMouseEnter={()=>setSpanId(tool?.span_id??null)} onMouseLeave={()=>setSpanId(null)}>
        <code>v{event.state_version}</code> {event.message}</div>;
    })}<button className="run-link" onClick={()=>inspect(run)}>Inspect full trace ↗</button></div>;
}

function Ledger({ experiment, inspect, hover, setHover }: {
  experiment: ExperimentResult; inspect: (r: AgentRunResult,spanId?:string) => void;
  hover: string | null; setHover: (label: string | null) => void;
}) {
  const rows = Object.values(experiment.summary);
  const [sort,setSort] = useState<Metric | 'label' | null>(null);
  const [desc,setDesc] = useState(false);
  const [hidden,setHidden] = useState<Metric[]>([]);
  const [open,setOpen] = useState<string | null>(null);
  const selected = rows.find(r => r.label === open);
  const [width,setWidth] = useState(70);
  const ordered = [...rows].sort((a,b) => {
    if (!sort) return 0;
    const x=a[sort], y=b[sort];
    if(x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return (typeof x === 'string' ? x.localeCompare(String(y)) : x - Number(y))*(desc ? -1 : 1);
  });
  function order(key: Metric | 'label') {setDesc(sort===key ? !desc : false);setSort(key);}
  const runs = rows.reduce((n,r)=>n+r.runs,0);
  const allRuns = [...experiment.baseline_runs,...experiment.cycle_aware_runs,experiment.control_run,experiment.rule_run];
  function footer(key: Metric) {
    if(key==='avg_priority_delay') {
      const delays=allRuns.map(r=>r.priority_delay).filter((v):v is number=>v!==null);
      return delays.length ? delays.reduce((a,b)=>a+b,0)/delays.length : null;
    }
    const sum=rows.reduce((n,r)=>n+(r[key]??0)*(key.startsWith('avg_') || key==='success_rate' ? r.runs : 1),0);
    return key.startsWith('total_') ? sum : runs ? sum/runs : null;
  }
  const visible=columns.filter(([k])=>!hidden.includes(k));
  const links=(r: SummaryRow)=>({onMouseEnter:()=>setHover(r.label),onMouseLeave:()=>setHover(null),onFocus:()=>setHover(r.label),onBlur:()=>setHover(null),className:hover && hover!==r.label?'dim':''});
  const variantRuns=selected===rows[0]?experiment.baseline_runs:selected===rows[1]?experiment.cycle_aware_runs:selected===rows[2]?[experiment.control_run]:[];
  return <>
    <div className="chart-grid">{(['success_rate','avg_cost_usd','avg_wall_time_ms'] as const).map((metric,i)=>{
      const max=metric==='success_rate'?1:Math.max(...rows.map(r=>r[metric]),.000001);
      return <section className="chart-card" key={metric}><h3>{['Success rate','Cost per run','Wall time per run'][i]}</h3>
        {ordered.map(r=>{
          const index=rows.indexOf(r), w=r[metric]/max*132;
          return <button {...links(r)} key={r.label} onClick={()=>setOpen(r.label)}><svg viewBox="0 0 300 26" role="img" aria-label={r.label+' '+r[metric]}>
            <text x="0" y="17">{['Baseline','Cycle-aware','Control','Simple rule'][index]}</text>
            <path d="M82 3v20" stroke="var(--line)"/>
            <rect x="83" y="10" height="6" width={w} fill={index>1?'none':index===1?'var(--text)':'var(--muted)'} stroke="var(--secondary)" strokeDasharray={index===3?'2 2':undefined}/>
            {metric==='success_rate' && index===0 && <rect x={83+w} y="11" height="4" width={132-w} fill="var(--red)"/>}
            <text x={metric==='success_rate' && index===0?220:88+w} y="17">{metric==='success_rate'?Math.round(r[metric]*100)+'%':metric==='avg_cost_usd'?'$'+r[metric].toFixed(6):r[metric].toFixed(r[metric]<1?1:0)+' ms'}</text>
          </svg></button>;
        })}</section>;
    })}</div>
    <div className="panel-header"><h3>Variant ledger</h3><details className="columns"><summary>Columns</summary><div>{columns.map(([k,label])=><label key={k}><input type="checkbox" checked={!hidden.includes(k)} onChange={()=>setHidden(hidden.includes(k)?hidden.filter(v=>v!==k):[...hidden,k])}/>{label}</label>)}</div></details></div>
    <div className={selected?'split':'ledger-alone'} style={{'--split':width+'%'} as React.CSSProperties}>
    <div className="table-scroll"><table><thead><tr>{([['label','Variant'],...visible] as const).map(([k,name])=><th key={k} aria-sort={sort===k?(desc?'descending':'ascending'):'none'}><button onClick={()=>order(k)}>{name} {sort===k?(desc?'↓':'↑'):'↕'}</button></th>)}</tr></thead>
      <tbody>{ordered.map(r=><tr key={r.label} {...links(r)} tabIndex={0} onClick={()=>setOpen(r.label)} onKeyDown={e=>{if(e.key==='Enter')setOpen(r.label)}}>
        <td>{r.label.split(' (')[0]}</td>{visible.map(([k])=>{
          const nums=rows.map(row=>row[k]).filter((n):n is number=>n!==null), max=Math.max(...nums), min=Math.min(...nums);
          return <td key={k}><span className={min!==max && (r[k]===min || r[k]===max)?'extreme':''}>{k==='success_rate'?`${r.successes}/${r.runs} · `:''}{formatted(k,r[k])}</span>
          {['total_tokens','total_cost_usd','avg_wall_time_ms'].includes(k) && <svg className="spark" viewBox="0 0 100 4" preserveAspectRatio="none"><rect width={max?(r[k]??0)/max*100:0} height="4" fill="currentColor"/></svg>}</td>;
        })}</tr>)}</tbody><tfoot><tr><td>All {runs} runs</td>{visible.map(([k])=><td key={k}>{formatted(k,footer(k))}</td>)}</tr></tfoot></table></div>
      {selected && <><Divider value={width} change={setWidth}/><aside {...links(selected)} className={`drawer ${hover && hover!==selected.label?"dim":""}`}><header><h3>{selected.label}</h3><button onClick={()=>setOpen(null)}>Close</button></header>
        <p>{selected.successes}/{selected.runs} cleared · {selected.total_tokens.toLocaleString()} tok</p>
        <RunEvidence key={selected.label} runs={variantRuns} inspect={inspect}/>
        {!variantRuns.length && <p>{experiment.rule_run.crossing_sequence.join(' → ')}</p>}
      </aside></>}
    </div>
  </>;
}

function OutputStrip({ experiment,hover,setHover,inspect }: { experiment: ExperimentResult; hover:string|null; setHover:(id:string|null)=>void; inspect:(run:AgentRunResult,spanId?:string)=>void }) {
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
    <p>Dashed reference at 2,048 observed tokens. Archived requests omit a configured cap. Red marks identify length finishes.</p>
    <div className="timetable-scroll"><svg viewBox={`0 0 ${width} 132`} role="img" aria-label="Peak reported output tokens by run">
      <line x1="0" x2={width} y1={y(2048)} y2={y(2048)} stroke="var(--red)" strokeDasharray="4 5"/>
      {samples.map((sample,i) => {
        const x = 48 + 80 * i;
        const top = y(sample.peak ?? 0);
        const label=i<experiment.baseline_runs.length?experiment.summary.baseline.label:experiment.summary.cycle_aware.label;
        const peakSpan=runs[i].trace.spans.filter(sp=>sp.op==='gen_ai.chat' && typeof sp.attributes['gen_ai.usage.output_tokens']==='number').sort((a,b)=>Number(b.attributes['gen_ai.usage.output_tokens'])-Number(a.attributes['gen_ai.usage.output_tokens']))[0];
        return <g key={runs[i].run_id} tabIndex={0} role="button" aria-label={`Inspect run ${runs[i].run_index}, ${sample.peak ?? 'unknown'} output tokens`} className={hover && hover!==label?'dim':''} onClick={()=>inspect(runs[i],peakSpan?.span_id)} onKeyDown={e=>{if(e.key==='Enter')inspect(runs[i],peakSpan?.span_id)}} onFocus={()=>setHover(label)} onBlur={()=>setHover(null)} onMouseEnter={()=>setHover(label)} onMouseLeave={()=>setHover(null)}>
          <path d={`M${x} 104V${top}`} stroke={i < experiment.baseline_runs.length ? 'var(--muted)' : 'var(--text)'} strokeWidth="8"/>
          {sample.length && <path d={`M${x-4} ${top}h8`} stroke="var(--red)" strokeWidth="3"/>}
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
  onInspectTrace: (run: AgentRunResult, spanId?: string) => void;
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
                  <span style={{ color: 'var(--red)', marginLeft: 6 }}>
                    [TRUNCATED: finish_reason=length]
                  </span>
                )}
                {run.error && (
                  <span style={{ color: 'var(--red)', marginLeft: 6 }}>[{run.error.slice(0, 70)}]</span>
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
              <div className="timeline-item-msg" style={{ color: 'var(--red)' }}>
                Next model turn hit <strong>finish_reason: "length"</strong> on the recorded run.
              </div>
            </div>
          )}
          {run.error && run.tool_history.length > 0 && (
            <div className="timeline-item blocked">
              <div className="timeline-item-msg" style={{ color: 'var(--red)' }}>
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

  const [hover,setHover]=useState<string|null>(null);
  const selectedBase = experiment?.baseline_runs[baseIdx] ?? experiment?.baseline_runs[0] ?? null;
  const selectedAware =
    experiment?.cycle_aware_runs[awareIdx] ?? experiment?.cycle_aware_runs[0] ?? null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Experiment Controls, Insights & Charts */}
      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            Experiment comparison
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
          <details><summary>Historical aggregate (Batch 1 raw records unavailable)</summary><section className="reported-aggregate">
            <div><span className="control-label">Reported combined batches</span><small>Batch 1 raw records were unavailable. Aggregate figures below are taken from the supplied brief.</small></div>
            <div><span>Baseline</span><strong>3/10</strong><small>30%</small></div>
            <div><span>Cycle-aware</span><strong>8/10</strong><small>80%</small></div>
            <div><span>Observed difference</span><strong>+50 pp</strong><small>10 starts per mode</small></div>
            <div><span>Failures retained</span><strong>6 length · 1 HTTP 400</strong><small>2 cycle-aware transport faults</small></div>
          </section></details>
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
                  <div className="kpi-value" style={{ color: 'var(--green)' }}>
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
                    style={{ color: insights.aTrunc < insights.bTrunc ? 'var(--green)' : 'var(--amber)' }}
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
                    style={{ color: insights.costDeltaPct <= 0 ? 'var(--green)' : 'var(--amber)' }}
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
                    style={{ color: insights.wallDeltaPct <= 0 ? 'var(--green)' : 'var(--amber)' }}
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

              <div className="quality-grid" aria-label="Priority service quality">
                {([
                  {label:'Baseline',runs:experiment.baseline_runs},
                  {label:'Cycle-aware',runs:experiment.cycle_aware_runs},
                  {label:'Control',runs:[experiment.control_run]},
                ] as {label:string;runs:AgentRunResult[]}[]).map(({label,runs})=>{
                  const cleared=runs.filter(r=>r.all_completed);
                  const first=cleared.filter(r=>r.priority_crossing_position===1).length;
                  const tokens=cleared.reduce((sum,r)=>sum+r.tokens_total,0);
                  const cost=cleared.reduce((sum,r)=>sum+r.estimated_cost_usd,0);
                  const requests=runs.flatMap(r=>r.trace.spans.filter(s=>s.op==='gen_ai.chat'));
                  const latency=requests.length?requests.reduce((sum,s)=>sum+s.duration_ms,0)/requests.length:null;
                  const unnecessary=label==='Control'?runs.flatMap(r=>r.tool_history).filter(t=>t.tool==='yield_tentative').length:null;
                  return <section key={label} className="quality-cell"><h3>{label}</h3>
                    <p><strong>{first}/{runs.length}</strong> priority-first / starts</p>
                    <p><strong>{cleared.length?Math.round(first/cleared.length*100):'—'}%</strong> priority-first / cleared</p>
                    <p><strong>{cleared.length?Math.round(tokens/cleared.length):'—'}</strong> tokens / successful resolution</p>
                    <p><strong>{cleared.length?'$'+(cost/cleared.length).toFixed(6):'—'}</strong> cost / successful resolution</p>
                    <p><strong>{latency===null?'—':latency.toFixed(0)+' ms'}</strong> mean model-request latency</p>
                    {unnecessary!==null && <p><strong>{unnecessary}</strong> control yields</p>}
                    <p><strong>Unknown</strong> output budget utilization <small>cap absent from archived request</small></p>
                  </section>;
                })}</div>
              <Ledger experiment={experiment} inspect={onInspectTrace} hover={hover} setHover={setHover}/>
              <div className="callout" style={{ marginBottom: 14 }}>
                Model: <code>{experiment.model}</code> ({experiment.provider}) · Priority:{' '}
                <strong>{experiment.priority_train}</strong> · Limit:{' '}
                <strong>{experiment.max_decisions} decisions/run</strong> · Scoring: completion
                first, then priority delay, then estimated model cost.
              </div>

              <OutputStrip experiment={experiment} hover={hover} setHover={setHover} inspect={onInspectTrace}/>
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
            <span className="pill">Deterministic Verification</span>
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
                <div className="kpi-value" style={{ color: 'var(--red)' }}>
                  {enumCheck.cyclic_cases}
                </div>
                <div className="kpi-sub">Deadlocked after 6 turns + scan</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cleared Naturally</div>
                <div className="kpi-value" style={{ color: 'var(--green)' }}>
                  {enumCheck.cleared_without_yield}
                </div>
                <div className="kpi-sub">Zero yields required</div>
              </div>
              <div className="kpi-card">
                <div className="kpi-label">Cleared by Yield+Pause</div>
                <div className="kpi-value" style={{ color: 'var(--text)' }}>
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

export function ArchiveComparison({runs,inspect}:{runs:AgentRunResult[];inspect:(run:AgentRunResult,span?:string)=>void}) {
  const clears=runs.filter(r=>r.all_completed).length;
  const priorityFirst=runs.filter(r=>r.all_completed && r.priority_crossing_position===1).length;
  return <section className="panel panel-body"><h3>Recorded dispatcher trials</h3>
    <p>{clears}/{runs.length} cleared / {priorityFirst}/{runs.length} express first / {priorityFirst}/{clears || "unknown"} express first among clearances</p>
    <div className="timetable-scroll"><table className="archive-table"><thead><tr>{["Observation","Express","Output cap","Effort","Outcome","Express rank","Peak output / request","Action source"].map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{runs.map(run=>{
      const peak=run.model_requests?.filter(r=>r.output_tokens!=null).sort((a,b)=>b.output_tokens!-a.output_tokens!)[0];
      const span=run.trace.spans.find(s=>s.op==="gen_ai.chat" && s.attributes["signal_zero.turn"]===peak?.decision_index);
      return <tr key={run.run_id}><td>{run.variant}</td><td>{run.priority_train}</td><td>{run.requested_output_cap?.toLocaleString()??"Unspecified"}</td><td>{run.reasoning_effort??"Unspecified"}</td><td>{run.all_completed?"Cleared":run.error??run.model_requests?.[run.model_requests.length-1]?.finish_reason??"Unresolved"}</td>
        <td>{run.priority_crossing_position??"Unknown"}</td><td><button onClick={()=>inspect(run,span?.span_id)}><svg width="58" height="8" aria-hidden="true"><rect width={58*Math.min(1,(peak?.output_tokens??0)/4096)} height="5" fill="currentColor"/><line x1="29" x2="29" y1="0" y2="8" stroke="var(--muted)" strokeDasharray="2 1"/></svg> {peak?.output_tokens??"Unknown"} tok</button></td><td>{run.tool_history.length?"Model":"No executed tool"}</td></tr>;
    })}</tbody></table></div><p>Dashed reference: observed output of 2,048 tokens in the pilot.</p><details><summary>Historical note</summary>Earlier reports combined Batch 1 and Batch 2 (3/10 versus 8/10). Batch 1 raw records are unavailable.</details></section>;
}
