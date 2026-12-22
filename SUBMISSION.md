---
title: "My AI Dispatcher Burned 2,046 of 2,048 Output Tokens Before Making a Move — How Sentry Agent Tracing Found the Real Bottleneck"
published: false
tags: sentrychallenge, ai, python, observability
---

*This is a submission for the [Sentry Agent Tracing Challenge](https://dev.to/challenges/sentry-2026-12-02/).*

## What I Built

**SIGNAL ZERO** is a deterministic railway puzzle: one single-track triangle junction (`A`, `B`, `C`), three trains (`T1: AB`, `T2: BC`, `T3: CA`), and one tool-calling AI dispatcher (`openai/gpt-oss-20b` via Groq), instrumented end-to-end with **Sentry Python Agent Tracing** (`sentry-sdk 3.1.0`) and **React + Sentry** (`@sentry/react ^11.28.0`).

At the start of the incident, every train holds one tentative booking and requests the next section held by its neighbor:
- **T1** holds `A`, requests `B` (blocked by `T2`)
- **T2** holds `B`, requests `C` (blocked by `T3`)
- **T3** holds `C`, requests `A` (blocked by `T1`)

Yielding releases **only** a tentative booking (never an occupied section) and pauses that train until another crosses. Scans always run in fixed `T1 → T2 → T3` order using discrete immutable snapshots so animation speed can never alter the outcome. Pressing **Yield T3** always clears **`T2 → T1 → T3`**.

A local enumeration of all **90 distinct 6-turn schedules** (two turns each for `T1`, `T2`, `T3` starting empty) confirmed:
- **48** schedules produced a deadlock cycle
- **42** cleared naturally without intervention
- **48 / 48** cyclic cases cleared after yielding and pausing any single train *(simulator check only — measures neither AI behavior nor real railway risk)*

## Architecture

```mermaid
flowchart LR
    UI["React + SVG Dashboard<br/>(@sentry/react, Replay)"] -->|/api/*| API["FastAPI Server<br/>(signal-zero-server)"]
    API --> SIM["Deterministic Simulator<br/>A, B, C · T1, T2, T3"]
    API --> AGT["AI Dispatcher<br/>openai/gpt-oss-20b (Groq)"]
    AGT --> TR["Sentry Python Agent Tracing<br/>gen_ai.invoke_agent → chat / execute_tool"]
    API --> REC["Rule Recovery Replay<br/>signal_zero.recovery.* (0 model calls)"]
    REC -->|source_trace_id| TR
    TR --> SC["Sentry Cloud<br/>dataset=spans"]
```

- **Strict sibling hierarchy:** Each `gen_ai.chat` span closes *before* its `gen_ai.execute_tool` sibling opens so model latency never mixes with simulator execution.
- **Trace isolation:** In `sentry-sdk 3.1.0`, top-level `start_span(..., parent_span=None)` reused an ambient `trace_id` across sequential runs. Calling `sentry_sdk.new_trace()` before each root span fixed it immediately (**34 / 34 unique trace IDs**, **32 / 34 verified live in Sentry Cloud**).
- **Separate recovery traces:** Deterministic recovery runs in its own trace linked back to the failed agent run via `signal_zero.source_trace_id`, leaving the original `model_success=False` score untouched.

## What I Expected vs. What Sentry Actually Found

I hypothesized that without a cycle graph, the dispatcher would loop calling `retry_request` against an unchanged `state_version`.

**Across 23 archived deadlock starts (`Batch 2` + `9-trial pilot` + `4-condition budget check`), I found `0` retries against unchanged state.**

Instead, Sentry traces uncovered three real failure modes:
1. **Silent reasoning-token exhaustion (`finish_reason: "length"`):** In the pilot, every truncated request spent exactly **`2,046` of `2,048` output tokens** on internal chain-of-thought reasoning (**99.90%**), leaving 2 tokens for content or tool calls. Two `cycle_aware` trials even truncated on **turn 1** *before* `inspect_junction()` ran — proving observation format alone cannot fix turn-1 reasoning blowouts.
   - [Pilot turn-1 failure trace (`e11d8acdb1`)](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) — `407 in / 2,048 out / 2,046 reasoning`, `0` tools executed, `3,247 ms`, `$0.000645`.
2. **Malformed tool name (`HTTP 400 tool_use_failed`):** Three follow-up trials failed when Groq rejected `yield_tentative<|channel|>commentary` (Harmony channel delimiter inside the tool name, even though the arguments targeted a valid train).
   - [Rejected tool-call trace (`22c2ba9e15`)](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/).
3. **Transient TLS/network drops:** Two Batch 2 runs failed with `ConnectError` / `ConnectTimeout`, captured cleanly inside `gen_ai.chat` error spans.

![Local trace mirror and matching request usage](evidence/pilot-failure.png)

## The Fix That Worked: Lowering Reasoning Effort (`medium` vs `low`)

Using standard OTel/Sentry attributes (`gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning`), I ran a **6-trial counterbalanced comparison** (`baseline` mode, fixed `max_tokens=2048`, `T1`/`T2`/`T3`, **6 / 6 traces verified live in Sentry Cloud**):

| Effort | Cleared | Express #1 / Starts | Length Truncations | Total Reasoning Tokens | Cost / Clear (USD) | Mean Trial Wall |
|---|---:|---:|---:|---:|---:|---:|
| `medium` | 1 / 3 (33.3%) | 1 / 3 | **2** (`2,046` each) | **5,331** | `$0.001889` | 4,444 ms |
| `low` | **3 / 3 (100%)** | **2 / 3** | **0** | **600** *(−88.7%)* | **`$0.000161`** *(−91.5%)* | **2,957 ms** *(−33.5%)* |

**Verified live traces:**
- [`medium` truncation (`58144808d8`)](https://js-mastery-40c.sentry.io/explore/traces/trace/58144808d82f436c961d7cbedc52e7e9/) — turn 2 `2,046 / 2,048` reasoning tokens, `length`, `$0.000764`
- [`low` clearance (`b7f8d1f24e`)](https://js-mastery-40c.sentry.io/explore/traces/trace/b7f8d1f24eba461ebc2bae405f07d94f/) — `155` reasoning tokens total, `T1 → T3 → T2` (#1), `$0.000148`
- **Honest tradeoff:** On `baseline-T2`, `low` yielded `T1` instead of `T3` ([`302ba126a1`](https://js-mastery-40c.sentry.io/explore/traces/trace/302ba126a12e445cb295e68a64137f01/)), clearing `T2` **second** (`delay=1`). `medium` cleared `T2` **first** ([`7c022ccafb`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c022ccafb1444488de4652b7ebe37d7/)).

## Deterministic Fallback Recovery (`4 / 4` Live Verified)

When a run stops with `length` without executing an action, a guarded deterministic rule (`recover_triangle`) yields the train holding the express train's requested section. Replaying all **4 eligible pilot truncation cases** with `0` extra model calls:
- **`4 / 4` (100%)** cleared all 3 trains and preserved **`express_rank = 1` (`delay = 0`)**.
- **Across all 4 archives (`export_replay.py` offline benchmark):** **`9 / 9` (100%)** archived length truncations recovered with `express_rank = 1`, `0` extra model calls, and `0.14–0.37 ms` simulator time (`Batch 2: 3/3`, `Observation pilot: 4/4`, `Effort pilot: 2/2`).
- **`4 / 4` (100%)** pilot recovery traces and **all 4 spans per trace** (`evaluate`, `validate_state`, `yield`, `verify`) plus `signal_zero.source_trace_id` linkage are **confirmed live in Sentry Cloud**:
  - `T1` `r3`: [failure `e11d8acdb1`](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) → [recovery `7c5734007a`](https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/) (yield `T2` → `T1 → T3 → T2`)
  - `T2` `r6`: [failure `8c7a9d8253`](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) → [recovery `ef8b72d839`](https://js-mastery-40c.sentry.io/explore/traces/trace/ef8b72d8397d47c48ce4763d67c96213/) (yield `T3` → `T2 → T1 → T3`)
  - `T3` `r7`: [failure `993b967fd4`](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) → [recovery `76d76e90bd`](https://js-mastery-40c.sentry.io/explore/traces/trace/76d76e90bdb349249e9915fef1729609/) (yield `T1` → `T3 → T2 → T1`)
  - `T3` `r9`: [failure `1f32723e89`](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) → [recovery `559520b971`](https://js-mastery-40c.sentry.io/explore/traces/trace/559520b971c5430ca467f933a4bcefa3/) (yield `T1` → `T3 → T2 → T1`)

![Linked rule recovery replay](evidence/rule-replay.png)

## Honest Limitations

- **Small sample sizes:** `n = 3` per effort level, `n = 3` per mode in the pilot, `n = 1` per cell in the output-budget check. Treat percentages as directional engineering evidence, not statistical proof.
- **Single provider & model:** Groq free tier (`100 RPD`, `8,000 TPM`), `openai/gpt-oss-20b` only.
- **Rule beats LLM here:** For a known 3-train triangle, yielding the priority blocker takes **`0` tokens, `$0.00`, and `0.1 ms`** with 100% priority preservation. Use Sentry to discover *when* a deterministic guard beats a reasoning model.
- **Observability gaps disclosed:** Two Batch 2 traces (`bd196d124b`, `7a102b2a0f`) remain unconfirmed in Sentry Cloud after a 2s shutdown flush. Standard `gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning` indexed cleanly on all 12 effort spans, while `gen_ai.request.max_tokens` and custom `signal_zero.assisted_success` returned `null` in flat `dataset=spans` queries (preserved in local JSON).
- **Attribution caveat:** The malformed tool name (`yield_tentative<|channel|>commentary`) is observed from Groq's error payload; the archive cannot prove whether model decoding or provider parsing introduced the suffix.

---

## 90-Second Demo Script

| Time | Screen | What to Show / Say |
|---|---|---|
| **0:00–0:15** | Tab 1 — Red Triangle | Show the 3-way deadlock (`T1→T2→T3→T1`). Press **Yield T3** and let playback clear **`T2 → T1 → T3`**. Note discrete snapshots mean speed never alters outcomes. |
| **0:15–0:35** | Tab 2 — Sentry Trace (Pilot `r3`) | Load the `T1` `cycle_aware` turn-1 failure. Point out `0` tool calls, **`2,046 / 2,048` reasoning tokens (99.9%)**, and click **Open in Sentry ↗**. |
| **0:35–0:55** | Tab 3 — Changed Tool & Tab 4 | Show `baseline` vs `edges_only` vs `cycle_aware`. Show that even `cycle_aware` truncated on turn 1 before inspection — ruling out observation-only causation. |
| **0:55–1:15** | Sentry Cloud (`effort-1797967098609092400`) | Open `58144808d8` (`medium`: `2,046` reasoning tok, `length`) side-by-side with `b7f8d1f24e` (`low`: `155` reasoning tok, cleared #1, `$0.000148`). Note `low` put `T2` #2 once. |
| **1:15–1:30** | Sentry Cloud (`7c5734007a`) | Show the 4-span recovery trace linked via `source_trace_id` to `e11d8acdb1`: `4/4` recovered, `4/4` express-first, `0` extra model calls. Close with: *"Sentry proved we needed a cheaper effort knob and a deterministic guard — not a bigger prompt."* |

## Annotated Sentry Screenshot Targets

*(Capture these 4 authenticated views from your signed-in Sentry tab before publishing — no automated capture was possible because Chrome remote debugging was disabled.)*
1. **Recovery trace (4 spans + `source_trace_id`):** https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/
2. **Original failure trace (`e11d8acdb1`):** https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/
3. **`medium`-effort truncation (`2,046` reasoning tok):** https://js-mastery-40c.sentry.io/explore/traces/trace/58144808d82f436c961d7cbedc52e7e9/
4. **`low`-effort clearance (`155` reasoning tok):** https://js-mastery-40c.sentry.io/explore/traces/trace/b7f8d1f24eba461ebc2bae405f07d94f/

Full tables: [EXPERIMENT_REPORT.md](EXPERIMENT_REPORT.md) · Setup & commands: [README.md](README.md) · Local verification notes: [evidence/VERIFICATION.md](evidence/VERIFICATION.md) · Public read-only offline replay: `frontend/dist/replay.html` (no login, no API key, no provider credits)
