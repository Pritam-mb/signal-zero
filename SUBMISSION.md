---
title: "My AI Railway Dispatcher Burned 2,048 Output Tokens and Never Inspected the Tracks"
published: false
tags: sentrychallenge, devchallenge, ai, python
cover_image: https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/cover-signal-zero.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

## What I Built

Three trains were deadlocked. I opened Sentry expecting to catch my AI dispatcher stubbornly retrying the same blocked section over and over.

Instead, the trace ended after **one** model call. Zero retries. Zero inspections. The dispatcher hadn't even looked at the junction.

I built **SIGNAL ZERO** — a deterministic single-track triangle railway simulator where **one AI dispatcher** (`openai/gpt-oss-20b` via Groq, temperature `0.2`, up to `6` decisions/run) has **two jobs**:

1. **Clear all three trains.**
2. **Get the express train through first.**

**The puzzle setup:**
- **T1** holds a tentative booking for **A** and requests **B** (`A → B`).
- **T2** holds a tentative booking for **B** and requests **C** (`B → C`).
- **T3** holds a tentative booking for **C** and requests **A** (`C → A`).

If **T2** is the express, pressing **Yield T3** releases **C**, pauses **T3** until another train crosses, and with a fixed `T1 → T2 → T3` scan order, all three clear **`T2 → T1 → T3`** (`delay = 0`). Yielding any *other* train also clears the junction — **but costs the express its #1 spot**.

![SIGNAL ZERO Junction tab showing the deadlocked red triangle](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/01-junction-deadlock.png)
*Live Junction tab: all three trains hold one tentative booking and wait on the next in a closed cycle (`T1 → T2 → T3 → T1`), with express priority rotation, 90-schedule check (`48 / 90` cyclic), and fixed-step playback.*

![SIGNAL ZERO Junction tab after pressing Yield T3 showing Cleared 3/3](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/02-junction-cleared.png)
*After clicking **Yield T3**: `T2` crosses first (`CROSSED #1`, `Delay: 0 crossing(s)`), then `T1` (`#2`), then `T3` (`#3`). Fixed simulation steps guarantee animation speed can never alter the outcome.*

**What problem this solves:** Pass/fail evals treat every stuck agent the same — they can't tell whether the model retried a blocked action, hit a malformed provider tool call, or burned its entire output budget reasoning before its first tool call. **SIGNAL ZERO** pairs a deterministic simulator with **Sentry Agent Tracing** so every failure mode, priority mistake, token cost, and deterministic recovery is traceable down to the exact span.

*Who it's for:* Engineers building tool-calling or reasoning agents who want to diagnose frozen failures, separate clearance from service quality, and decide with data when to hand control back to deterministic code.

*(Simulator sanity check: enumerating all **90** distinct 6-turn schedules starting empty produces **48** cyclic deadlocks and **42** natural clearances; pausing any one train after releasing its tentative booking clears **48 / 48** cyclic cases. This verifies the simulator only — not AI behavior or real railway probability.)*

---

## Demo

Watch the full narrated walkthrough (**4m 33s, 1080p**) directly in this post:

{% embed https://www.youtube.com/watch?v=X4EpLD0UAXE %}

The video walks live through **Yield T3 → `T2 → T1 → T3`**, opens the turn-1 `2,046`-token truncation waterfall, zooms into all **5** authenticated Sentry Cloud screenshots, explains the `medium` vs `low` effort comparison, runs the **6-step standalone incident replay**, and compares `Tool diff` and `Comparison` across archived runs.

- **Standalone offline read-only replay (no login, no API key, no credits):** `frontend/dist/replay.html` *(in the repo — includes the 6-step guided walkthrough `Detect → Investigate → Diagnose → Explain → Recover → Verify`, automatic incident classification, token-budget bars, recorded railway playback, and the **9 / 9** historical recovery benchmark across all four archives).*

---

## Code

**GitHub repository:** https://github.com/Pritam-mb/signal-zero

- `backend/` — FastAPI API, deterministic triangle simulator (`A, B, C`), `sentry-sdk 3.1.0` GenAI tracing, Groq tool-calling dispatcher, guarded rule recovery (`recover_triangle`), offline replay exporter (`export_replay.py`), and **26 / 26 passing tests** (`test_simulator.py`, `test_experiment_instrumentation.py`, `test_final_study.py`, `test_public_replay.py`).
- `frontend/` — React + TypeScript + 2D SVG dispatch board (`@sentry/react ^11.28.0`), unified left-rail interlocking UI (`Junction`, `Trace waterfall`, `Tool diff`, `Comparison`), command palette (`⌘K`), live `Sentry DSN configured` indicator, and standalone offline `replay.html`. Production build passes cleanly with zero TypeScript errors.
- `evidence/` — Full website tab captures (`site-tabs/`), custom diagrams and charts, authenticated Sentry Cloud screenshots (`sentry-cloud/`), historical recovery JSONs, raw Sentry query verifications, and `signal-zero-demo.mp4`.

---

## How I Traced My Agent with Sentry

![SIGNAL ZERO architecture and Sentry trace hierarchy](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/architecture.png)

Both the FastAPI backend (`signal-zero-server`, **`sentry-sdk 3.1.0`**) and the React + Vite frontend (`signal-zero-frontend`, **`@sentry/react ^11.28.0`**) report to Sentry Cloud (`traces_sample_rate=1.0` in development, `0.1` in production).

The dispatcher has **up to 6 decisions** per run and 4 validated tools:
- `inspect_junction()` — read current junction state (3 experimental modes: `baseline`, `edges_only`, `cycle_aware`).
- `retry_request(train_id)` — attempt the next section (**blocked booking is a valid business outcome**, span stays `status: "ok"`).
- `yield_tentative(train_id)` — release only a tentative booking (never an occupied section), pause until another train crosses.
- `wait_step()` — execute one fixed `T1 → T2 → T3` scan without yielding.

**Three tracing choices made failures impossible to confuse:**
1. **Isolated root trace per run:** In `sentry-sdk 3.1.0`, top-level `start_span(..., parent_span=None)` reused an ambient `trace_id` across sequential runs in one process. Calling `sentry_sdk.new_trace()` before each `gen_ai.invoke_agent` isolated every run (**34 / 34 unique trace IDs**; **32 / 34 verified live in Sentry Cloud**).
2. **Strict sibling spans:** Each `gen_ai.chat` span closes *before* its `gen_ai.execute_tool` sibling starts, keeping LLM latency separate from simulator execution (`~0.1–0.7 ms`).
3. **Standard GenAI + state-version attributes:**
   - Model spans: `gen_ai.request.model`, `gen_ai.request.reasoning.level`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.output_tokens.reasoning` *(subset of output tokens — never double-counted)*, `gen_ai.response.finish_reasons`, and elapsed ms.
   - Tool spans: `signal_zero.state_version_before` / `after`, `applied_action`, `result`, `blocked_outcome`, and `retry_unchanged_state`.

That cleanly separates three states that look **identical** on a frozen railway diagram:
- A valid tool ran and the booking stayed blocked (`status: "ok"`).
- The provider rejected the tool call (`HTTP 400`).
- The model stopped before issuing *any* usable action (`finish_reason: "length"`).

---

## What the Traces Showed

### 1. Preserved Experimental Archives (`34` Traced Runs, `32 / 34` Verified Live)

| Archive | Purpose | Traced Runs | Unique IDs | Verified in Sentry Cloud |
|---|---|---:|---:|---:|
| `batch-1797781382468` | Historical Batch 2 (`baseline` 5×, `cycle_aware` 5×, `control` 1×, `rule` 1×, `priority=T2`) | 11 (+1 rule) | 11 / 11 | 9 / 11 *(2 unconfirmed)* |
| `followup-1797889252910` | **9-trial 3-mode pilot** (`baseline`, `edges_only`, `cycle_aware` × `T1`/`T2`/`T3`) | 9 | 9 / 9 | **9 / 9 (100%)** |
| `followup-1797889418512` | **4-condition output-budget check** (`cap=2048` vs `4096`, `priority=T2`) | 4 | 4 / 4 | **4 / 4 (100%)** |
| `effort-1797967098609092400` | **6-trial reasoning-effort comparison** (`medium` vs `low` × `T1`/`T2`/`T3`, `cap=2048`) | 6 | 6 / 6 | **6 / 6 (100%)** |
| `historical_recovery_4cases.json` | **4 pilot truncation recoveries** (separate linked traces, `0` extra model calls) | 4 | 4 / 4 | **4 / 4 (100%)** |
| **Total** | | **34 traced** | **34 / 34** | **32 / 34 (94.1%)** |

*(Historical `Batch 2` was never overwritten. Pricing estimate across all runs: `$0.075 / 1M` input tokens, `$0.30 / 1M` output tokens.)*

### 2. The Real Twist — Zero Retries, Silent Reasoning Exhaustion

Across the first **23 raw archived deadlock trials** (`Batch 2 + pilot + budget check`), I recorded **`0` retries against unchanged state**. My original hypothesis was completely wrong.

Instead, in the 9-trial observation pilot, **4 / 9** runs ended with `finish_reason: "length"` — and **every single one** burned **`2,046` reasoning tokens inside `2,048` output tokens (`99.90%`)**, leaving just 2 tokens for visible output or tool calls. Two of them — both `cycle_aware` (`T1` and `T3`) — truncated on **turn 1**, *before* calling `inspect_junction()`!

| Turn-1 Failure (`followup-1797889252910` / `cycle_aware` / `T1` / `#3`) | Value |
|---|---:|
| Elapsed time | `3.247 s` |
| Input tokens | `407` |
| Output tokens | `2,048` |
| **Of those, reasoning tokens** | **`2,046` (99.90%)** |
| Remaining visible / tool tokens | `2` |
| Estimated model cost | `$0.000645` |
| Executed inspections / valid tool calls | **`0`** |

I had built three careful observation payloads (`baseline`, `edges_only`, `cycle_aware`). **I could rewrite the cycle explanation all day and it would never reach a turn-1 truncation.**

*(All 9 pilot outcomes: `baseline` 2/3 cleared, `edges_only` 1/3 cleared + 1 `HTTP 400`, `cycle_aware` 1/3 cleared + 2 turn-1 truncations. Note: the original pilot left output cap unspecified, so `2,048` reflects provider behavior.)*

### 3. What Else Went Wrong

- **Clearance ≠ Service Quality:** In the 4-condition output-budget check (`cap=2048` vs `4096`, `n=1`/cell, inconclusive on truncation), `cycle_aware cap=2048` cleared all three trains — **but put express `T2` second** (`T3 → T2 → T1`, [`3a0406f4b6`](https://js-mastery-40c.sentry.io/explore/traces/trace/3a0406f4b6f249a789f586e791ae9015/)). A pass/fail `CLEARED` badge would have hidden that failure.
- **Provider Tool Rejection (`HTTP 400`):** Across the follow-ups, **3 trials** failed when Groq rejected `yield_tentative<|channel|>commentary` (`tool_use_failed`, e.g., [`22c2ba9e15`](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/)).
- **Transient Transport Faults:** Two Batch 2 `cycle_aware` runs hit `ConnectError [WinError 10054]` and SSL `ConnectTimeout`, recorded cleanly on `gen_ai.chat` error spans.

### 4. How I Fixed It — Two Changes That Actually Worked

#### Fix A: Lowering Reasoning Effort (`medium` vs `low`)
I ran a **6-trial counterbalanced pilot** (`effort-1797967098609092400`, `baseline` mode, identical explicit **`max_tokens = 2048`**, rotating `T1`, `T2`, `T3`). Outgoing request payloads differed *only* in `reasoning_effort`, and Sentry Cloud indexed **both** `gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning` on **12 / 12 `gen_ai.chat` spans**.

![Medium vs low reasoning effort 3-panel comparison chart](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/effort-comparison.png)

| Outcome (`n = 3` starts per setting, `max_tokens = 2048`) | `medium` | `low` | Change |
|---|---:|---:|---|
| Junction cleared | 1 / 3 (33.3%) | **3 / 3 (100%)** | +66.7 pp |
| Express first (#1) | 1 / 3 (33.3%) | **2 / 3 (66.7%)** | *(`T2` crossed #2 once)* |
| `finish_reason: "length"` truncations | **2** (`2,046` each) | **0** | Eliminated |
| Total reasoning tokens (6 requests) | **5,331** | **600** | **−88.7% (8.9× fewer)** |
| Mean trial wall time | `4,444 ms` | **`2,957 ms`** | **−33.5%** |
| Est. model cost per clearance | `$0.001889` | **`$0.000161`** | **−91.5% (11.7× cheaper)** |

**The most instructive `low` run was the one that missed priority:** on `baseline-T2`, `low` yielded `T1` instead of `T3` ([`302ba126a1`](https://js-mastery-40c.sentry.io/explore/traces/trace/302ba126a12e445cb295e68a64137f01/)), clearing **`T3 → T2 → T1`** (`delay = 1`), while `medium` cleared `T2` first ([`7c022ccafb`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c022ccafb1444488de4652b7ebe37d7/)).

#### Fix B: Guarded Deterministic Fallback (Separate Linked Trace)
When the dispatcher stops on `length` with zero valid actions, `recover_triangle` validates the exact trigger, `state_version`, express priority, and tentative booking status before acting. Generic `HTTP 400`, stale states, occupied sections, and non-cyclic controls are all **refused**.

- **Original model score stays `Failed`.** Recovery emits its **own** 4-span Sentry trace (`evaluate → validate_state → yield → verify`) linked via `signal_zero.source_trace_id`.
- **Offline benchmark across all 4 archives:** **`9 / 9` (100%)** archived truncations recovered with `express_rank = 1`, `0` extra model calls, and **`0.14–0.37 ms`** local simulator time (`Batch 2: 3/3`, `Observation pilot: 4/4`, `Effort pilot: 2/2`).
- **Live Sentry Cloud-verified pilot recoveries (`4 / 4`, all 4 spans each + `source_trace_id`):**
  - `r3` (`cycle_aware` / `T1`): [failure `e11d8acdb1`](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) → [recovery `7c5734007a`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/) (yield `T2` → `T1 → T3 → T2`)
  - `r6` (`baseline` / `T2`): [failure `8c7a9d8253`](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) → [recovery `ef8b72d839`](https://js-mastery-40c.sentry.io/explore/traces/trace/ef8b72d8397d47c48ce4763d67c96213/) (yield `T3` → `T2 → T1 → T3`)
  - `r7` (`cycle_aware` / `T3`): [failure `993b967fd4`](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) → [recovery `76d76e90bd`](https://js-mastery-40c.sentry.io/explore/traces/trace/76d76e90bdb349249e9915fef1729609/) (yield `T1` → `T3 → T2 → T1`)
  - `r9` (`edges_only` / `T3`): [failure `1f32723e89`](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) → [recovery `559520b971`](https://js-mastery-40c.sentry.io/explore/traces/trace/559520b971c5430ca467f933a4bcefa3/) (yield `T1` → `T3 → T2 → T1`)

---

## Traces and Screenshots

### A. Authenticated Sentry Cloud Screenshots

**1. Turn-1 truncated failure (`e11d8acdb1`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/
*Shows `gen_ai.invoke_agent` + `gen_ai.chat` (`3.25s`, `407 in + 2K out = 2.4K total`) ending with zero tool spans. The exact `2,046` reasoning-token count for this older pilot run comes from its matching local request record.*
![Sentry Cloud turn-1 truncated failure trace e11d8acdb1](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/sentry-cloud/01-sentry-failure-e11d8acdb1.png)

**2. `medium` reasoning-effort truncation (`58144808d8`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/58144808d82f436c961d7cbedc52e7e9/
*Shows `Reasoning Level: medium`, `758 in + 2K out = 2.8K total`, `4.01s`, and the `inspect_junction` input JSON before stopping without a yield. Exact `gen_ai.usage.output_tokens.reasoning = 2046` confirmed via Sentry `dataset=spans` query.*
![Sentry Cloud medium effort trace 58144808d8](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/sentry-cloud/02-sentry-medium-58144808d8.png)

**3. `low` reasoning-effort clearance (`b7f8d1f24e`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/b7f8d1f24eba461ebc2bae405f07d94f/
*Shows `Reasoning Level: low`, `758 in + 156 out = 914 total`, `1.75s (26% faster)`, and both `inspect_junction` + `yield_tentative` sibling spans. Exact `gen_ai.usage.output_tokens.reasoning = 128` (turn 2; `27` turn 1) confirmed via Sentry `dataset=spans` query.*
![Sentry Cloud low effort trace b7f8d1f24e](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/sentry-cloud/03-sentry-low-b7f8d1f24e.png)

**4. Linked 4-span deterministic recovery trace (`7c5734007a`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/
*Shows all 4 recovery spans (`evaluate`, `validate_state`, `yield`, `verify` — `2.70ms` total). Linkage `signal_zero.source_trace_id = e11d8acdb12848eaa1c8c217d09c0807` confirmed via Sentry `dataset=spans` query.*
![Sentry Cloud 4-span recovery trace 7c5734007a](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/sentry-cloud/04-sentry-recovery-7c5734007a.png)

**5. Sentry Agents Conversation view**
*Shows `Clearing trains to protect T2 express` (`sz-edges_only-deadlock_triangle-pT2-r1-7f05c6`) with `inspect_junction` and `yield_tentative` tool badges. (Cropped to the SIGNAL ZERO row; top KPI charts reflect Sentry's `All Projects / 24H` view.)*
![Sentry Cloud Agents view showing SIGNAL ZERO conversation](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/sentry-cloud/05-sentry-agents-clean.png)

### B. Interactive Website Tabs & Read-Only Replay

**Trace waterfall tab — Turn-1 `length` truncation (`2,046 / 2,048` = `99.90%` reasoning bar):**
![SIGNAL ZERO Trace waterfall tab showing turn-1 truncation](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/03-trace-waterfall-failure.png)

**Tool diff tab — Controlled `inspect_junction()` experiment (`Baseline / v1` vs `Cycle-aware / v2`):**
![SIGNAL ZERO Tool diff tab comparing baseline and cycle-aware JSON](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/04-tool-diff.png)

**Comparison tab — Reasoning effort archive (`medium` vs `low`, `4/6` cleared, peak output bars):**
![SIGNAL ZERO Comparison tab showing reasoning effort runs](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/05-comparison-effort.png)

**Comparison tab — Observation pilot archive (all 3 modes, `length`, and `HTTP 400` outcomes):**
![SIGNAL ZERO Comparison tab showing 9-trial observation pilot](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/05b-comparison-pilot.png)

**Standalone offline replay (`replay.html`) — 6-step guided walkthrough (`6 Verify`):**
![Standalone offline replay walkthrough at step 6 Verify](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/06-replay-walkthrough.png)

**Standalone offline replay (`replay.html`) — Incident classification & `9 / 9` historical recovery benchmark:**
![Standalone offline replay incident classification and 9/9 recovery benchmark](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/site-tabs/07-replay-benchmark.png)

### C. Additional Evidence Captures

**Working sibling spans (`T2`, `cycle_aware`, `inspect_junction → yield_tentative(T3)` → `T2 → T1 → T3`, `3.013 s`, `$0.000328`):**
![Working sibling tool spans and crossing timeline](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/local-captures/04-executed-yield.png)

**Provider `HTTP 400` malformed tool name (`yield_tentative<|channel|>commentary` — usage marked `Unknown`, never `$0.00`):**
![HTTP 400 malformed tool name trace mirror](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/local-captures/03-http-400.png)

**Output-budget check (`cap=2048` vs `4096`) catching `T2` crossing `#2` on `cycle_aware cap=2048`:**
![Output budget check comparison table](https://raw.githubusercontent.com/Pritam-mb/signal-zero/main/evidence/budget-comparison.png)

---

## Bonus

- **Broken tool calls caught & hardened:** Groq rejected `yield_tentative<|channel|>commentary` (`HTTP 400 tool_use_failed`). The dispatcher now validates exact tool names and arguments strictly before execution — it never guesses or auto-corrects a malformed call. Rejected requests with missing usage are marked **Unknown** instead of silently averaging in `$0.00`. *(Logs cannot prove whether decoding or provider parsing appended the extra tokens.)*
- **`sentry-sdk 3.1.0` ambient trace gotcha:** Sequential runs inside one process reused a single `trace_id` under `start_span(..., parent_span=None)` until adding `sentry_sdk.new_trace()` before each root span — turning merged runs into **34 / 34 cleanly isolated traces**.
- **Sentry `dataset=spans` indexing insight:** Standard keys (`gen_ai.request.reasoning.level`, `gen_ai.usage.output_tokens.reasoning`) indexed on **12 / 12** cloud spans, whereas custom flat keys (`signal_zero.requested_output_cap`, `signal_zero.assisted_success`) and `gen_ai.request.max_tokens` returned `null` in flat Discover queries — reinforcing why semantic conventions matter.
- **Honest limitations:** Small sample sizes (`n=3`/effort, `n=3`/mode pilot, `n=1`/cell budget check), single model/provider (`openai/gpt-oss-20b` on Groq), 2 unconfirmed Batch 2 cloud lookups (`bd196d124b`, `7a102b2a0f`), an earlier offline recovery attempt (`545f142b...`) confirmed absent in cloud and superseded by `7c5734007a`, and raw Batch 1 JSON unavailable in this workspace (excluded from tables).

If I only ever had to dispatch this 3-train triangle, I'd use the 5-line rule (`0` tokens, `$0.00`, `0.1 ms`, 100% express-first). **Sentry Agent Tracing didn't just improve my agent — it showed me the exact moment to lower reasoning effort and the exact moment to hand control back to deterministic code.**

The first metric I wanted to count was retries. The metric I wish I'd checked first was **how often the dispatcher ever got to inspect the tracks.**
