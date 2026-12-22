import {TokenBudget} from './TokenBudget';
import React, { useMemo, useState } from 'react';
import { api } from '../api';
import { JunctionDiagram } from './JunctionDiagram';
import { Divider } from './TimelinePanel';
import type { AgentRunResult, CapturedSpan } from '../types';

interface Props {
  run: AgentRunResult | null;
  archiveId?:string;
  initialSpanId?: string;
}

function spanFlag(span: CapturedSpan): { label: string; anomaly: boolean } | null {
  if (span.attributes['signal_zero.http_status_code'] !== undefined) {
    return { label: `HTTP ${span.attributes['signal_zero.http_status_code']}`, anomaly: true };
  }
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

type TreeLine = {path:string; label:string; depth:number; value:unknown; branch:boolean; close?:boolean};
function treeLines(root:unknown, folded:Set<string>, searching:boolean) {
  const rows:TreeLine[]=[];
  function visit(value:unknown,path:string,label:string,depth:number) {
    const branch=value!==null && typeof value==='object';
    rows.push({path,label,depth,value,branch});
    if(!branch || (folded.has(path) && !searching)) return;
    for(const [key,child] of Object.entries(value as object)) {
      const segment=Array.isArray(value)?'['+key+']':/^[a-zA-Z_$][\w$]*$/.test(key)?'.'+key:'['+JSON.stringify(key)+']';
      visit(child,path+segment,Array.isArray(value)?key:JSON.stringify(key),depth+1);
    }
    rows.push({path,label:'',depth,value,branch:false,close:true});
  }
  visit(root,'$','',0);
  return rows;
}

export function JsonViewer({value,base,added}:{value:Record<string,unknown>;base?:Record<string,unknown>;added?:string}) {
  const [folded,setFolded]=useState<Set<string>>(new Set());
  const [expanded,setExpanded]=useState<Set<string>>(new Set());
  const [query,setQuery]=useState('');
  const [path,setPath]=useState('$');
  const [match,setMatch]=useState(0);
  const [notice,setNotice]=useState('');
  const scroller=React.useRef<HTMLDivElement>(null);
  const rows=useMemo(()=>treeLines(value,folded,!!query),[value,folded,query]);
  const baselineRows=useMemo(()=>new Map((base?treeLines(base,folded,!!query):[]).map(r=>[r.path+(r.close?":close":""),r])),[base,folded,query]);
  const matches=rows.flatMap((r,i)=>!r.close && query && (r.label+' '+(r.branch?'':JSON.stringify(r.value))).toLowerCase().includes(query.toLowerCase())?[i]:[]);
  const index=matches.length?matches[match%matches.length]:-1;
  const isAdded=(p:string)=>!!added && (p==='$.'+added || p.startsWith('$.'+added+'.') || p.startsWith('$.'+added+'['));
  React.useLayoutEffect(()=>{
    const box=scroller.current;
    const target=index>=0?box?.querySelector<HTMLElement>('[data-line="'+index+'"]'):added?box?.querySelector<HTMLElement>('.added-row'):null;
    if(box && target) box.scrollTop=target.offsetTop-54;
  },[index,added,value]);
  function toggle(current:Set<string>,key:string,set:(v:Set<string>)=>void) {const next=new Set(current);if(next.has(key))next.delete(key);else next.add(key);set(next);}
  async function copy(text:string,what:string){try{await navigator.clipboard.writeText(text);setNotice(what+' copied');}catch{setNotice('Clipboard unavailable');}}
  function cell(r:TreeLine,line:number) {
    const raw=r.close?(Array.isArray(r.value)?']':'}'):r.branch?(Array.isArray(r.value)?'[':'{'):JSON.stringify(r.value);
    const long=raw.length>90 && !expanded.has(r.path);
    return <div className="tree-cell" onFocus={()=>setPath(r.path)} onMouseEnter={()=>setPath(r.path)}>
      <span className="line-no">{line}</span><span className="tree-content" style={{paddingLeft:r.depth*12}}>
        {r.branch && <button aria-label={'Toggle '+r.path} onClick={()=>toggle(folded,r.path,setFolded)}>{folded.has(r.path)&&!query?'▸':'▾'}</button>}
        {r.label && <span className="json-key">{r.label}: </span>}<span className={'json-'+typeof r.value}>{long?raw.slice(0,88)+'…':raw}</span>
        {r.branch && folded.has(r.path) && !query && ' … '+(Array.isArray(r.value)?']':'}')}
        {!r.branch && typeof r.value==='string' && raw.length>90 && <button onClick={()=>toggle(expanded,r.path,setExpanded)}>{long?'Expand':'Collapse'}</button>}
      </span><span className="copy-tools"><button onClick={()=>copy(r.path,'Path')}>Path</button><button onClick={()=>copy(JSON.stringify(r.value,null,2),'Value')}>Value</button></span></div>;
  }
  let baseNo=0;
  return <div className="tree-view"><div className="tree-toolbar"><input aria-label="Search JSON" type="search" placeholder="Search keys or values" value={query} onChange={e=>{setQuery(e.target.value);setMatch(0)}}/>
    {query && <button disabled={!matches.length} onClick={()=>setMatch(match+1)}>{matches.length?match%matches.length+1:0}/{matches.length} matches ↓</button>}
    <small role="status">{notice}</small></div><div className="breadcrumb">{path}</div>
    <div className="tree-scroll" ref={scroller}><div className={base?'tree-sheet paired':'tree-sheet'}>
    {base && <div className="tree-heading"><strong>Baseline / v1</strong><strong>Cycle-aware / v2 <small className="green">+1 field</small></strong></div>}
    {rows.map((r,i)=>{const addedRow=isAdded(r.path);if(!addedRow)baseNo++;
      return <div key={r.path+(r.close?':close':'')} data-line={i} className={['tree-line',addedRow?'added-row':'',index===i?'match':''].join(' ')}>
        {base && (addedRow?<div/>:cell(baselineRows.get(r.path+(r.close?":close":""))??r,baseNo))}{cell(r,i+1)}</div>;
    })}</div></div></div>;
}

export const TraceWaterfall: React.FC<Props> = ({ run, initialSpanId, archiveId }) => {
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(initialSpanId ?? null);

  const [width,setWidth]=useState(65);
  const [drawer,setDrawer]=useState(true);
  const [linked,setLinked]=useState<string|null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const spans = run?.trace?.spans ?? [];
  const totalDur = useMemo(() => {
    if (!spans.length) return 1;
    const maxEnd = Math.max(...spans.map((s) => s.rel_start_ms + Math.max(s.duration_ms, 1)));
    return Math.max(maxEnd, 1);
  }, [spans]);

  const selected = spans.find((s) => s.span_id === selectedSpanId) ?? spans[0] ?? null;

  const request = selected?.op === "gen_ai.chat" ? run?.model_requests?.find(r=>r.span_id ? r.span_id===selected.span_id : r.decision_index===selected.attributes["signal_zero.turn"]) : undefined;
  const [preview,setPreview]=useState<Awaited<ReturnType<typeof api.rulePreview>>>();
  const [tracingReplay,setTracingReplay]=useState(false);
  const terminal=run?.model_requests?.[run.model_requests.length-1];
  const [previewError,setPreviewError]=useState("");
  const [frame,setFrame]=useState(0);
  const [playing,setPlaying]=useState(false);
  const events=run?.final_state.events??[];
  React.useEffect(()=>{
    if(!playing)return;
    if(frame>=events.length-1){setPlaying(false);return}
    const timer=window.setTimeout(()=>setFrame(f=>f+1),550);
    return ()=>window.clearTimeout(timer);
  },[playing,frame,events.length]);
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
            style={{ color: run.all_completed ? 'var(--green)' : 'var(--red)' }}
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
            style={{ color: run.retries_unchanged_state > 0 ? 'var(--red)' : 'var(--text)' }}
          >
            {run.retries_unchanged_state}
          </div>
          <div className="kpi-sub">
            {run.tool_history.length} executed tools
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

      {run.error && <div className="trace-fault">Model fault: {run.error}</div>}

      <div className={drawer && selected?'split trace-split':''} style={{'--split':width+'%'} as React.CSSProperties}>
      {/* Trace header & waterfall */}
      <div className="panel">
        <div className="panel-header">
          <h3 className="panel-title">
            Local trace mirror
            <span className="pill">
              {run.variant}
            </span>
            <span className="pill">{run.model}</span>
          </h3>
          <div className="status-pills">
            <span className="pill">trace: {run.trace.trace_id}</span>
            <span className={`pill ${run.cloud_verified ? 'green' : ''}`}>
              <span className="dot" />
              {run.cloud_verified ? 'Cloud lookup confirmed' : 'Cloud unconfirmed'}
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
            <div className="span-row timetable-head"><span>Operation / span</span><div className="tick-labels">{cursor!==null && <output style={{left:Math.min(cursor*100,80)+"%"}}>{Math.round(cursor*totalDur)} ms</output>}{[0,.25,.5,.75,1].map(n => <span key={n}>{Math.round(n * totalDur)} ms</span>)}</div><span>In / out</span><span>Duration</span></div>
            {spans.map((sp) => {
              const isRoot = !sp.parent_span_id;
              const flag = spanFlag(sp);
              const kind = barKind(sp, flag?.anomaly ?? false);
              const leftPct = (sp.rel_start_ms / totalDur) * 100;
              const widthPct = (sp.duration_ms / totalDur) * 100;
              const isSelected = selected?.span_id === sp.span_id;
              const inTok = sp.attributes['gen_ai.usage.input_tokens'];
              const outTok = sp.attributes['gen_ai.usage.output_tokens'];

              return (
                <div
                  key={sp.span_id}
                  className={`span-row ${isSelected ? 'selected' : ''} ${
                    flag?.anomaly ? 'anomaly' : ''
                  }`}
                  role="button" tabIndex={0} aria-pressed={isSelected} style={{opacity:linked && linked!==sp.span_id? .45:1}}
                  onMouseEnter={()=>setLinked(sp.span_id)} onMouseLeave={()=>setLinked(null)}
                  onFocus={()=>setLinked(sp.span_id)} onBlur={()=>setLinked(null)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedSpanId(sp.span_id); setDrawer(true); } }}
                  onClick={() => {setSelectedSpanId(sp.span_id);setDrawer(true)}}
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
                        left: `${leftPct}%`,
                        width: `${Math.min(widthPct, 100 - leftPct)}%`,
                      }}
                    >{kind==='anomaly' && <svg width="100%" height="10" aria-hidden="true"><defs><pattern id={'h'+sp.span_id} width="6" height="6" patternUnits="userSpaceOnUse"><path d="M-1 1l2-2m-1 7 6-6m-1 7 2-2" stroke="var(--red)"/></pattern></defs><rect width="100%" height="10" fill={`url(#h${sp.span_id})`}/></svg>}</div>
                  </div>
                  <div className="span-tok">
                    {inTok !== undefined && outTok !== undefined
                      ? <>{Number(inTok)} / {Number(outTok)} <small>tok</small></>
                      : '—'}
                  </div>
                  <div className="span-dur">{sp.duration_ms.toFixed(1)} <small>ms</small></div>
                </div>
              );
            })}
          </div></div>
          {archiveId && !run.all_completed && (run.model_requests?.some(r=>r.finish_reason==="length" && r.valid_tool_calls===0) || run.error==="HTTP 400: malformed tool name") && <details><summary>Alternative decision · rule replay</summary>
            <button disabled={!!preview} onClick={()=>api.rulePreview(archiveId,run.run_id).then(setPreview).catch(e=>setPreviewError(e.message))}>Try one rule intervention</button>
            <button disabled={tracingReplay || !!preview?.trace} onClick={async ()=>{
              setTracingReplay(true);setPreviewError("");
              try {setPreview(await api.traceRecovery(archiveId,run.run_id))}
              catch(e){setPreviewError(e instanceof Error?e.message:"Recovery trace failed")}
              finally{setTracingReplay(false)}
            }}>{tracingReplay?"Tracing recovery...":"Trace a separate recovery replay"}</button>
            {preview && <section aria-label="Incident summary"><h4>Incident summary</h4>
              <dl className="incident-grid">
                {Object.entries({
                  "Model decision":"Failed",
                  "Output tokens":terminal?.output_tokens?.toLocaleString()??"Unknown",
                  "Reasoning tokens":terminal?.reasoning_tokens?.toLocaleString()??"Unknown",
                  "Valid actions":terminal?.valid_tool_calls??"Unknown",
                  "Recovery":preview.assisted_success?"Successful":"Incomplete",
                  "Express priority":preview.after.priority_crossing_position===1?"Preserved":"Missed",
                  "Additional model calls":preview.additional_model_calls
                }).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
              </dl>
              <p>Yield {preview.target} / {preview.after.crossing_sequence.join(" \u2192 ")} / Express rank {preview.after.priority_crossing_position??"Unknown"} / {preview.span.duration_ms.toFixed(2)} ms</p>
              <small>Replay {preview.replay_id}</small>
              {preview.trace && <p>Recovery trace <code>{preview.trace.trace_id}</code> / {preview.trace.span_count} local spans
                {preview.trace.sentry_trace_url && <a className="btn" target="_blank" rel="noreferrer" href={preview.trace.sentry_trace_url}>Open recovery in Sentry</a>}</p>}
              {preview.trace && <dl className="recovery-spans" aria-label="Local recovery spans">{preview.trace.spans.map(sp=>
                <div key={sp.span_id}><dt><code>{sp.op}</code></dt><dd>{sp.duration_ms.toFixed(2)} ms</dd></div>)}</dl>}
            </section>}
            {previewError && <p>{previewError}</p>}</details>}
          {run.recovery?.assisted_success && <p>Model failed · Rule recovered · yielded {run.recovery.target}</p>}
          {events[frame] && <details><summary>Recorded run · junction playback</summary>
            <JunctionDiagram snapshot={events[frame].snapshot} priorityTrain={run.priority_train} interactive={false}/>
            <button disabled={events.length<2} onClick={()=>{if(!playing && frame===events.length-1)setFrame(0);setPlaying(!playing)}}>{playing?"Pause":"Play recording"}</button>
            <input type="range" aria-label="Recorded event" min={0} max={events.length-1} value={frame} onChange={e=>{setPlaying(false);setFrame(+e.target.value)}}/><p>{events[frame].message}</p></details>}
          <h4>Recorded events</h4><div className="trace-events">{run.final_state.events.map(event=>{
            const tool=spans.find(sp=>sp.op==='gen_ai.execute_tool' && event.state_version>Number(sp.attributes['signal_zero.state_version_before']) && event.state_version<=Number(sp.attributes['signal_zero.state_version_after']));
            return <button key={event.event_id} className={linked && linked!==tool?.span_id?'dim':''} onFocus={()=>setLinked(tool?.span_id??null)} onBlur={()=>setLinked(null)} onMouseEnter={()=>setLinked(tool?.span_id??null)} onMouseLeave={()=>setLinked(null)} onClick={()=>{if(tool){setSelectedSpanId(tool.span_id);setDrawer(true)}}}><code>v{event.state_version}</code>{event.message}</button>;
          })}</div>
        </div>
      </div>

      {/* Selected Span Attribute Inspector */}
      {drawer && selected && (<><Divider value={width} change={setWidth}/>
        <div className="panel inspector" key={selected.span_id}>
          <div className="panel-header">
            <h3 className="panel-title">
              Span Attributes: <code>{selected.name}</code>
            </h3>
            <button onClick={()=>setDrawer(false)}>Close</button>
          </div>
          <div className="panel-body">
            {selected.op==="gen_ai.chat" && <section><h4>Local request record</h4><TokenBudget output={request?.output_tokens} reasoning={request?.reasoning_tokens} cap={request?.requested_output_cap} valid={request?.valid_tool_calls} finish={request?.finish_reason}/><p>Decision {request?.decision_index??"Unknown"}</p></section>}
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
            <JsonViewer value={selected.attributes}/>
          </div>
        </div></>
      )}</div>
    </div>
  );
};
