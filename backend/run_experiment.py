"""CLI runner for the SIGNAL ZERO 5x baseline vs 5x cycle-aware experiment."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.agent import run_full_experiment
from app.config import get_settings


def main() -> None:
    parser = argparse.ArgumentParser(description="Run SIGNAL ZERO dispatcher experiment.")
    parser.add_argument("--runs", type=int, default=5, help="Runs per variant (default: 5)")
    parser.add_argument(
        "--priority",
        choices=["T1", "T2", "T3"],
        default="T2",
        help="Priority train (default: T2)",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=25.0,
        help="Seconds to pause between runs to respect API TPM/RPM limits (default: 25)",
    )
    args = parser.parse_args()

    cfg = get_settings()
    print(f"Model: {cfg.llm_model} ({cfg.llm_provider})")
    print(f"Sentry Cloud DSN configured: {bool(cfg.sentry_dsn)}")
    print(
        f"Running {args.runs} baseline + {args.runs} cycle_aware + control + rule "
        f"(priority={args.priority}, delay={args.delay}s)..."
    )

    result = run_full_experiment(
        runs_per_variant=args.runs,
        priority_train=args.priority,
        settings=cfg,
        delay_between_runs_s=args.delay,
    )
    print(json.dumps(result["summary"], indent=2))
    print(f"Saved full results to {cfg.results_dir / 'latest_experiment.json'}")


if __name__ == "__main__":
    main()
