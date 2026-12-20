"""FastAPI server for SIGNAL ZERO — Railway Junction AI Dispatcher & Sentry Tracing."""

from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.agent import run_dispatcher_agent, run_full_experiment
from app.config import get_settings
from app.simulator import (
    JunctionSimulator,
    ObservationMode,
    ScenarioId,
    TrainId,
    enumerate_90_schedules,
    run_priority_holder_rule,
)
from app.tracing import init_sentry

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
