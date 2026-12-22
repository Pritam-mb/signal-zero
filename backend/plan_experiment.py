"""Offline-first experiment planner. Provider calls require the explicit --live flag."""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import time
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path

from app.agent import SYSTEM_INSTRUCTIONS, TOOL_DEFINITIONS, run_dispatcher_agent
from app.tracing import flush_batch
from app.config import Settings, get_settings

ORDER = {
    1: {
        "T1": ("baseline", "edges_only", "cycle_aware"),
        "T2": ("edges_only", "cycle_aware", "baseline"),
        "T3": ("cycle_aware", "baseline", "edges_only"),
    },
    2: {
        "T1": ("cycle_aware", "edges_only", "baseline"),
        "T2": ("baseline", "cycle_aware", "edges_only"),
        "T3": ("edges_only", "baseline", "cycle_aware"),
    },
}

Trial = tuple[int, str, str, int | None]


def trace_ids_are_unique(trace_ids: list[str]) -> bool:
    return len(trace_ids) == len(set(trace_ids))


def trace_links_match_ids(runs: list[dict]) -> bool:
    return all(
        not run["trace"].get("sentry_trace_url")
        or run["trace"]["trace_id"] in run["trace"]["sentry_trace_url"]
        for run in runs
    )


def trial_plan(args: argparse.Namespace, configured_cap: int | None) -> list[Trial]:
    if args.budget_sensitivity:
        if args.pilot:
            raise ValueError("--pilot applies to the three-mode matrix, not the budget check.")
        if args.standard_cap is None or args.larger_cap is None:
            raise ValueError(
                "Budget sensitivity requires explicit --standard-cap and --larger-cap values."
            )
        if args.standard_cap <= 0 or args.larger_cap <= args.standard_cap:
            raise ValueError("--larger-cap must be greater than the positive --standard-cap.")
        return [
            (1, "T2", mode, cap)
            for mode in ("baseline", "cycle_aware")
            for cap in (args.standard_cap, args.larger_cap)
        ]

    repetitions = (1,) if args.pilot else (1, 2)
    return [
        (repetition, priority, mode, configured_cap)
        for repetition in repetitions
        for priority in ("T1", "T2", "T3")
        for mode in ORDER[repetition][priority]
    ]


def trial_settings(base: Settings, trial: Trial) -> Settings:
    return replace(base, llm_max_output_tokens=trial[3])


EFFORT_BLOCKS = [
    ("T1", "baseline"), ("T2", "baseline"), ("T3", "baseline"),
    ("T3", "cycle_aware"), ("T2", "cycle_aware"), ("T1", "cycle_aware"),
]


def effort_order(size):
    blocks = EFFORT_BLOCKS[:3] if size == "baseline" else EFFORT_BLOCKS
    return [
        {"pair_id": f"{mode}-{priority}", "priority": priority, "mode": mode,
         "effort": effort, "order": order}
        for i, (priority, mode) in enumerate(blocks)
        for order, effort in enumerate(("medium", "low") if i % 2 == 0 else ("low", "medium"), 1)
    ]


def pair_counts(order, runs):
    counts = dict.fromkeys(("low_only", "medium_only", "both", "neither", "incomplete"), 0)
    for pair in dict.fromkeys(row["pair_id"] for row in order):
        values = {run["reasoning_effort"]: run["all_completed"] and run["priority_crossing_position"] == 1
                  for run in runs if run["paired_trial_id"] == pair}
        if len(values) < 2:
            key = "incomplete"
        elif values["low"] and values["medium"]:
            key = "both"
        elif any(values.values()):
            key = "low_only" if values["low"] else "medium_only"
        else:
            key = "neither"
        counts[key] += 1
    return counts


def effort_metrics(runs):
    metrics = {}
    for level in ("medium", "low"):
        trials = [r for r in runs if r["reasoning_effort"] == level]
        calls = [c for r in trials for c in r["model_requests"]]
        reasoning = [c["reasoning_tokens"] for c in calls if c["reasoning_tokens"] is not None]
        usage = [c for c in calls if c["input_tokens"] is not None and c["output_tokens"] is not None]
        metrics[level] = {
            "starts": len(trials),
            "cleared": sum(r["all_completed"] for r in trials),
            "express_first": sum(r["all_completed"] and r["priority_crossing_position"] == 1 for r in trials),
            "requests": len(calls), "requests_with_reasoning_usage": len(reasoning),
            "known_reasoning_tokens": sum(reasoning) if reasoning else None,
            "length_finishes": sum(c["finish_reason"] == "length" for c in calls),
            "provider_malformed_tool_rejections": sum(c.get("rejection") == "malformed_tool" for c in calls),
            "local_invalid_calls_decisions": sum(c["error_type"] == "invalid_tool_call" for c in calls),
            "trial_wall_ms": [r["wall_time_ms"] for r in trials],
            "request_elapsed_ms": [c["elapsed_ms"] for c in calls],
            "known_estimated_cost_usd": round(sum(r["estimated_cost_usd"] for r in trials), 8) if usage else None,
            "requests_with_full_usage": len(usage),
        }
    return metrics


def save_json(path, value):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(value, indent=2), encoding="utf8")
    tmp.replace(path)


def effort_series(args, base):
    order = effort_order(args.effort_series)
    cfg = replace(base, llm_provider="groq", llm_model="openai/gpt-oss-20b",
                  llm_temperature=0.2, max_decisions=6, llm_max_output_tokens=2048)
    manifest = {"series": "reasoning_effort", "git_revision": subprocess.check_output(
        ["git", "rev-parse", "HEAD"], text=True).strip(), "scenario": "deadlock_triangle",
        "source_dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], text=True).strip()),
        "model": cfg.llm_model, "provider": cfg.llm_provider, "temperature": cfg.llm_temperature,
        "requested_output_cap": 2048, "decision_limit": 6, "maximum_requests": 6 * len(order),
        "prompt_version": hashlib.sha256(SYSTEM_INSTRUCTIONS.encode()).hexdigest(),
        "tool_schema_version": hashlib.sha256(json.dumps(TOOL_DEFINITIONS, sort_keys=True).encode()).hexdigest(),
        "trial_order": order}
    manifest["implementation_sha256"] = {
        file.name: hashlib.sha256(file.read_bytes()).hexdigest()
        for file in [Path(__file__), *sorted((Path(__file__).parent / "app").glob("*.py"))]
    }
    manifest["estimated_pricing"] = {
        "source": "configured LLM_PRICE_INPUT_PER_1M and LLM_PRICE_OUTPUT_PER_1M or provider defaults in app/config.py",
        "recorded_date": datetime.now(timezone.utc).date().isoformat(),
        "input_usd_per_million": cfg.price_input_per_1m, "output_usd_per_million": cfg.price_output_per_1m,
    }
    print(json.dumps(manifest, indent=2))
    if not args.live:
        folder = cfg.results_dir / "plans"
        folder.mkdir(exist_ok=True)
        save_json(folder / f"effort-{args.effort_series}.json", manifest)
        return
    if cfg.llm_base_url.rstrip("/") != "https://api.groq.com/openai/v1" or not cfg.llm_api_key:
        raise SystemExit("Configure the Groq endpoint and key for this series.")
    batch_id = f"effort-{time.time_ns()}"
    folder = cfg.results_dir / "archive" / batch_id
    folder.mkdir(parents=True)
    runs = []
    save_json(folder / "manifest.json", dict(manifest, batch_id=batch_id))
    try:
        for index, row in enumerate(order, 1):
            save_json(folder / "progress.json", {"started_index": index, "completed": len(runs)})
            run = run_dispatcher_agent(row["mode"], "deadlock_triangle", row["priority"], index,
                                       replace(cfg, llm_reasoning_effort=row["effort"]))
            run.update(paired_trial_id=row["pair_id"], order_in_pair=row["order"], cloud_verified=None)
            runs.append(run)
            save_json(folder / "experiment.json", {"batch_id": batch_id, "runs": runs,
                      "paired_outcomes": pair_counts(order, runs), "metrics_by_effort": effort_metrics(runs)})
            quota = any(r["error_type"] in ("HTTP 429", "HTTP 402") for r in run["model_requests"])
            if quota:
                print("Quota exhausted. Outcomes archived through this start.")
                break
            if index < len(order):
                time.sleep(max(0, args.delay))
    finally:
        flush_batch()


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Dry-run or explicitly execute SIGNAL ZERO follow-up trials."
    )
    parser.add_argument(
        "--live", action="store_true", help="Explicitly authorize provider requests."
    )
    parser.add_argument(
        "--pilot", action="store_true", help="Run repetition one only, at most 54 requests."
    )
    parser.add_argument(
        "--budget-sensitivity",
        action="store_true",
        help="Plan baseline/cycle-aware trials at two explicitly configured output caps.",
    )
    parser.add_argument("--standard-cap", type=int)
    parser.add_argument("--larger-cap", type=int)
    parser.add_argument("--delay", type=float, default=25.0)
    parser.add_argument("--effort-series", choices=["baseline","full"],
                        help="Plan 3 or 6 medium/low pairs at a fixed 2048 output budget.")
    args = parser.parse_args()
    if args.effort_series:
        if args.pilot or args.budget_sensitivity or args.standard_cap or args.larger_cap:
            parser.error("Effort series has its own fixed conditions.")
        effort_series(args, get_settings())
        return

    cfg = get_settings()
    try:
        trials = trial_plan(args, cfg.llm_max_output_tokens)
    except ValueError as exc:
        parser.error(str(exc))
    maximum = len(trials) * cfg.max_decisions

    print("mode          | express | repetition | output cap")
    for repetition, priority, mode, cap in trials:
        cap_label = str(cap) if cap is not None else "provider default / unknown"
        print(f"{mode:13} | {priority:7} | {repetition:10} | {cap_label}")
    print(
        f"Trials: {len(trials)}. Maximum requests at {cfg.max_decisions} decisions each: "
        f"{maximum}."
    )
    if not args.live:
        print("DRY RUN ONLY. No provider requests were sent. Add --live to execute this plan.")
        return

    run_data = []
    for index, trial in enumerate(trials, start=1):
        repetition, priority, mode, cap = trial
        run = run_dispatcher_agent(
            variant=mode,
            scenario="deadlock_triangle",
            priority_train=priority,
            run_index=index,
            settings=trial_settings(cfg, trial),
        )
        run["paired_trial_id"] = (
            f"budget-T2-{mode}" if args.budget_sensitivity else f"r{repetition}-{priority}"
        )
        run["order_in_pair"] = (
            index if args.budget_sensitivity else ORDER[repetition][priority].index(mode) + 1
        )
        run_data.append(run)
        print(
            f"[{index}/{len(trials)}] {mode} {priority} cap={cap} "
            f"sequence={run['crossing_sequence']} error={run['error']}",
            flush=True,
        )
        if index < len(trials) and args.delay > 0:
            time.sleep(args.delay)

    trace_ids = [run["trace"]["trace_id"] for run in run_data]
    batch_id = f"followup-{round(time.time() * 1000)}"
    folder = cfg.results_dir / "archive" / batch_id
    folder.mkdir(parents=True, exist_ok=False)

    manifest = {
        "batch_id": batch_id,
        "git_revision": subprocess.check_output(
            ["git", "rev-parse", "HEAD"], text=True
        ).strip(),
        "model": cfg.llm_model,
        "provider": cfg.llm_provider,
        "temperature": cfg.llm_temperature,
        "reasoning_effort": cfg.llm_reasoning_effort,
        "decision_limit": cfg.max_decisions,
        "scenario": "deadlock_triangle",
        "prompt_version": hashlib.sha256(SYSTEM_INSTRUCTIONS.encode()).hexdigest(),
        "tool_schema_version": hashlib.sha256(
            json.dumps(TOOL_DEFINITIONS, sort_keys=True).encode()
        ).hexdigest(),
        "pilot": args.pilot,
        "budget_sensitivity": args.budget_sensitivity,
        "maximum_requests": maximum,
        "root_trace_count": len(trace_ids),
        "distinct_root_traces": len(set(trace_ids)),
        "trace_ids_unique": trace_ids_are_unique(trace_ids),
        "trace_ids_match_sentry_links": trace_links_match_ids(run_data),
        "trial_order": [
            {
                "repetition": repetition,
                "priority": priority,
                "mode": mode,
                "requested_output_cap": cap,
            }
            for repetition, priority, mode, cap in trials
        ],
    }
    payload = {
        "batch_id": batch_id,
        "model": cfg.llm_model,
        "provider": cfg.llm_provider,
        "runs": run_data,
    }
    (folder / "experiment.json").write_text(
        json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    (folder / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    flush_batch()
    print(f"Archived {batch_id}. The prior latest-results pointer was preserved.")


if __name__ == "__main__":
    main()
