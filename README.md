![SIGNAL ZERO — Sentry Agent Tracing Challenge](evidence/cover-signal-zero.png)

# SIGNAL ZERO

**One junction, three trains, one AI dispatcher — traced end-to-end with Sentry Agent Tracing.**

> *I built a 3-train railway deadlock puzzle expecting to catch my AI dispatcher retrying blocked actions over and over. Instead, Sentry traces revealed **0 retries** — and caught **2,046 / 2,048 output tokens (99.90%)** silently burned on reasoning before the dispatcher ever inspected the tracks.*

[![Demo Video](https://img.shields.io/badge/Demo%20Video-Watch%20on%20YouTube-red?logo=youtube)](https://youtu.be/X4EpLD0UAXE)
[![Sentry Challenge](https://img.shields.io/badge/DEV.to-Sentry%20Agent%20Tracing%20Challenge-6C5FC7)](https://dev.to/challenges/sentry-2026-12-02)
[![Tests](https://img.shields.io/badge/Backend%20Tests-26%20passing-brightgreen)](#-testing--verification)

---

## Demo

- **Full narrated walkthrough (4m 33s, 1080p):** [https://youtu.be/X4EpLD0UAXE](https://youtu.be/X4EpLD0UAXE)
- **DEV.to submission post:** [SUBMISSION.md](SUBMISSION.md) *(embedded video, full tables, and all 19 screenshots)*
- **Standalone offline read-only replay (no login, no API key, no credits):** `frontend/dist/replay.html` — includes a 6-step guided walkthrough (`Detect → Investigate → Diagnose → Explain → Recover → Verify`), automatic incident classification, token-budget bars, recorded railway playback, and the **9 / 9** historical recovery benchmark.

---

## What It Is & What Problem It Solves

**SIGNAL ZERO** is a deterministic single-track triangle railway simulator (`A`, `B`, `C`) with three deadlocked trains:

- **T1** holds tentative booking **A**, requests **B** (`A → B`).
- **T2** holds tentative booking **B**, requests **C** (`B → C`).
- **T3** holds tentative booking **C**, requests **A** (`C → A`).

One AI dispatcher (`openai/gpt-oss-20b` via Groq, temperature `0.2`, up to `6` decisions/run) has **two jobs**: **clear all three trains**, and **get the express train through first**. For example, if **T2** is express, yielding **T3** clears **`T2 → T1 → T3`** (`delay = 0`); yielding another train also clears the junction, **but costs the express #1 priority**.

**Why it matters:** Pass/fail evals treat every frozen failure identically. Pairing a deterministic simulator with **Sentry Agent Tracing** separates three lookalike failures down to the exact span:
1. A valid tool ran and the booking stayed blocked (`status: "ok"`).
2. The provider rejected a malformed tool call (`HTTP 400 tool_use_failed`).
3. The model stopped before issuing *any* usable action (`finish_reason: "length"`).

| Deadlocked Triangle (`Junction` Tab) | Cleared `T2 → T1 → T3` After `Yield T3` |
|---|---|
| ![Junction tab showing deadlock triangle](evidence/site-tabs/01-junction-deadlock.png) | ![Junction tab cleared T2 -> T1 -> T3](evidence/site-tabs/02-junction-cleared.png) |

---

## Key Findings (From Real Traces)

| Discovery | Evidence |
|---|---|
| **0 retries against unchanged state** | Across the first **23** archived deadlock trials (`Batch 2`, `9`-trial pilot, `4`-condition budget check). Original hypothesis disproven. |
| **99.90% silent reasoning exhaustion** | All **4 / 4** observation-pilot length truncations burned **`2,046 / 2,048`** output tokens on reasoning; **2** truncated on turn 1 before calling `inspect_junction()` ([`e11d8acdb1`](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/)). |
| **`medium` vs `low` reasoning effort (`cap=2048`)** | **`low`** cleared **3 / 3** vs **1 / 3** (`medium`), eliminated both truncations (**0** vs **2**), cut reasoning tokens **−88.7%** (`600` vs `5,331`), wall time **−33.5%** (`2,957 ms` vs `4,444 ms`), and cost/clear **−91.5%** (`$0.000161` vs `$0.001889`). **Honest tradeoff:** on `baseline-T2`, `low` yielded `T1` instead of `T3` — clearing express `T2` **second** (`delay = 1`). |
| **Guarded deterministic fallback** | On `length` + `0` valid actions, `recover_triangle` validates state version, express priority, and tentative booking before yielding — preserving `model_success=False` and emitting a **separate 4-span linked trace** (`evaluate → validate_state → yield → verify`). Recovered **`9 / 9`** offline (`0.14–0.37 ms`, `0` extra model calls) and **`4 / 4`** live-verified in Sentry Cloud. |
| **Malformed provider tool calls (`HTTP 400`)** | 3 follow-up trials failed when Groq rejected `yield_tentative<\|channel\|>commentary`. Strict pre-dispatch validation now refuses malformed calls; missing usage is marked **Unknown** instead of `$0.00`. |
| **`sentry-sdk 3.1.0` & indexing insights** | Added `sentry_sdk.new_trace()` before each root span to prevent ambient `trace_id` reuse (**34 / 34** unique traces). Standard keys (`gen_ai.request.reasoning.level`, `gen_ai.usage.output_tokens.reasoning`) indexed on **12 / 12** cloud spans, whereas custom flat keys returned `null` in Discover flat queries. |

![Medium vs low reasoning effort comparison](evidence/effort-comparison.png)

---

## Architecture & Sentry Trace Hierarchy

![SIGNAL ZERO architecture diagram](evidence/architecture.png)

- **`backend/`** — FastAPI server (`signal-zero-server`, **`sentry-sdk 3.1.0`**), deterministic triangle simulator, strict sibling GenAI spans (`gen_ai.invoke_agent` → `gen_ai.chat`, then `gen_ai.execute_tool`), state-version tracking, guarded `recover_triangle` recovery, offline replay exporter (`export_replay.py`), and **26 passing tests**.
- **`frontend/`** — React + TypeScript + 2D SVG dashboard (`signal-zero-frontend`, **`@sentry/react ^11.28.0`**) with unified left-rail navigation (`Junction`, `Trace waterfall`, `Tool diff`, `Comparison`), command palette (`⌘K`), live archive switching, and self-contained offline `replay.html`.

| Trace Waterfall (`2,046 / 2,048` Reasoning) | Tool Response Diff (`Baseline` vs `Cycle-aware`) |
|---|---|
| ![Trace waterfall tab showing turn-1 truncation](evidence/site-tabs/03-trace-waterfall-failure.png) | ![Tool diff tab](evidence/site-tabs/04-tool-diff.png) |

| Authenticated Sentry Cloud: `medium` (`58144808d8`) | Authenticated Sentry Cloud: `low` (`b7f8d1f24e`) |
|---|---|
| ![Sentry Cloud medium effort trace](evidence/sentry-cloud/02-sentry-medium-58144808d8.png) | ![Sentry Cloud low effort trace](evidence/sentry-cloud/03-sentry-low-b7f8d1f24e.png) |

| Linked 4-Span Recovery Trace (`7c5734007a`) | Offline Replay Walkthrough (`6 Verify`) |
|---|---|
| ![Sentry Cloud 4-span recovery trace](evidence/sentry-cloud/04-sentry-recovery-7c5734007a.png) | ![Standalone offline replay walkthrough](evidence/site-tabs/06-replay-walkthrough.png) |

---

## Quick Start

### 1. Backend (FastAPI + Sentry Tracing)

```powershell
cd backend
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8010
```

> Configure credentials in `backend/.env` (gitignored). Supports `LLM_API_KEY`, `OPENAI_API_KEY`, or `MODELSCOPE_API_KEY` (OpenAI-compatible endpoint). If `SENTRY_DSN` is empty, spans are still captured locally with exact Sentry GenAI attributes so the trace waterfall works immediately.

### 2. Frontend (React + SVG Dashboard)

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` (dashboard) or `http://localhost:5173/replay.html` (offline read-only incident replay).

### 3. Build Production Bundle & Refresh Offline Replay Snapshot

```powershell
$env:PYTHONPATH = "backend"
.\backend\.venv\Scripts\python.exe backend\export_replay.py
cd frontend
npm run build
```

Outputs `frontend/dist/` including self-contained `frontend/dist/replay.html` (zero login, zero API key, zero provider credits).

### 4. Testing & Verification

```powershell
$env:PYTHONPATH = "backend"
.\backend\.venv\Scripts\python.exe -m unittest discover -s backend\tests -p "test_*.py"
```

Covers all **26 tests** across:
- `test_simulator.py` — `Yield T3 → T2 → T1 → T3`, never releases occupied sections, control clears without yield, exact 90-schedule check (**48** cyclic, **42** naturally clear, **48 / 48** cleared by pausing/yielding any single train; simulator check only).
- `test_experiment_instrumentation.py` — trace isolation, sibling spans, state-version attributes, observation modes.
- `test_final_study.py` — reasoning-effort & recovery guards (`recover_triangle` refuses stale/occupied/non-cyclic/HTTP 400 states).
- `test_public_replay.py` — archive SHA-256 integrity and offline replay bundle verification.

### 5. Run a Live Experiment

```powershell
.\backend\.venv\Scripts\python.exe backend\run_experiment.py --runs 5 --priority T2
```

---

## Preserved Archives (`34 / 34` Unique Traces · `32 / 34` Verified Live)

Batch 2 (`latest_experiment.json`) was never overwritten. All evidence is archived under `backend/results/` and `evidence/`:

| Archive / File | Description | Unique Traces | Verified in Sentry Cloud |
|---|---|---:|---:|
| `batch-1797781382468` | Batch 2 (`5× baseline`, `5× cycle_aware`, `control`, `rule`, `priority=T2`) | 11 / 11 (+1 rule) | 9 / 11 *(2 unconfirmed)* |
| `followup-1797889252910` | 9-trial 3-mode pilot (`baseline`, `edges_only`, `cycle_aware` × `T1`/`T2`/`T3`) | 9 / 9 | **9 / 9 (100%)** |
| `followup-1797889418512` | 4-condition output-budget check (`cap=2048` vs `4096`, `priority=T2`) | 4 / 4 | **4 / 4 (100%)** |
| `effort-1797967098609092400` | 6-trial reasoning-effort pilot (`medium` vs `low`, `cap=2048`) | 6 / 6 | **6 / 6 (100%)** |
| `evidence/historical_recovery_4cases.json` | 4 eligible pilot truncations recovered with linked 4-span traces (`0` extra calls) | 4 / 4 | **4 / 4 (100%)** |

---

## Honest Limitations

- Small pilot sample sizes (`n=3`/effort, `n=3`/mode pilot, `n=1`/cell budget check) — treat results as sharp diagnostic evidence, not universal benchmarks.
- Single model/provider (`openai/gpt-oss-20b` via Groq).
- Two Batch 2 remote cloud lookups (`bd196d124b`, `7a102b2a0f`) remain unconfirmed; raw Batch 1 JSON is unavailable in this workspace and excluded from tables.
- An earlier offline recovery attempt (`545f142b...`) was confirmed absent in Sentry Cloud and superseded by the 4 live-verified traces (`7c5734007a`, `ef8b72d839`, `76d76e90bd`, `559520b971`).

---

## Documentation Index

- **[SUBMISSION.md](SUBMISSION.md)** — Official DEV.to `#sentrychallenge` post (with embedded YouTube demo & all 19 raw GitHub screenshots).
- **[EXPERIMENT_REPORT.md](EXPERIMENT_REPORT.md)** — Full statistical breakdown, per-trial tables, and Sentry trace links.
- **[evidence/VERIFICATION.md](evidence/VERIFICATION.md)** — Live Sentry Cloud verification notes and audit log.
- **`evidence/site-tabs/`** — Full set of website tab & offline replay screenshots.
- **`evidence/sentry-cloud/`** — Authenticated Sentry Cloud waterfall & Agents screenshots.
