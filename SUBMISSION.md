---
title: "SIGNAL ZERO: I Built a 3-Train Deadlock Puzzle to Catch AI Retry Loops — Sentry Traces Found Something Worse"
published: false
tags: sentrychallenge, ai, python, observability
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02/).*

## What I Built

**SIGNAL ZERO** is a small, deterministic railway puzzle — one single-track triangle junction (`A`, `B`, `C`), three trains (`T1: AB`, `T2: BC`, `T3: CA`), and one tool-calling AI dispatcher.

At the start of the incident, every train holds one tentative booking and requests the next section held by its neighbor:
- **T1** holds `A`, requests `B` (blocked by `T2`)
- **T2** holds `B`, requests `C` (blocked by `T3`)
- **T3** holds `C`, requests `A` (blocked by `T1`)

Yielding releases **only** a tentative booking (never an occupied section) and pauses that train until another crosses. Scans always run in fixed `T1 → T2 → T3` order, using discrete immutable snapshots so animation speed can never change the outcome. Pressing **Yield T3** always clears **`T2 → T1 → T3`**.

A local enumeration of all **90 distinct 6-turn schedules** (two turns each for `T1`, `T2`, `T3` starting empty) confirmed:
- **48** schedules produced a deadlock cycle
- **42** cleared naturally without intervention
- **48 / 48** cyclic cases cleared after yielding and pausing any single train *(simulator check only — not a measure of AI behavior or real railway risk)*

## The Hypothesis

I gave one tool-calling model (`openai/gpt-oss-20b` via Groq, max **6 decisions/run**) four tools:
- `inspect_junction()`
- `retry_request(train_id)`
- `yield_tentative(train_id)`
- `wait_step()`

And a rotating priority instruction: *"Protect T2's express service where possible. Clear all three trains."*

I hypothesized that when `inspect_junction()` returned only **per-train booking results**, the agent would waste tokens retrying blocked bookings against an unchanged `state_version`.

I built a controlled A/B experiment changing **only** `inspect_junction()`'s response — keeping the model, system prompt, user prompt, tool schemas, temperature (`0.2`), 6-decision limit, and starting deadlock identical:

- **Baseline (`v1`):** per-train booking results only
- **Cycle-Aware (`v2`):** adds `deadlock_analysis` (wait-for edges, cycle trains, and summary)

```json
// Added ONLY in v2 (cycle_aware):
"deadlock_analysis": {
  "cycle_detected": true,
  "cycle_trains": ["T1", "T2", "T3"],
  "wait_for_edges": [
    { "waiting_train": "T1", "requested_section": "B", "blocking_train": "T2" },
    { "waiting_train": "T2", "requested_section": "C", "blocking_train": "T3" },
    { "waiting_train": "T3", "requested_section": "A", "blocking_train": "T1" }
  ],
  "summary": "Deadlock cycle detected: T1 -> T2 -> T3 -> T1. ..."
}
```

## Sentry Agent Tracing Setup

Both the **FastAPI backend** (`signal-zero-server`, `sentry-sdk 3.1.0`) and **React + Vite frontend** (`signal-zero-frontend`, `@sentry/react ^11.28.0`) are wired to Sentry Cloud with `traces_sample_rate=1.0` locally (`0.1` in production).

Every agent run emits a strict sibling span hierarchy:

```mermaid
flowchart TD
    A["gen_ai.invoke_agent<br/>signal_zero_dispatcher (variant)"] --> C1["gen_ai.chat<br/>openai/gpt-oss-20b (turn 1)"]
    A --> T1["gen_ai.execute_tool<br/>inspect_junction"]
    A --> C2["gen_ai.chat<br/>openai/gpt-oss-20b (turn 2)"]
    A --> T2["gen_ai.execute_tool<br/>yield_tentative"]
```

Closing `gen_ai.chat` *before* opening `gen_ai.execute_tool` keeps model latency strictly separated from simulator execution time. Each tool span records `signal_zero.state_version_before/after`, `applied_action`, `result`, `trains_completed`, `blocked_outcome`, and `retry_unchanged_state` — keeping blocked bookings marked `ok` because a blocked request is a valid business outcome, not a crash.

### Bonus Catch From Inspecting Our Own Traces
In `sentry-sdk 3.1.0`, top-level `start_span(..., parent_span=None)` reused the same ambient `trace_id` across sequential CLI runs inside one process. Inspecting the first batch caught all 11 runs grouped under one trace (`a9c9402a44eb433b99b36d7dc829e957`). Calling `sentry_sdk.new_trace()` before each root agent span fixed it immediately — yielding **11/11 unique trace IDs** in Batch 2.

---

## How the Agent Actually Performed (Real Numbers)

### Primary Clean Batch (`11/11` Unique Sentry Cloud Traces, `priority = T2`)

| Variant | Successes | Avg Priority Delay | Retries Unchanged | Avg Decisions | Total Tokens | Est. Cost (USD) | Avg Wall Time |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Baseline (per-train booking)** | 2/5 (40%) | 0.0 *(2 runs)* | **0** | 1.2 | 14,247 | `$0.003134` | 4.10s |
| **Cycle-aware (`+ deadlock_analysis`)** | 3/5 (60%) *(3/3 non-network)* | 0.33 | **0** | 1.4 | 7,748 | `$0.001336` | 21.71s* |
| **Control (missing booking)** | 1/1 (100%) | 0.0 | **0** | 2.0 | 2,326 | `$0.000438` | 41.61s* |
| **Simple rule (yield priority blocker)** | **1/1 (100%)** | **0.0** | **0** | **1.0** | **0** | **`$0.000000`** | **0.1ms** |

*\*Batch 2 saw two transient TLS/network failures on Groq (`WinError 10054` and SSL `ConnectTimeout`) captured cleanly inside `gen_ai.chat` error spans — inflating average latency on `cycle_aware` and `control`.*

### Across Both Full 5×5 Batches (`20` Deadlock Runs Total)

| Variant | Success (All Runs) | Success (No Network Error) | `finish_reason: "length"` Truncations | Retries Unchanged |
|---|---:|---:|---:|---:|
| **Baseline (`v1`)** | 3/10 (30%) | 3/10 (30%) | **6/10** | **0** |
| **Cycle-Aware (`v2`)** | 8/10 (80%) | **8/8 (100%)** | **0/10** | **0** |

*Control cleared **2/2 (100%)** via `inspect_junction()` → `retry_request(T2)` → `T2 → T1 → T3` with zero yields.*

---

## What Went Wrong (It Wasn't Retry Loops!)

Without Sentry's per-turn `gen_ai.chat` attributes, a simple pass/fail test would have shown "Baseline failed 70% of the time" — and I would have blamed retry loops.

**The real traces proved me wrong:**
1. **`0` retries against unchanged state** across all 20 deadlock runs.
2. **Silent reasoning-token blowouts (`finish_reason: "length"`):** In **6 of 10** baseline runs, `openai/gpt-oss-20b` spent **2,455–3,363 total tokens** reasoning silently, hit its 2,048-token output ceiling, emitted **zero tool calls** and **empty text**, and failed with `0/3` trains crossed.
   - Real Baseline Failure Trace: [27fc11ba54c8470da44d0e3c7c5ca2b8](https://js-mastery-40c.sentry.io/explore/traces/trace/27fc11ba54c8470da44d0e3c7c5ca2b8/) (`inspect_junction()` → `3,345` tok, `finish_reason: "length"`)
   - Real Baseline Turn-1 Truncation: [20e5cfaa88704704b6c74c93d9a79cf9](https://js-mastery-40c.sentry.io/explore/traces/trace/20e5cfaa88704704b6c74c93d9a79cf9/) (`0` tools, `2,455` tok, `finish_reason: "length"`)
3. **One malformed tool call:** Batch 1 Baseline #3 failed with Groq `HTTP 400: Tool call validation failed` after `inspect_junction()`.
4. **Two transient network faults** in Batch 2 (`cycle_aware #3` `ConnectError`, `cycle_aware #5` SSL `ConnectTimeout`):
   - Real Error Trace: [231c2385fabf461da104dc08a71fe0f5](https://js-mastery-40c.sentry.io/explore/traces/trace/231c2385fabf461da104dc08a71fe0f5/)
   - Real Timeout Trace: [bd196d124bf74d569b6943a8f7629dac](https://js-mastery-40c.sentry.io/explore/traces/trace/bd196d124bf74d569b6943a8f7629dac/)

---

## How I Fixed It

Changing **only** the observation tool response (`inspect_junction()`) to compute and return the explicit wait-for graph (`deadlock_analysis`):
- **Eliminated `finish_reason: "length"` truncations completely** (`6/10` → **`0/10`**)
- **Raised completion rate from 30% → 100%** of completed API calls (`8/8`)
- **Lowered cost per completed run** (Batch 2 successful `cycle_aware` runs averaged `$0.000420` vs `$0.000708` on truncated baseline runs!)
- **Sample Cycle-Aware Success Trace:** [487e636c471a44db914a1faf81dd61dc](https://js-mastery-40c.sentry.io/explore/traces/trace/487e636c471a44db914a1faf81dd61dc/) (`inspect_junction()` → `yield_tentative(T3)` → `T2 → T1 → T3`, `delay=0`, `2,119` tok, `$0.000337`)
- **Sample Control Success Trace:** [7a102b2a0f96406eb1e22b7cf27ac180](https://js-mastery-40c.sentry.io/explore/traces/trace/7a102b2a0f96406eb1e22b7cf27ac180/) (`inspect_junction()` → `retry_request(T2)` → `T2 → T1 → T3`, `0` yields)

### Honest Engineering Verdict
Even with `deadlock_analysis`, the LLM only respected `T2`'s express priority (`delay=0`) in **4 of 8** runs — yielding `T1` (`delay=1`) in the other half. Meanwhile, a 5-line deterministic rule (*yield the train holding the priority train's requested section*) cleared **100%** of incidents with **`0` delay**, **`0` tokens**, **`$0.000000`**, and **`0.1ms`**.

**Use Sentry Agent Tracing to know *why* an agent fails — and to prove when you don't need an agent at all.**

---

## Demo & Source Code

The interactive React + SVG dashboard includes four tabs:
1. **Red Triangle Junction** — interactive `Yield T1/T2/T3`, `Retry`, `Wait 1 Scan`, `Reset`, playback speed control, priority rotation, and clickable snapshot timeline
2. **Sentry Agent Trace** — real span waterfall highlighting `finish_reason: "length"` and unchanged-state retries, plus full JSON span attributes and `Open in Sentry ↗` links
3. **Changed Tool Response** — side-by-side `baseline` vs `cycle_aware` JSON diff
4. **Comparison Replay** — Key Findings KPIs, SVG bar charts, side-by-side Baseline vs Cycle-Aware replay, and the local 90-schedule check

*(Screenshots to attach before publishing on DEV.to — see checklist below!)*

---

## Pre-Publish Checklist (for you before clicking Publish)

1. Push this repo to GitHub (`.gitignore` already excludes `backend/.env`, `frontend/.env.local`, `.venv/`, `node_modules/`, and `dist/` — verify no API key is ever committed!).
2. Snap **4 quick screenshots** from http://127.0.0.1:5173/ and your Sentry dashboard:
   - Tab 1: **Red Triangle Junction** (showing red deadlock cycle `T1 → T2 → T3 → T1`)
   - Tab 2: **Sentry Agent Trace** waterfall (select Baseline #1 showing `TRUNCATED (finish=length)`!)
   - Tab 3: **Changed Tool Response** diff (`baseline` vs `cycle_aware` with `deadlock_analysis`)
   - Tab 4: **Comparison Replay** (charts + side-by-side Baseline vs Cycle-Aware replay) + **1 screenshot of Sentry Cloud trace `27fc11ba54c8470da44d0e3c7c5ca2b8` or `487e636c471a44db914a1faf81dd61dc`**
3. Record a 30–60s screen recording pressing **Yield T3** (`T2 → T1 → T3`) and clicking through the tabs (optional, huge bonus for judges!).
4. Paste this article into DEV.to with tag **`#sentrychallenge`**, add your GitHub repo link and screenshots, and publish before **December 27, 2026**.
