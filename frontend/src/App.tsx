import React, { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { ComparisonPanel } from './components/ComparisonPanel';
import { JunctionDiagram, TrainPanels } from './components/JunctionDiagram';
import { Divider, SignalLamp, TimelinePanel } from './components/TimelinePanel';
import { ToolDiffView } from './components/ToolDiffView';
import { TraceWaterfall } from './components/TraceWaterfall';
import type {
  AgentRunResult,
  EnumCheckResult,
  ExperimentResult,
  HealthInfo,
  ObservationDiffResponse,
  ScenarioId,
  SimulatorState,
  TrainId,
  ObservationMode,
} from './types';

type Tab = 'junction' | 'trace' | 'diff' | 'compare';
type SpeedMs = 0 | 250 | 650 | 1100;
type AgentVariant = ObservationMode | 'edges_only';

export default function App() {
  const [density,setDensity]=useState<'compact'|'comfortable'>('compact');
  const [split,setSplit]=useState(67);
  const [expandedRail,setExpandedRail]=useState(false);
  const [search,setSearch]=useState('');
  const [paletteMessage,setPaletteMessage]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  const openPalette=()=>{setSearch('');setPaletteMessage('');dialog.current?.showModal();};
  const [tab, setTab] = useState<Tab>('junction');
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [simState, setSimState] = useState<SimulatorState | null>(null);
  const [selectedEventIdx, setSelectedEventIdx] = useState<number>(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<SpeedMs>(650);
  const [isPlaying, setIsPlaying] = useState(false);
  const [scenario, setScenario] = useState<ScenarioId>('deadlock_triangle');
  const [priorityTrain, setPriorityTrain] = useState<TrainId>('T2');
  const [presentation, setPresentation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [initialSpanId,setInitialSpanId]=useState<string>();
  const [activeRun, setActiveRun] = useState<AgentRunResult | null>(null);
  const [runningAgent, setRunningAgent] = useState<string | null>(null);
  const [diff, setDiff] = useState<ObservationDiffResponse | null>(null);
  const [experiment, setExperiment] = useState<ExperimentResult | null>(null);
  const [runningExperiment, setRunningExperiment] = useState(false);
  const [enumCheck, setEnumCheck] = useState<EnumCheckResult | null>(null);

  const timerRef = useRef<number | null>(null);

  const stopPlayback = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsPlaying(false);
  };

  const playEvents = (eventsLen: number, startIdx: number) => {
    stopPlayback();
    if (eventsLen <= 1) {
      setSelectedEventIdx(Math.max(0, eventsLen - 1));
      return;
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || playbackSpeed === 0 || startIdx >= eventsLen - 1) {
      setSelectedEventIdx(Math.max(0, eventsLen - 1));
      return;
    }
    let cur = startIdx;
    setSelectedEventIdx(cur);
    setIsPlaying(true);
    timerRef.current = window.setInterval(() => {
      cur += 1;
      setSelectedEventIdx(cur);
      if (cur >= eventsLen - 1) {
        stopPlayback();
      }
    }, playbackSpeed);
  };

  useEffect(() => {
    return () => stopPlayback();
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [h, s, d, exp, e90] = await Promise.all([
          api.health(),
          api.getState(),
          api.observationDiff('deadlock_triangle', 'T2', false),
          api.latestExperiment(),
          api.check90(),
        ]);
        setHealth(h);
        setSimState(s);
        setScenario(s.scenario);
        setPriorityTrain(s.priority_train);
        setSelectedEventIdx(Math.max(0, s.events.length - 1));
        setDiff(d);
        if (exp.exists && exp.experiment) {
          setExperiment(exp.experiment);
          if (exp.experiment.baseline_runs.length > 0) {
            setActiveRun(exp.experiment.baseline_runs[0]);
          }
        }
        setEnumCheck(e90);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to connect to backend API.');
      }
    })();
  }, []);

  const handleReset = async (nextScenario = scenario, nextPriority = priorityTrain) => {
    stopPlayback();
    setBusy(true);
    setError(null);
    try {
      const res = await api.reset(nextScenario, nextPriority);
      setScenario(nextScenario);
      setPriorityTrain(nextPriority);
      setSimState(res.state);
      setSelectedEventIdx(Math.max(0, res.state.events.length - 1));
      const d = await api.observationDiff(nextScenario, nextPriority, false);
      setDiff(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  };

  const handleYield = async (tid: TrainId) => {
    if (!simState) return;
    const prevLen = simState.events.length;
    setBusy(true);
    setError(null);
    try {
      const res = await api.yieldTrain(tid);
      setSimState(res.state);
      playEvents(res.state.events.length, Math.max(0, prevLen - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yield failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (tid: TrainId) => {
    if (!simState) return;
    const prevLen = simState.events.length;
    setBusy(true);
    setError(null);
    try {
      const res = await api.retryTrain(tid);
      setSimState(res.state);
      playEvents(res.state.events.length, Math.max(0, prevLen - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retry failed');
    } finally {
      setBusy(false);
    }
  };

  const handleWaitStep = async () => {
    if (!simState) return;
    const prevLen = simState.events.length;
    setBusy(true);
    setError(null);
    try {
      const res = await api.waitStep();
      setSimState(res.state);
      playEvents(res.state.events.length, Math.max(0, prevLen - 1));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wait step failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRunAgent = async (variant: AgentVariant) => {
    setRunningAgent(variant);
    setError(null);
    try {
      const res = await api.runAgent(variant as ObservationMode, scenario, priorityTrain);
      setActiveRun(res);
      setTab('trace');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Agent run failed');
    } finally {
      setRunningAgent(null);
    }
  };

  const handleRunExperiment = async () => {
    setRunningExperiment(true);
    setError(null);
    try {
      const res = await api.runExperiment(5, priorityTrain);
      if (res.experiment) {
        setExperiment(res.experiment);
        if (res.experiment.baseline_runs.length > 0) {
          setActiveRun(res.experiment.baseline_runs[0]);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Experiment failed');
    } finally {
      setRunningExperiment(false);
    }
  };

  const handleRefreshDiff = async (useLive: boolean) => {
    try {
      const d = await api.observationDiff(scenario, priorityTrain, useLive);
      setDiff(d);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load observation diff');
    }
  };

  const eventsLen = simState?.events.length ?? 0;
  const displayedEvent = simState?.events[selectedEventIdx] ?? simState?.events[eventsLen - 1];
  const displayedSnapshot = displayedEvent?.snapshot;
  const totalExperimentTraces = experiment
    ? experiment.baseline_runs.length + experiment.cycle_aware_runs.length + 1
    : 0;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if((e.metaKey || e.ctrlKey) && e.key.toLowerCase()==='k'){e.preventDefault();if(dialog.current?.open) dialog.current.close();else openPalette();return;}
      if(dialog.current?.open)return;
      if (tab !== 'junction' || busy || !simState || e.repeat || e.metaKey || e.ctrlKey || e.altKey ||
          (e.target instanceof HTMLElement && (e.target.closest('input,select,textarea,[contenteditable=true]') || (e.code === 'Space' && e.target.closest('button,a'))))) return;
      if (e.key === 'Escape') setPresentation(false);
      else if (e.code === 'Space') {
        e.preventDefault();
        if (isPlaying) stopPlayback();
        else playEvents(eventsLen, selectedEventIdx === eventsLen - 1 ? 0 : selectedEventIdx);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        stopPlayback();
        setSelectedEventIdx(Math.min(eventsLen - 1, Math.max(0, selectedEventIdx + (e.key === 'ArrowLeft' ? -1 : 1))));
      } else if (e.key.toLowerCase() === 'r') void handleReset();
      else if (/^[123]$/.test(e.key) && selectedEventIdx === eventsLen - 1) {
        const id = `T${e.key}` as TrainId;
        const tr = simState.trains[id];
        if (!tr.completed && tr.held_sections.length && tr.held_sections.every(s => simState.sections[s].state === 'tentative')) void handleYield(id);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const views = [
    ['junction','Junction','M3 18 12 4l9 14H3Z'],
    ['trace','Trace waterfall','M3 5h17M6 10h7m1 5h7M8 20h4'],
    ['diff','Tool diff','M8 4H5v6l-2 2 2 2v6h3m8-16h3v6l2 2-2 2v6h-3'],
    ['compare','Comparison','M3 5h18M3 11h18M3 17h18M8 3v18'],
  ] as const;
  const commands = [
    ...views.map(([id,title])=>({label:'Open '+title,action:()=>setTab(id),disabled:false})),
    {label:'Run baseline',action:()=>handleRunAgent('baseline'),disabled:!!runningAgent},
    {label:'Run edges-only',action:()=>handleRunAgent('edges_only'),disabled:!!runningAgent},
    {label:'Run cycle-aware',action:()=>handleRunAgent('cycle_aware'),disabled:!!runningAgent},
    {label:'Reset junction',action:()=>handleReset(),disabled:busy},
    {label:'Copy trace ID',action:()=>navigator.clipboard.writeText(activeRun!.trace.trace_id),disabled:!activeRun}
  ].filter(c=>c.label.toLowerCase().includes(search.toLowerCase()));
  async function execute(command:typeof commands[number]){
    if(command.disabled)return;
    try {await command.action();dialog.current?.close();}catch{setPaletteMessage('Command could not complete.');}
  }

  return (
    <>
      <nav className={'rail '+(expandedRail?'expanded':'')} aria-label="Dispatch views">
        <button className="rail-toggle" aria-label="Expand navigation" aria-expanded={expandedRail} onClick={()=>setExpandedRail(!expandedRail)}><svg viewBox="0 0 24 24"><path d="M3 18 12 4l9 14H3Zm8-5h2"/></svg></button>
        {views.map(([id,title,icon],i)=><button key={id} className={'tab-btn '+(id===tab?'active':'')} aria-label={title} aria-current={id===tab?'page':undefined} onClick={()=>{setTab(id);setExpandedRail(false)}}><svg viewBox="0 0 24 24"><path d={icon}/></svg><span>0{i+1}</span><b>{title}</b></button>)}
      </nav>
      <main className={'app-shell '+density}>
        <dialog ref={dialog} className="palette" aria-label="Command palette"><header><h3>Commands</h3><button onClick={()=>dialog.current?.close()}>Esc</button></header>
          <input type="search" aria-label="Search commands" autoFocus placeholder="Search commands" value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){const c=commands.find(c=>!c.disabled);if(c)void execute(c)}}}/>
          {commands.map(c=><button key={c.label} disabled={c.disabled} onClick={()=>void execute(c)}>{c.label}</button>)}{!commands.length && <p>No matching commands</p>}{paletteMessage && <p>{paletteMessage}</p>}
        </dialog>
        {/* Top Bar */}
        <header className="topbar">
          <div className="brand">
            <div>
              <h1>SIGNAL <b>ZERO</b></h1>
              <p>Railway interlocking simulator</p>
            </div>
          </div>
          <div className="status-pills">
            {health && (
              <>
                <span className={`pill ${health.has_llm_key ? 'blue' : 'red'}`}>
                  <SignalLamp />
                  {health.model}
                </span>
                <span className={`pill ${health.sentry_cloud_enabled ? 'green' : 'amber'}`}>
                  <SignalLamp />
                  {health.sentry_cloud_enabled ? 'Sentry Cloud Connected' : 'Local SDK Capture'}
                </span>
              </>
            )}
          </div>
        </header>

                <div className="command-bar">
                  <div className="control-group">
                    <span className="control-label">Scenario</span>
                    <select
                      className="ctrl-select"
                      aria-label="Scenario" disabled={busy}
                      value={scenario}
                      onChange={(e) => handleReset(e.target.value as ScenarioId, priorityTrain)}
                    >
                      <option value="deadlock_triangle">Deadlock Triangle (T1/T2/T3)</option>
                      <option value="control_missing_booking">Control (Missing Booking)</option>
                    </select>
                  </div>

                  <div className="control-group">
                    <span className="control-label">Priority</span>
                    <select
                      className="ctrl-select"
                      aria-label="Priority" disabled={busy}
                      value={priorityTrain}
                      onChange={(e) => handleReset(scenario, e.target.value as TrainId)}
                    >
                      <option value="T1">T1 Express (AB)</option>
                      <option value="T2">T2 Express (BC)</option>
                      <option value="T3">T3 Express (CA)</option>
                    </select>
                  </div>

                  <div className="control-group">
                    <span className="control-label">Speed</span>
                    <select
                      className="ctrl-select"
                      aria-label="Speed" disabled={busy}
                      value={playbackSpeed}
                      onChange={(e) => setPlaybackSpeed(Number(e.target.value) as SpeedMs)}
                    >
                      <option value={1100}>Slow (1.1s)</option>
                      <option value={650}>Normal (0.65s)</option>
                      <option value={250}>Fast (0.25s)</option>
                      <option value={0}>Instant</option>
                    </select>
                  </div>

                  <label>Density <select aria-label="Density" value={density} onChange={e=>setDensity(e.target.value as typeof density)}><option value="compact">Compact</option><option value="comfortable">Comfortable</option></select></label>
                  <button className="command-key" onClick={openPalette}>Commands <kbd>⌘ K</kbd></button>
                </div>
        {/* At-a-Glance Summary Ribbon */}
        {displayedSnapshot && (
          <section className="story-strip" aria-label="System summary">
            <div className={`story-cell ${displayedSnapshot.deadlocked ? 'alert' : displayedSnapshot.all_completed ? 'ok' : ''}`}>
              <span className="story-label"><SignalLamp />Junction State</span>
              <span className="story-val" key={`${displayedSnapshot.deadlocked}-${displayedSnapshot.trains_completed}`}>
                {displayedSnapshot.deadlocked
                  ? 'Deadlock 3/3'
                  : displayedSnapshot.all_completed
                    ? 'Cleared 3/3'
                    : `${displayedSnapshot.trains_completed}/3 CROSSED`}
              </span>
              <span className="story-sub">
                {displayedSnapshot.deadlocked
                  ? 'Cycle: T1 → T2 → T3 → T1'
                  : displayedSnapshot.crossing_sequence.length
                    ? displayedSnapshot.crossing_sequence.join(' → ')
                    : 'Fixed scan: T1 → T2 → T3'}
              </span>
            </div>
            <div className="story-cell">
              <span className="story-label"><SignalLamp />Express Priority</span>
              <span className="story-val" key={priorityTrain}>{priorityTrain}</span>
              <span className="story-sub">
                {displayedSnapshot.crossing_sequence.includes(priorityTrain)
                  ? `Delay: ${displayedSnapshot.crossing_sequence.indexOf(priorityTrain)} crossing(s)`
                  : 'Protect where possible'}
              </span>
            </div>
            <div className="story-cell">
              <span className="story-label"><SignalLamp />Saved Experiment</span>
              <span className="story-val">
                {experiment
                  ? `${experiment.summary.baseline.successes}/${experiment.summary.baseline.runs} → ${experiment.summary.cycle_aware.successes}/${experiment.summary.cycle_aware.runs}`
                  : '—'}
              </span>
              <span className="story-sub">
                {experiment
                  ? `${totalExperimentTraces} Sentry traces · ${experiment.summary.baseline.total_retries_unchanged_state + experiment.summary.cycle_aware.total_retries_unchanged_state} retries`
                  : 'Baseline vs Cycle-Aware'}
              </span>
            </div>
            <div className="story-cell">
              <span className="story-label"><SignalLamp />90-Schedule Check</span>
              <span className="story-val">
                {enumCheck ? `${enumCheck.cyclic_cases} / ${enumCheck.total_sequences}` : '—'}
              </span>
              <span className="story-sub">
                {enumCheck
                  ? `cyclic · ${enumCheck.cleared_without_yield} naturally clear`
                  : 'Simulator verification'}
              </span>
            </div>
          </section>
        )}

        {/* Segmented Navigation Tabs */}


        {error && <div className="error-banner">{error}</div>}

        {/* TAB 1: Interactive Junction Simulator */}
        {tab === 'junction' && simState && displayedSnapshot && (
          <div className={`grid-main split ${presentation ? "presentation" : ""}`} style={{"--split":split+"%"} as React.CSSProperties}>
            <div className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  Triangle junction
                  <span className="pill">v{displayedSnapshot.state_version}</span>
                  <span className="pill">step {displayedSnapshot.step}</span>
                </h2>
                <button className="btn present-toggle" onClick={() => setPresentation(!presentation)}>{presentation ? 'Exit presentation' : 'Present'}</button>
                <div className="dispatch-actions" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    className="btn"
                    disabled={!!runningAgent}
                    onClick={() => handleRunAgent('baseline')}
                  >
                    {runningAgent === 'baseline' ? 'Running…' : 'Baseline AI'}
                  </button>
                  <button
                    className="btn btn-primary"
                    disabled={!!runningAgent}
                    onClick={() => handleRunAgent('cycle_aware')}
                  >
                    {runningAgent === 'cycle_aware' ? 'Running…' : 'Cycle-aware AI'}
                  </button>
                  <button className="btn" disabled={!!runningAgent} onClick={() => handleRunAgent('edges_only')}>
                    {runningAgent === 'edges_only' ? 'Running…' : 'Edges-only AI'}
                  </button>
                </div>
              </div>

              <div className="panel-body">
                <JunctionDiagram
                  snapshot={displayedSnapshot}
                  priorityTrain={simState.priority_train}
                  onYield={handleYield}
                  onRetry={handleRetry}
                  interactive={false}
                  busy={busy || selectedEventIdx !== eventsLen - 1}
                />

                <div className="control-bar">
                  <button className="btn" disabled={busy} onClick={handleWaitStep}>
                    Wait 1 Scan
                  </button>
                  <button className="btn btn-danger" disabled={busy} onClick={() => handleReset()}>
                    Reset
                  </button>
                </div>

                <div
                  className={`crossing-banner ${
                    displayedSnapshot.deadlocked
                      ? 'deadlock'
                      : displayedSnapshot.all_completed
                        ? 'cleared'
                        : ''
                  }`}
                >
                  <div>
                    {displayedSnapshot.deadlocked && (
                      <strong>
                        Deadlock cycle active: T1 → T2 → T3 → T1. Press Yield T3 to verify T2 → T1 → T3.
                      </strong>
                    )}
                    {displayedSnapshot.all_completed && (
                      <strong>
                        All 3 trains crossed: {displayedSnapshot.crossing_sequence.join(' → ')}
                        {simState.priority_delay !== null &&
                          ` · Priority ${simState.priority_train} delay: ${simState.priority_delay}`}
                      </strong>
                    )}
                    {!displayedSnapshot.deadlocked && !displayedSnapshot.all_completed && (
                      <span>
                        Fixed scan order: <code>T1 → T2 → T3</code> · Crossed so far:{' '}
                        {displayedSnapshot.crossing_sequence.length
                          ? displayedSnapshot.crossing_sequence.join(' → ')
                          : 'none'}
                      </span>
                    )}
                  </div>
                  <span style={{ fontFamily: 'var(--mono)', fontSize: 11 }}>
                    {displayedSnapshot.trains_completed}/3 crossed
                  </span>
                </div>
              </div>
            </div>

            {/* Right Panel: Recorded Events Timeline with Stepper Playback */}
            <Divider value={split} change={setSplit}/><aside className="dispatch-sidebar">
              <section className="panel"><div className="panel-header"><h2 className="panel-title">Train controls</h2><span className="control-label">3 services</span></div>
                <TrainPanels snapshot={displayedSnapshot} priorityTrain={priorityTrain} onYield={handleYield} onRetry={handleRetry} busy={busy || selectedEventIdx !== eventsLen - 1} />
              </section>
            <div className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  Event timeline
                  <span className="pill">{eventsLen} {eventsLen === 1 ? "event" : "events"}</span>
                </h2>
                <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>
                  Snapshot log
                </span>
              </div>
              <div className="panel-body">
                <div className="playback-bar">
                  <button
                    className="btn"
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    disabled={selectedEventIdx <= 0}
                    onClick={() => {
                      stopPlayback();
                      setSelectedEventIdx((i) => Math.max(0, i - 1));
                    }}
                    title="Previous step"
                  >
                    ◀
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    disabled={eventsLen <= 1}
                    onClick={() => {
                      if (isPlaying) {
                        stopPlayback();
                      } else {
                        const start = selectedEventIdx >= eventsLen - 1 ? 0 : selectedEventIdx;
                        playEvents(eventsLen, start);
                      }
                    }}
                    title="Play / Pause recorded steps"
                  >
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    disabled={selectedEventIdx >= eventsLen - 1}
                    onClick={() => {
                      stopPlayback();
                      setSelectedEventIdx((i) => Math.min(eventsLen - 1, i + 1));
                    }}
                    title="Next step"
                  >
                    ▶
                  </button>
                  <button
                    className="btn"
                    style={{ padding: '4px 9px', fontSize: 11 }}
                    disabled={selectedEventIdx >= eventsLen - 1}
                    onClick={() => {
                      stopPlayback();
                      setSelectedEventIdx(Math.max(0, eventsLen - 1));
                    }}
                  >
                    Live
                  </button>
                  <span className="playback-pos">
                    {eventsLen ? `${selectedEventIdx + 1} / ${eventsLen}` : '0 / 0'}
                  </span>
                </div>

                <TimelinePanel
                  events={simState.events}
                  selectedIndex={selectedEventIdx}
                  onSelectIndex={(idx) => {
                    stopPlayback();
                    setSelectedEventIdx(idx);
                  }}
                />
              </div>
            </div>
            </aside>
          </div>
        )}

        {/* TAB 2: Sentry Agent Trace */}
        {tab === 'trace' && (
          <div>
            <div className="control-bar" style={{ marginBottom: 16 }}>
              <button
                className="btn"
                disabled={!!runningAgent}
                onClick={() => handleRunAgent('baseline')}
              >
                {runningAgent === 'baseline' ? 'Running Baseline…' : 'New Baseline Run'}
              </button>
              <button
                className="btn btn-primary"
                disabled={!!runningAgent}
                onClick={() => handleRunAgent('cycle_aware')}
              >
                {runningAgent === 'cycle_aware' ? 'Running Cycle-Aware…' : 'New Cycle-Aware Run'}
              </button>
              <button className="btn" disabled={!!runningAgent} onClick={() => handleRunAgent('edges_only')}>
                {runningAgent === 'edges_only' ? 'Running Edges-only…' : 'New Edges-only Run'}
              </button>
              {experiment && (
                <>
                  <span className="control-label" style={{ marginLeft: 8 }}>
                    Saved Runs:
                  </span>
                  <select
                    className="ctrl-select"
                    value={activeRun?.run_id ?? ''}
                    onChange={(e) => {
                      const all = [
                        ...experiment.baseline_runs,
                        ...experiment.cycle_aware_runs,
                        experiment.control_run,
                      ];
                      const found = all.find((r) => r.run_id === e.target.value);
                      if (found) setActiveRun(found);
                    }}
                  >
                    {experiment.baseline_runs.map((r) => (
                      <option key={r.run_id} value={r.run_id}>
                        [baseline #{r.run_index}] {r.all_completed ? 'CLEARED' : 'FAIL'} ·{' '}
                        {r.tokens_total} tok · {r.retries_unchanged_state} retries
                      </option>
                    ))}
                    {experiment.cycle_aware_runs.map((r) => (
                      <option key={r.run_id} value={r.run_id}>
                        [cycle_aware #{r.run_index}] {r.all_completed ? 'CLEARED' : 'FAIL'} ·{' '}
                        {r.tokens_total} tok · {r.retries_unchanged_state} retries
                      </option>
                    ))}
                    <option value={experiment.control_run.run_id}>
                      [control] {experiment.control_run.all_completed ? 'CLEARED' : 'FAIL'} ·{' '}
                      {experiment.control_run.tokens_total} tok
                    </option>
                  </select>
                </>
              )}
            </div>
            <TraceWaterfall key={activeRun?.run_id} initialSpanId={initialSpanId} run={activeRun} />
          </div>
        )}

        {/* TAB 3: Changed Tool Response */}
        {tab === 'diff' && <ToolDiffView diff={diff} onRefresh={handleRefreshDiff} />}

        {/* TAB 4: Comparison Replay & 90-Check */}
        {tab === 'compare' && (
          <ComparisonPanel
            experiment={experiment}
            enumCheck={enumCheck}
            priorityTrain={priorityTrain}
            runningExperiment={runningExperiment}
            onRunExperiment={handleRunExperiment}
            onInspectTrace={(run,spanId) => {
              setInitialSpanId(spanId);
              setActiveRun(run);
              setTab('trace');
            }}
          />
        )}

        <footer className="footer-note">
          <span>
            SIGNAL ZERO · Deterministic simulation steps ensure animation speed cannot alter
            junction outcomes.
          </span>
          <span>
            Backend: <code>FastAPI + sentry-sdk 3.1.0</code> · Frontend:{' '}
            <code>React + SVG + @sentry/react</code>
          </span>
        </footer>
      </main>
    </>
  );
}
