"""FastAPI server for SIGNAL ZERO — Railway Junction AI Dispatcher & Sentry Tracing."""

from __future__ import annotations

from contextlib import nullcontext
import json
import uuid
import time
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.agent import provider_error_category, run_dispatcher_agent, run_full_experiment
from app.config import get_settings
from app.simulator import (
    JunctionSimulator,
    ObservationMode,
    ScenarioId,
    TrainId,
    enumerate_90_schedules,
    recover_triangle,
    run_priority_holder_rule,
)
from app.tracing import TraceRecorder, init_sentry, flush_batch

settings = get_settings()
init_sentry(settings)

app = FastAPI(
    title="SIGNAL ZERO API",
    description="Deterministic 3-train railway triangle junction simulator with Sentry-traced AI dispatcher.",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Interactive sandbox simulator instance
_sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
_enum_cache: dict[str, Any] | None = None


class ResetRequest(BaseModel):
    scenario: ScenarioId = "deadlock_triangle"
    priority_train: TrainId = "T2"


class TrainActionRequest(BaseModel):
    train_id: TrainId


class AgentRunRequest(BaseModel):
    enable_recovery: bool = False
    variant: ObservationMode = "baseline"
    scenario: ScenarioId = "deadlock_triangle"
    priority_train: TrainId = "T2"


class RuleRunRequest(BaseModel):
    scenario: ScenarioId = "deadlock_triangle"
    priority_train: TrainId = "T2"


class ExperimentRunRequest(BaseModel):
    runs_per_variant: int = Field(default=5, ge=1, le=10)
    priority_train: TrainId = "T2"


@app.get("/api/health")
def health() -> dict[str, Any]:
    cfg = get_settings()
    return {
        "status": "ok",
        "model": cfg.llm_model,
        "provider": cfg.llm_provider,
        "has_llm_key": bool(cfg.llm_api_key),
        "sentry_cloud_enabled": bool(cfg.sentry_dsn),
        "max_decisions": cfg.max_decisions,
        "price_input_per_1m": cfg.price_input_per_1m,
        "price_output_per_1m": cfg.price_output_per_1m,
    }


@app.get("/api/simulator/state")
def get_simulator_state() -> dict[str, Any]:
    return _sim.get_state()


@app.post("/api/simulator/reset")
def reset_simulator(req: ResetRequest) -> dict[str, Any]:
    state = _sim.reset(scenario=req.scenario, priority_train=req.priority_train)
    return {"ok": True, "state": state}


@app.post("/api/simulator/yield")
def yield_train(req: TrainActionRequest) -> dict[str, Any]:
    result = _sim.yield_tentative(req.train_id, actor="user")
    return {"result": result, "state": _sim.get_state()}


@app.post("/api/simulator/retry")
def retry_train(req: TrainActionRequest) -> dict[str, Any]:
    result = _sim.retry_request(req.train_id, actor="user")
    return {"result": result, "state": _sim.get_state()}


@app.post("/api/simulator/wait")
def wait_step() -> dict[str, Any]:
    result = _sim.wait_step(actor="user")
    return {"result": result, "state": _sim.get_state()}


@app.get("/api/simulator/observation-diff")
def observation_diff(
    scenario: ScenarioId = "deadlock_triangle",
    priority_train: TrainId = "T2",
    use_live: bool = False,
) -> dict[str, Any]:
    target = _sim if use_live else JunctionSimulator(scenario=scenario, priority_train=priority_train)
    baseline_obs = target.get_observation("baseline")
    cycle_aware_obs = target.get_observation("cycle_aware")
    return {
        "scenario": target.scenario,
        "priority_train": target.priority_train,
        "state_version": target.state_version,
        "baseline": baseline_obs,
        "edges_only": target.get_observation("edges_only"),
        "cycle_aware": cycle_aware_obs,
        "added_field": "deadlock_analysis",
    }


@app.get("/api/simulator/check-90")
def check_90_schedules() -> dict[str, Any]:
    global _enum_cache
    if _enum_cache is None:
        _enum_cache = enumerate_90_schedules()
    return _enum_cache


@app.post("/api/agent/run")
def run_agent(req: AgentRunRequest) -> dict[str, Any]:
    try:
        return run_dispatcher_agent(
            variant=req.variant,
            scenario=req.scenario,
            priority_train=req.priority_train,
            run_index=1,
            enable_recovery=req.enable_recovery,
            settings=get_settings(),
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/api/rule/run")
def run_rule(req: RuleRunRequest) -> dict[str, Any]:
    return run_priority_holder_rule(
        scenario=req.scenario,
        priority_train=req.priority_train,
    )


@app.get("/api/experiment/latest")
def get_latest_experiment() -> dict[str, Any]:
    cfg = get_settings()
    path = cfg.results_dir / "latest_experiment.json"
    if not path.exists():
        return {"exists": False, "experiment": None}
    data = json.loads(path.read_text(encoding="utf-8"))
    return {"exists": True, "experiment": data}


@app.post("/api/experiment/run")
def run_experiment(req: ExperimentRunRequest) -> dict[str, Any]:
    try:
        exp = run_full_experiment(
            runs_per_variant=req.runs_per_variant,
            priority_train=req.priority_train,
            settings=get_settings(),
        )
        return {"exists": True, "experiment": exp}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

ARCHIVES = {
    "followup-1797889252910": "Observation pilot",
    "followup-1797889418512": "Output budget",
    "batch-1797781382468": "Archived Batch 2",
}


def archive_catalog():
    root = settings.results_dir / "archive"
    catalog = dict(ARCHIVES)
    for folder in root.glob("effort-*"):
        if folder.name[7:].isdigit() and (folder / "experiment.json").is_file():
            catalog[folder.name] = "Reasoning effort"
    return {key: label for key, label in catalog.items()
            if (root / key / "experiment.json").is_file()}


@app.get("/api/archives")
def list_archives():
    return archive_catalog()


@app.get("/api/archives/{archive_id}")
def read_archive(archive_id: str):
    if archive_id not in archive_catalog():
        raise HTTPException(404, "Unknown experiment archive")
    root = settings.results_dir
    data = json.loads((root / "archive" / archive_id / "experiment.json").read_text("utf8"))
    verification = json.loads((root / "sentry_cloud_verification.json").read_text("utf8"))
    verified = {row["trace_id"] for row in verification["batches"].get(archive_id, {}).get("details", [])
                if row["in_sentry"]}
    effort_lookup = root.parent.parent / "evidence" / "sentry_cloud_effort_verification.json"
    if effort_lookup.is_file():
        lookup = json.loads(effort_lookup.read_text("utf8"))
        if lookup["effort_archive"] == archive_id:
            verified.update(r["trace_id"] for r in lookup["effort"] if r["in_sentry"])
    runs = data.get("runs")
    if runs is None:
        runs = [*data["baseline_runs"], *data["cycle_aware_runs"], data["control_run"]]
    for run in runs:
        run["cloud_verified"] = run["trace"]["trace_id"] in verified
        if run.get("error"):
            message = run["error"]
            run["error"] = ("HTTP 400: malformed tool name" if provider_error_category(400, message.partition("HTTP 400: ")[2]) == "malformed_tool" or message == "LLM API HTTP 400: malformed_tool"
                            else "HTTP 400" if "HTTP 400" in message else "Request failure")
        run.pop("final_message", None)
        for span in run["trace"]["spans"]:
            for key in ("error.message", "gen_ai.input.messages", "gen_ai.output.messages"):
                span["attributes"].pop(key, None)
    return {"id": archive_id, "runs": runs, "legacy": data if "baseline_runs" in data else None}

@app.get("/api/archives/{archive_id}/runs/{run_id}/rule-preview")
def preview_recovery(archive_id: str, run_id: str):
    return _replay(archive_id, run_id, trace=False)


@app.post("/api/archives/{archive_id}/runs/{run_id}/recovery-trace")
def trace_recovery(archive_id: str, run_id: str):
    try:
        return _replay(archive_id, run_id, trace=True)
    finally:
        flush_batch()


def _replay(archive_id: str, run_id: str, *, trace: bool):
    run = next((r for r in read_archive(archive_id)["runs"] if r["run_id"] == run_id), None)
    if run is None:
        raise HTTPException(404, "Unknown recorded run")
    requests = run.get("model_requests") or []
    terminal = requests[-1] if requests else {}
    trigger = None
    if terminal.get("finish_reason") == "length" and terminal.get("valid_tool_calls") == 0:
        trigger = "length_without_action"
    elif run["error"] == "HTTP 400: malformed tool name":
        trigger = "malformed_tool"
    sim = JunctionSimulator(run["scenario"], run["priority_train"])
    replay_id = uuid.uuid4().hex
    source = run["trace"]["trace_id"]
    recorder = TraceRecorder(replay_id, settings) if trace else None
    op = "signal_zero.recovery.evaluate"
    attributes = {"signal_zero.source_trace_id": source, "signal_zero.replay_id": replay_id,
                  "signal_zero.source_run_id": run_id, "signal_zero.archive_id": archive_id,
                  "signal_zero.recovery_trigger": trigger, "signal_zero.model_calls": 0,
                  "signal_zero.priority_train": run["priority_train"]}
    started = time.perf_counter()
    with (recorder.start_root_span("Evaluate rule recovery", op, attributes) if recorder else nullcontext()) as root:
        def stage(name):
            return recorder.start_child_span(f"signal_zero.recovery.{name}", name)
        result = recover_triangle(sim, terminal.get("observation_state_version"), trigger,
                                  recorded_state=run["final_state"], stage=stage if recorder else None)
        if not result["applied"]:
            raise HTTPException(409, result["reason"])
        if root:
            root.set_data("signal_zero.assisted_success", result["assisted_success"])
            root.set_data("signal_zero.selected_train", result["target"])
    return {"replay_id": replay_id, "source_trace": source, "additional_model_calls": 0,
            "trace": recorder.to_dict() if recorder else None,
            "span": {"op": op, "span_id": root.span_id if root else None,
                     "duration_ms": (time.perf_counter()-started)*1000}, **result}
