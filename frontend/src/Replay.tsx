import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {JunctionDiagram} from './components/JunctionDiagram';
import type {CoreSnapshot, TrainId} from './types';
import {TokenBudget} from './components/TokenBudget';

type Frame={message:string;snapshot:CoreSnapshot};
type Call={turn:number;span:string;version:number;output:number|null;reasoning:number|null;cap:number|null;valid:number|null;finish:string|null;error:string|null};
type Recovery={success:boolean;reason?:string;target:TrainId;frames:Frame[];rank:number;ms:number;modelCalls:number;additionalModelCost:number};
type Run={id:string;index:number;trace:string;mode:string;effort:string|null;scenario:string;priority:TrainId;status:string;calls:Call[];frames:Frame[];rank:number|null;recovery:Recovery|null;stages:{op:string;name:string;ms:number;span:string;start:number}[]};
type Archive={id:string;label:string;runs:Run[]};
const archives:Archive[]=JSON.parse(document.getElementById('archive-data')!.textContent!);
const cases=archives.flatMap(a=>a.runs.filter(r=>r.recovery));
const steps=['Detect','Investigate','Diagnose','Explain','Recover','Verify'];

function CaseView({run}:{run:Run}) {
  const [step,setStep]=useState(0);
  const [frame,setFrame]=useState(0);
  const [playing,setPlaying]=useState(false);
  const [turn,setTurn]=useState(Math.max(0,run.calls.length-1));
  const call=run.calls[turn];
  const recovery=run.recovery;
  const assisted=step>=4 && recovery?.success;
  const frames=assisted?recovery.frames:run.frames;
  const event=frames[Math.min(frame,frames.length-1)];
  function move(n:number){
    setStep(n);setPlaying(false);
    setFrame(n===5?(recovery?.success?recovery.frames:run.frames).length-1:0);
  }
  useEffect(()=>{
    if(!playing)return;
    if(frame>=frames.length-1){setPlaying(false);return}
    const timer=setTimeout(()=>setFrame(frame+1),500);
    return ()=>clearTimeout(timer);
  },[frame,playing,frames]);
  const text=[
    event.snapshot.deadlocked?'Each train holds a section needed by its neighbor.':'Inspect the recorded junction state.',
    'Select a model span to inspect its recorded request.',
    'Reasoning tokens are included in output tokens. The cap is shown only when it was recorded.',
    run.status==='Output truncation'?'The terminal response ended in length with no executable action. The junction stayed at its recorded state version.':run.status,
    assisted?'The simulator released '+recovery.target+' once. Play the recorded recovery to follow the scheduler.':recovery?.reason??'This run has no truncation recovery.',
    assisted?'Assisted crossing order: '+recovery.frames[recovery.frames.length-1].snapshot.crossing_sequence.join(' → '):'Model crossing order: '+(run.frames[run.frames.length-1].snapshot.crossing_sequence.join(' → ')||'No crossings')
  ];
  return <><nav aria-label="Incident walkthrough">{steps.map((s,i)=><button key={s} aria-pressed={step===i} onClick={()=>move(i)}>{i+1} {s}</button>)}</nav>
    <div className="replay-layout"><section className="panel panel-body"><h2>{assisted?'Deterministic recovery':'Recorded dispatcher'} / {run.priority} express</h2>
      <JunctionDiagram priorityTrain={run.priority} snapshot={event.snapshot} interactive={false}/>
      <div className="transport"><button disabled={frames.length<2} onClick={()=>{if(frame===frames.length-1)setFrame(0);setPlaying(!playing)}}>{playing?'Pause':'Play'}</button>
        <input aria-label="Recorded event" type="range" min="0" max={frames.length-1} value={frame} onChange={e=>{setPlaying(false);setFrame(+e.target.value)}}/><code>{frame+1}/{frames.length}</code></div>
      <p>{event.message}</p></section>
    <section className="panel panel-body"><small>{run.mode} / {run.effort??'effort unspecified'}</small><h2>{steps[step]}</h2><p>{text[step]}</p>
      <dl><dt>Original model outcome</dt><dd>{run.status}</dd><dt>Original express rank</dt><dd>{run.rank??'Did not cross'}</dd></dl>
      {(step===1||step===2||step===3) && <><h3>Local trace mirror</h3><code>{run.trace}</code>
      {run.stages.map(s=><div className="stage" key={s.span}>{s.op==='gen_ai.chat'?<button onClick={()=>{const i=run.calls.findIndex(c=>c.span===s.span);if(i>=0)setTurn(i)}}>{s.name}</button>:<span>{s.name}</span>}<code>{s.ms.toFixed(1)} ms</code></div>)}
      {call && <><h3>Decision {call.turn} / local usage</h3><TokenBudget output={call.output} reasoning={call.reasoning} cap={call.cap} valid={call.valid} finish={call.finish}/></>}</>}
      {step>=4 && assisted && <dl><dt>Recovery outcome</dt><dd>Successful deterministic recovery</dd><dt>Express rank</dt><dd>{recovery.rank}</dd>
        <dt>Measured local recovery</dt><dd>{recovery.ms.toFixed(3)} ms</dd><dt>Additional model calls / cost</dt><dd>{recovery.modelCalls} / $0</dd></dl>}
      <button disabled={step===0} onClick={()=>move(step-1)}>Previous</button> <button disabled={step===5} onClick={()=>move(step+1)}>Next step</button>
    </section></div></>;
}

function Replay(){
  const pilot=archives.find(a=>a.label==='Observation pilot')??archives[0];
  const [archive,setArchive]=useState(pilot);
  const [run,setRun]=useState(pilot.runs.find(r=>r.priority==='T1' && r.status==='Output truncation')??pilot.runs[0]);
  const counts=archive.runs.reduce<Record<string,number>>((acc,r)=>{acc[r.status]=(acc[r.status]??0)+1;return acc},{});
  const recovered=cases.filter(r=>r.recovery?.success).length;
  function open(r:Run){setArchive(archives.find(a=>a.runs.includes(r))!);setRun(r)}
  return <main className="replay-shell"><header><small>SIGNAL ZERO / READ-ONLY RECORDING</small><h1>Dispatcher incident replay</h1></header>
    <div className="control-bar"><label>Experiment <select value={archive.id} onChange={e=>{const a=archives.find(a=>a.id===e.target.value)!;open(a.runs[0])}}>{archives.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
    <label>Recorded run <select value={run.id} onChange={e=>open(archive.runs.find(r=>r.id===e.target.value)!)}>{archive.runs.map(r=><option key={r.id} value={r.id}>{r.mode} / {r.priority} / #{r.index} / {r.status}</option>)}</select></label></div>
    <CaseView key={run.id} run={run}/>
    <section className="panel panel-body"><h2>Incident classification / {archive.label}</h2>{Object.entries(counts).map(([label,n])=><button key={label} onClick={()=>open(archive.runs.find(r=>r.status===label)!)}>{label} · {n}</button>)}<p>Model outcomes include every start in this archive. The recovery score below counts rule replays separately.</p></section>
    <section className="panel panel-body"><h2>Historical recovery benchmark</h2><p><b>{recovered}/{cases.length}</b> archived truncations cleared with the express first. Additional model calls: 0.</p>
    <div className="timetable-scroll"><table className="archive-table"><thead><tr>{['Archive / model failure','Express','Reasoning / output','Valid actions','Rule yield','Rank','Time (ms)'].map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{cases.map(r=>{const c=r.calls[r.calls.length-1];return <tr key={r.id}><td><button onClick={()=>open(r)}>{archives.find(a=>a.runs.includes(r))?.label} #{r.index}</button></td><td>{r.priority}</td><td>{c.reasoning??'Unknown'} / {c.output??'Unknown'}</td><td>{c.valid??'Unknown'}</td><td>{r.recovery?.target??'Refused'}</td><td>{r.recovery?.rank??'Unknown'}</td><td>{r.recovery?.ms?.toFixed(3)??'Unknown'}</td></tr>})}</tbody></table></div>
    <small>Local simulator timings. The 29.10 ms traced example includes SDK overhead. The rule benchmark measures reconstruction-checked recovery on the fixed triangle.</small></section></main>;
}
createRoot(document.getElementById('root')!).render(<Replay/>);
