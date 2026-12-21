"""Offline-first experiment planner. Provider calls require the explicit --live flag."""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import time
from dataclasses import replace

from app.agent import SYSTEM_INSTRUCTIONS, TOOL_DEFINITIONS, run_dispatcher_agent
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
    args = parser.parse_args()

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
    print(f"Archived {batch_id}. The prior latest-results pointer was preserved.")


if __name__ == "__main__":
    main()
