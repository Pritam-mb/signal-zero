---
title: "My AI Railway Dispatcher Burned 2,048 Output Tokens and Never Inspected the Tracks"
published: false
tags: sentrychallenge, devchallenge, ai, python
cover_image: evidence/cover-signal-zero.png
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02)*

## What I Built

Three trains were deadlocked. I opened Sentry expecting to catch my AI dispatcher stubbornly retrying the same blocked track over and over.

Instead, the trace ended after **one** model call. Zero retries. Zero inspections. The dispatcher hadn't even looked at the junction.

I built **SIGNAL ZERO** — a deterministic single-track triangle railway simulator where **one AI dispatcher** (`openai/gpt-oss-20b` via Groq) has **two jobs**:
1. **Clear all three trains.**
2. **Get the express train through first.**

**The setup:**
- **T1** holds a tentative booking for **A** and needs **B** (`A → B`).
- **T2** holds a tentative booking for **B** and needs **C** (`B → C`).
- **T3** holds a tentative booking for **C** and needs **A** (`C → A`).

If **T1** is the express, which train has to yield? **T2** — releasing **B** lets **T1** cross immediately, and with a fixed `T1 → T2 → T3` scan order, all three clear **`T1 → T3 → T2`**. Yielding any *other* train also clears the junction, **but costs the express its #1 spot**.

That single distinction ended up changing how I scored the agent, how I traced it, and how I decided when to hand control back to deterministic code.

*Who it's for:* Engineers building tool-calling or reasoning agents who rely on pass/fail evals — and want to see what **Sentry Agent Tracing** reveals *inside* a frozen failure.

*(Simulator sanity check: enumerating all **90** distinct 6-turn schedules starting empty yields **48** cycles and **42** natural clearances; pausing any single train after releasing its tentative booking clears **48/48** cyclic cases. That verifies the simulator only — not AI behavior or real railway risk.)*

---

## Demo

- **90-second video walkthrough:** `[REPLACE_WITH_DEMO_VIDEO_URL]` *(shows manual `Yield T3 → T2 → T1 → T3`, the turn-1 failure trace, `medium` vs `low` effort in Sentry Cloud, and the linked 4-span recovery trace)*
- **Offline read-only replay (no login, no API key, no credits):** `frontend/dist/replay.html` *(host `frontend/dist/` on GitHub Pages/Vercel/Netlify and link `[REPLACE_WITH_PUBLIC_REPLAY_URL]`)* — includes a 6-step interactive incident walkthrough (`Detect → Investigate → Diagnose → Explain → Recover → Verify`), failure classification, token-budget bars, and recorded railway playback across all four archives.

---

## Code

**GitHub repository:** https://github.com/Pritam-mb/signal-zero

- `backend/` — FastAPI server, deterministic triangle simulator (`A, B, C`), `sentry-sdk 3.1.0` GenAI tracing, Groq tool-calling dispatcher, guarded rule recovery, offline replay exporter, and **26 passing tests** (`test_simulator.py`, `test_experiment_instrumentation.py`, `test_final_study.py`, `test_public_replay.py`).
- `frontend/` — React + TypeScript + 2D SVG dispatch board (`@sentry/react ^11.28.0`), span waterfall, observation diff, side-by-side comparison replay, and standalone offline `replay.html`.
- `evidence/` — Local dashboard captures, charts, historical recovery replays, and raw Sentry Cloud verification JSONs.

---

## How I Traced My Agent with Sentry

![SIGNAL ZERO architecture and Sentry trace hierarchy](evidence/architecture.png)

Both the FastAPI backend (`signal-zero-server`, **`sentry-sdk 3.1.0`**) and the React + Vite dashboard (`signal-zero-frontend`, **`@sentry/react ^11.28.0`**) stream traces to Sentry Cloud with `traces_sample_rate=1.0` in development (`0.1` in production).

The dispatcher has **up to six decisions** and four validated tools:
- `inspect_junction()` — read current state (3 experimental modes: `baseline`, `edges_only`, `cycle_aware`).
- `retry_request(train_id)` — attempt next section (blocked booking is a **valid business outcome**, span stays `status: "ok"`).
- `yield_tentative(train_id)` — release only a tentative booking (never an occupied section), pause until another train crosses.
- `wait_step()` — run one fixed `T1 → T2 → T3` scan without yielding.

**Three deliberate tracing choices made the failures unambiguous:**
1. **Isolated root trace per run:** In `sentry-sdk 3.1.0`, top-level `start_span(..., parent_span=None)` reused an ambient `trace_id` across sequential runs in one process. Calling `sentry_sdk.new_trace()` before each `gen_ai.invoke_agent` gave every single run its own trace (**34/34 unique trace IDs**; **32/34 verified live in Sentry Cloud**).
2. **Strict sibling spans:** Each `gen_ai.chat` span closes *before* its `gen_ai.execute_tool` sibling starts — keeping model latency completely separate from simulator runtime.
3. **Standard GenAI + state-version attributes:** Each model span records `gen_ai.request.model`, `gen_ai.request.reasoning.level`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.usage.output_tokens.reasoning` *(tracked as a subset of output tokens, never double-counted)*, `gen_ai.response.finish_reasons`, and elapsed ms. Each tool span records `signal_zero.state_version_before` and `after`, `applied_action`, `result`, `blocked_outcome`, and `retry_unchanged_state`.

Those attributes separate three failures that look **identical** on a frozen railway diagram:
- A valid tool ran and the booking was still blocked (`status: "ok"`).
- The provider rejected the tool call (`HTTP 400`).
- The model stopped before issuing *any* usable action (`finish_reason: "length"`).

---

## What the Traces Showed

### 1. How the Agent Performed — The Missing Tool Call

Across my first **23 archived deadlock trials** (`Batch 2`, the `9-trial` counterbalanced observation pilot, and the `4-condition` output-budget check), I found **`0` retries against unchanged state**. My original hypothesis was completely wrong.

Instead, in the observation pilot, **4 of 9** runs ended with `finish_reason: "length"`. Two of them — including this `cycle_aware` `T1` run — stopped on **turn 1**, *before* calling `inspect_junction()` ([trace `e11d8acdb1`](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/)):

| Metric (`followup-1797889252910` / `cycle_aware` / `T1` / `#3`) | Observed Value |
|---|---:|
| Elapsed time | `3.247 s` |
| Input tokens | `407` |
| Output tokens | `2,048` |
| **Of those, reasoning tokens** | **`2,046` (99.90%)** |
| Estimated model cost (`$0.075/1M` in, `$0.30/1M` out) | `$0.000645` |
| Valid tool calls / executed inspections | **`0`** |

I had built **three** versions of `inspect_junction()` — raw bookings (`baseline`), wait-for edges (`edges_only`), and full cycle explanation (`cycle_aware`). **I could rewrite the cycle explanation all day and it would never reach a turn-1 truncation.**

*(All 4 pilot length truncations hit exactly `2,046` reasoning tokens within `2,048` output tokens — leaving just 2 tokens for visible output or tool calls. Note: the original pilot left the output cap unspecified, so `2,048` reflects provider behavior.)*

### 2. What Went Wrong Beyond Truncation

- **Clearance ≠ Service Quality:** In the 4-condition output-budget check (`cap=2048` vs `4096`, `n=1`/cell, inconclusive on truncation), one `cycle_aware` run at `cap=2048` cleared all three trains — **but put express `T2` second** ([`3a0406f4b6`](https://js-mastery-40c.sentry.io/explore/traces/trace/3a0406f4b6f249a789f586e791ae9015/)). A dashboard showing only `CLEARED` would have hidden that failure.
- **Provider Tool Rejection (`HTTP 400`):** Across the follow-ups, three trials failed when Groq rejected `yield_tentative<|channel|>commentary` (`tool_use_failed`), even though the arguments targeted a valid train ([`22c2ba9e15`](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/)).
- **Transient Transport Faults:** Two Batch 2 `cycle_aware` runs hit `ConnectError [WinError 10054]` and SSL `ConnectTimeout`, captured cleanly on `gen_ai.chat` error spans.

### 3. How I Fixed It — Two Changes That Actually Mattered

#### Fix A: Lowering Reasoning Effort (`medium` vs `low`)
I ran a **6-trial counterbalanced pilot** (`effort-1797967098609092400`, `baseline` mode, identical explicit **`max_tokens=2048`** cap, `T1`/`T2`/`T3`). I verified the outgoing payloads differed *only* in `reasoning_effort`, and confirmed both `gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning` live on **all `12 / 12` `gen_ai.chat` spans** in Sentry Cloud.

![Medium vs low reasoning effort comparison](evidence/effort-comparison.png)

| Outcome (`n = 3` starts per setting, `max_tokens = 2048`) | `medium` | `low` | Change |
|---|---:|---:|---|
| Junction cleared | 1 / 3 (33.3%) | **3 / 3 (100%)** | +66.7 pp |
| Express first (#1) | 1 / 3 (33.3%) | **2 / 3 (66.7%)** | *(`T2` crossed #2 once)* |
| `finish_reason: "length"` truncations | **2** (`2,046` each) | **0** | Eliminated |
| Total reasoning tokens (6 requests) | **5,331** | **600** | **−88.7% (8.9× fewer)** |
| Mean trial wall time | `4,444 ms` | **`2,957 ms`** | **−33.5%** |
| Est. model cost per clearance | `$0.001889` | **`$0.000161`** | **−91.5% (11.7× cheaper)** |

**The most informative `low` run was the one that missed the express:** on `baseline-T2`, `low` yielded `T1` instead of `T3` ([`302ba126a1`](https://js-mastery-40c.sentry.io/explore/traces/trace/302ba126a12e445cb295e68a64137f01/)), clearing **`T3 → T2 → T1`** (`delay=1`). `medium` cleared `T2` first ([`7c022ccafb`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c022ccafb1444488de4652b7ebe37d7/)). Small sample size (`n=3`/setting) means treat this as sharp pilot evidence, not a universal law — and cost per clearance is sensitive to pass rate.

#### Fix B: Guarded Deterministic Fallback (Separate Linked Trace)
When the dispatcher stops on `length` with zero valid actions, a guarded fallback (`recover_triangle`) checks the exact trigger, `state_version`, express priority, and tentative booking status before acting. Generic `HTTP 400`, stale states, occupied sections, and non-cyclic controls are all **refused**.

- **Original model score stays `Failed`.** Recovery emits its **own** 4-span Sentry trace (`evaluate → validate_state → yield → verify`) linked back via `signal_zero.source_trace_id`.
- **Offline benchmark across all 4 archives:** **`9 / 9` (100%)** archived truncations recovered with `express_rank = 1`, `0` extra model calls, and `0.14–0.37 ms` simulator runtime (`Batch 2: 3/3`, `Observation pilot: 4/4`, `Effort pilot: 2/2`).
- **Live Sentry Cloud-verified pilot recoveries (`4 / 4`, all 4 spans each + `source_trace_id`):**
  - `T1` (`r3`): [failure `e11d8acdb1`](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) → [recovery `7c5734007a`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/) (yield `T2` → `T1 → T3 → T2`)
  - `T2` (`r6`): [failure `8c7a9d8253`](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) → [recovery `ef8b72d839`](https://js-mastery-40c.sentry.io/explore/traces/trace/ef8b72d8397d47c48ce4763d67c96213/) (yield `T3` → `T2 → T1 → T3`)
  - `T3` (`r7`): [failure `993b967fd4`](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) → [recovery `76d76e90bd`](https://js-mastery-40c.sentry.io/explore/traces/trace/76d76e90bdb349249e9915fef1729609/) (yield `T1` → `T3 → T2 → T1`)
  - `T3` (`r9`): [failure `1f32723e89`](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) → [recovery `559520b971`](https://js-mastery-40c.sentry.io/explore/traces/trace/559520b971c5430ca467f933a4bcefa3/) (yield `T1` → `T3 → T2 → T1`)

---

## Traces and Screenshots

### 1. Local Dashboard & Trace Mirror Captures (Real Archived Runs)

**Turn-1 `length` truncation (`T1`, `cycle_aware`, `2,046 / 2,048` reasoning tokens = `99.90%`, `0` tools executed):**
![Turn-1 truncated waterfall and local request record](evidence/pilot-failure.png)

**Working sibling tool sequence (`T2`, `cycle_aware`, `inspect_junction` → `yield_tentative(T3)` → `T2 → T1 → T3`, `3.013 s`, `$0.000328`):**
![Executed sibling spans and crossing timeline](evidence/local-captures/04-executed-yield.png)

**Provider `HTTP 400` malformed tool name (`yield_tentative<|channel|>commentary` — usage marked `Unknown`, never `0`):**
![HTTP 400 malformed tool name waterfall](evidence/local-captures/03-http-400.png)

**Output-budget check (`cap=2048` vs `4096`) showing `T2` clearing #2 on `cycle_aware cap=2048`:**
![Output budget comparison table](evidence/budget-comparison.png)

**Deterministic rule recovery summary (local 4-span SDK replay capture; live cloud-verified trace is `7c5734007a`):**
![Incident summary and four recovery spans](evidence/local-captures/05-linked-rule-replay.png)

### 2. Authenticated Sentry Cloud Screenshots *(insert from your signed-in Sentry tab before publishing)*

1. **`[INSERT SCREENSHOT]` Turn-1 failure (`e11d8acdb1`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/ *(shows `gen_ai.invoke_agent` + `gen_ai.chat` ending in `length` before any tool span; the 2,046 reasoning count for this older pilot run comes from its matching local usage record)*
2. **`[INSERT SCREENSHOT]` `medium` truncation with live reasoning attribute (`58144808d8`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/58144808d82f436c961d7cbedc52e7e9/ *(shows `gen_ai.request.reasoning.level=medium` and `gen_ai.usage.output_tokens.reasoning=2046` on the cloud span)*
3. **`[INSERT SCREENSHOT]` `low` clearance with live reasoning attribute (`b7f8d1f24e`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/b7f8d1f24eba461ebc2bae405f07d94f/ *(shows `gen_ai.request.reasoning.level=low` and `gen_ai.usage.output_tokens.reasoning=27 / 128`)*
4. **`[INSERT SCREENSHOT]` Linked 4-span recovery trace (`7c5734007a`)** — https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/ *(shows `evaluate → validate_state → yield → verify` linked back to `e11d8acdb1` via `signal_zero.source_trace_id`)*

---

## Bonus

- **Broken tool calls caught & hardened:** Groq rejected `yield_tentative<|channel|>commentary` (`HTTP 400 tool_use_failed`). The dispatcher now validates exact tool names and required arguments strictly before execution — it never guesses or auto-corrects a malformed call. Rejected requests with missing usage are explicitly marked **unknown** instead of silently contributing `$0.00` to averages. *(Note: the logs cannot prove whether decoding or provider parsing injected the suffix.)*
- **`sentry-sdk 3.1.0` gotcha caught by reading our own traces:** Sequential CLI runs shared one ambient `trace_id` under `start_span(..., parent_span=None)` until adding `sentry_sdk.new_trace()` before each root span — turning 11 merged runs into **34/34 cleanly isolated traces**.
- **Sentry `dataset=spans` indexing insight:** Standard keys (`gen_ai.request.reasoning.level`, `gen_ai.usage.output_tokens.reasoning`) indexed on **12/12** cloud spans, whereas custom flat keys (`signal_zero.requested_output_cap`, `signal_zero.assisted_success`) and `gen_ai.request.max_tokens` came back `null` in Discover flat queries — confirming why matching semantic conventions matters.
- **Honest limitations:** Small sample sizes (`n=3`/effort, `n=3`/mode pilot, `n=1`/cell budget check), single provider/model (`openai/gpt-oss-20b` on Groq free tier), 2 unconfirmed Batch 2 traces (`bd196d124b`, `7a102b2a0f`), and an earlier offline recovery attempt (`545f142b...`) confirmed absent in cloud and superseded by `7c5734007a`.

If I only ever had to dispatch this 3-train triangle, I'd use the 5-line rule (`0` tokens, `$0.00`, `0.1 ms`, 100% express-first). **Sentry Agent Tracing didn't just fix my agent — it showed me the exact moment to stop paying a reasoning model to think and hand control back to deterministic code.**

The first metric I wanted to count was retries. The metric I wish I'd checked first was **how often the dispatcher ever got to inspect the tracks.**
