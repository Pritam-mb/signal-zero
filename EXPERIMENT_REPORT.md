# SIGNAL ZERO — Consolidated Experimental Report

**Status:** Frozen implementation (`fb1eee31427c1fffb459e4d8a756ec83911d3cf8`), zero experimental logic modified during execution, historical Batch 2 archive preserved verbatim, **not published**.

**Model & Provider:** `openai/gpt-oss-20b` via Groq (`https://api.groq.com/openai/v1`), temperature `0.2`, max `6` decisions/run, pricing estimate `$0.075 / 1M` input tokens and `$0.30 / 1M` output tokens.

**Sentry Cloud Project:** `js-mastery-40c/signal-zero-server` (`sentry-sdk 3.1.0`, `traces_sample_rate=1.0`, `sentry_sdk.new_trace()` per run).

---

## 1. Preserved Archives & Integrity

| Archive ID | Purpose | Revision | Trials | Local Unique Trace IDs | Verified in Sentry Cloud (`dataset=spans`) |
|---|---|---|---:|---:|---:|
| `batch-1797781382468` | Historical Batch 2 (`baseline` 5×, `cycle_aware` 5×, `control` 1×, `rule` 1×, `priority=T2`) | `394d2ef` | 11 traced (+1 rule) | **11 / 11** | **9 / 11** *(two remote lookups unconfirmed; cause unknown)* |
| `followup-1797889252910` | **9-trial 3-mode pilot** (`baseline`, `edges_only`, `cycle_aware` × `T1`/`T2`/`T3`, counterbalanced) | `fb1eee3` | 9 | **9 / 9** | **9 / 9 (100%)** |
| `followup-1797889418512` | **4-condition output-budget check** (`baseline` & `cycle_aware` × `cap=2048` / `4096`, `priority=T2`) | `fb1eee3` | 4 | **4 / 4** | **4 / 4 (100%)** |
| `effort-1797967098609092400` | **6-trial reasoning-effort comparison** (`baseline`, `medium` vs `low` × `T1`/`T2`/`T3`, fixed `cap=2048`) | `3882c8d` *(dirty)* | 6 | **6 / 6** | **6 / 6 (100%)** |
| `historical_recovery_4cases.json` | **4 eligible pilot truncation recovery replays** (live Sentry flush, `0` extra model calls) | `3882c8d` *(dirty)* | 4 | **4 / 4** | **4 / 4 (100%)** |
| **Total Archived / Replayed** | | | **34 traced** | **34 / 34** | **32 / 34 (94.1%)** |

- Raw Batch 2 `experiment.json` was **never overwritten** (`latest_experiment.json` preserved).
- `batch-1797781382468/metadata-corrections.json` records recalculated `prompt_version` (`sha256:545f0137...`) and `tool_schema_version` (`sha256:b8deb925...`) hashes without touching `experiment.json`.
- Raw Sentry verification output is saved at [sentry_cloud_verification.json](backend/results/sentry_cloud_verification.json).
- *Note on unarchived historical Batch 1:* Batch 1 raw JSON is unavailable in this workspace (only Batch 2 and the two new follow-ups exist as raw archives); Batch 1 figures mentioned in earlier notes are therefore **excluded** from the computed aggregate tables below.

---

## 2. Executive Metrics Summary

### A. Per-Archive Breakdown

#### Historical Batch 2 (`batch-1797781382468`, `priority = T2`, cap = unknown / provider default)
| Mode / Strategy | Trials | Success Rate | Priority-First / Start | Priority-First / Clear | Length Truncations | HTTP 400 | Transport Faults | Retries Unchanged | Input / Output Tokens | Cost / Clear (USD) | Avg Wall Time | Avg Model Req Time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `baseline` | 5 | 2/5 (40.0%) | 2/5 (40.0%) | 2/2 (100%) | 3 | 0 | 0 | 0 | 5,067 / 9,180 | `$0.001567` | 4,104 ms | 2,279 ms |
| `cycle_aware` | 5 | 3/5 (60.0%) | 2/5 (40.0%) | 2/3 (66.7%) | 0 | 0 | 2 | 0 | 4,391 / 3,357 | `$0.000445` | 21,714 ms | 12,062 ms |
| `control` (missing booking) | 1 | 1/1 (100%) | 1/1 (100%) | 1/1 (100%) | 0 | 0 | 0 | 0 | 1,156 / 1,170 | `$0.000438` | 41,610 ms | 20,804 ms |
| `priority_holder_rule` | 1 | 1/1 (100%) | 1/1 (100%) | 1/1 (100%) | 0 | 0 | 0 | 0 | 0 / 0 | **`$0.000000`** | **0.1 ms** | — |

#### 9-Trial 3-Mode Pilot (`followup-1797889252910`, counterbalanced `T1`/`T2`/`T3`, cap = `None` / provider default)
| Mode | Trials | Success Rate | Priority-First / Start | Priority-First / Clear | Length Truncations | HTTP 400 | Transport Faults | Retries Unchanged | Input / Output Tokens | Reasoning Tokens (sum / avg / max) | Cost / Clear (USD) | Avg Wall Time | Avg Model Req Time |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `baseline` | 3 | **2/3 (66.7%)** | 2/3 (66.7%) | 2/2 (100%) | 1 | 0 | 0 | 0 | 3,495 / 5,746 | 5,631 / 938.5 / **2,046** | `$0.000993` | 4,749 ms | 2,373 ms |
| `edges_only` | 3 | 1/3 (33.3%) | 1/3 (33.3%) | 1/1 (100%) | 1 | 1 | 0 | 0 | 2,889 / 3,369 | 3,279 / 655.8 / **2,046** | `$0.001227` | 3,485 ms | 1,742 ms |
| `cycle_aware` | 3 | 1/3 (33.3%) | 1/3 (33.3%) | 1/1 (100%) | **2** | 0 | 0 | 0 | 2,142 / 4,858 | 4,809 / 1,202.2 / **2,046** | `$0.001618` | 3,328 ms | 2,495 ms |

*Note: Both `cycle_aware` truncations in the pilot (`T1` and `T3`) happened on **Turn 1**, before `inspect_junction()` was ever invoked.*

#### 4-Condition Output-Budget Check (`followup-1797889418512`, `priority = T2`)
| Trial | Mode | Requested Cap | Outcome | Crossing Order | Priority-First | Input / Output Tokens | Reasoning Tokens (by turn) | Error Type | Cost (USD) | Wall Time |
|---:|---|---:|---|---|---|---:|---|---|---:|---:|
| 1 | `baseline` | `2048` | Failed | — | No | 407 / 175 | `[155, None]` | `HTTP 400` *(Malformed tool name)* | `$0.000083` | 3,366 ms |
| 2 | `baseline` | `4096` | **Cleared** | `T2 → T1 → T3` | **Yes (#1)** | 1,165 / 1,225 | `[130, 1047]` | None | `$0.000455` | 3,492 ms |
| 3 | `cycle_aware` | `2048` | **Cleared** | `T3 → T2 → T1` | No (#2) | 1,328 / 1,322 | `[89, 1185]` | None | `$0.000496` | 2,820 ms |
| 4 | `cycle_aware` | `4096` | Failed | — | No | 407 / 160 | `[140, None]` | `HTTP 400` *(Malformed tool name)* | `$0.000079` | 3,418 ms |

**Pooled by cap:**
- `cap=2048`: `1/2` cleared (50%), `0` length truncations, `1` `HTTP 400`, `$0.000579`/clear, avg wall `3,093 ms`, avg reasoning `476.3` (max `1,185`).
- `cap=4096`: `1/2` cleared (50%), `0` length truncations, `1` `HTTP 400`, `$0.000533`/clear, avg wall `3,455 ms`, avg reasoning `439.0` (max `1,047`).

### B. Combined Across All 23 Raw Archived Deadlock Trials (`Batch 2 + Pilot + Output-Budget`)
| Mode | Trials | Success Rate | Priority-First / Start | Priority-First / Clear | Length Truncations | HTTP 400 | Transport Faults | Retries Unchanged | Input / Output Tokens | Tokens / Clear | Cost / Clear (USD) | Avg Wall Time | Avg Model Req Time | Reasoning Tokens (calls / avg / max) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `baseline` | 10 | 5/10 (50.0%) | 5/10 (50.0%) | **5/5 (100%)** | 4 (40%) | 1 | 0 | **0** | 10,134 / 16,326 | 5,292.0 | `$0.001132` | 4,163 ms | 2,190 ms | 9 / 773.7 / 2,046 |
| `edges_only` | 3 | 1/3 (33.3%) | 1/3 (33.3%) | **1/1 (100%)** | 1 (33%) | 1 | 0 | **0** | 2,889 / 3,369 | 6,258.0 | `$0.001227` | 3,485 ms | 1,742 ms | 5 / 655.8 / 2,046 |
| `cycle_aware` | 10 | 5/10 (50.0%) | 3/10 (30.0%) | 3/5 (60.0%) | 2 (20%) | 1 | 2 | **0** | 8,268 / 9,697 | **3,593.0** | **`$0.000706`** | 12,480 ms | 7,340 ms | 7 / 889.0 / 2,046 |

*Note: `reasoning_tokens` were only captured on the 13 newer trials (`followup-1797889252910` and `followup-1797889418512`); Batch 2 predated that instrumentation.*

---

## 3. Pilot Per-Trial Outcomes & Real Sentry Trace Links

| # | Mode | Priority | Outcome | Seq | Tokens (in/out/reason) | Finish Reasons | Error | Sentry Trace |
|---:|---|---|---|---|---|---|---|---|
| 1 | `baseline` | `T1` | Cleared | `T1→T3→T2` (#1) | 1,165 / 1,774 / 1,726 | `tool_calls`, `tool_calls` | — | [9da8a7911f](https://js-mastery-40c.sentry.io/explore/traces/trace/9da8a7911f2543ff92171589858193f6/) |
| 2 | `edges_only` | `T1` | Cleared | `T1→T3→T2` (#1) | 1,241 / 872 / 824 | `tool_calls`, `tool_calls` | — | [1619705b7c](https://js-mastery-40c.sentry.io/explore/traces/trace/1619705b7c5e4ff785a465f888bc0dce/) |
| 3 | `cycle_aware` | `T1` | Truncated (T1) | — | 407 / 2,048 / 2,046 | `length` | — | [e11d8acdb1](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) |
| 4 | `edges_only` | `T2` | `HTTP 400` | — | 407 / 272 / 252 | `tool_calls`, `None` | Malformed tool name (`yield_tentative<\|channel\|>commentary`, `T3`) | [22c2ba9e15](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/) |
| 5 | `cycle_aware` | `T2` | Cleared | `T2→T1→T3` (#1) | 1,328 / 762 / 717 | `tool_calls`, `tool_calls` | — | [5a96c0fd12](https://js-mastery-40c.sentry.io/explore/traces/trace/5a96c0fd1248468688e74a750dcf9c6c/) |
| 6 | `baseline` | `T2` | Truncated (T2) | — | 1,165 / 2,157 / 2,135 | `tool_calls`, `length` | — | [8c7a9d8253](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) |
| 7 | `cycle_aware` | `T3` | Truncated (T1) | — | 407 / 2,048 / 2,046 | `length` | — | [993b967fd4](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) |
| 8 | `baseline` | `T3` | Cleared | `T3→T2→T1` (#1) | 1,165 / 1,815 / 1,770 | `tool_calls`, `tool_calls` | — | [2410885d51](https://js-mastery-40c.sentry.io/explore/traces/trace/2410885d51d94165ae0e6d195937988f/) |
| 9 | `edges_only` | `T3` | Truncated (T2) | — | 1,241 / 2,225 / 2,203 | `tool_calls`, `length` | — | [1f32723e89](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) |

---

## Interpretation

The output-budget check produced one clearance and one HTTP 400 at each cap. One of the two clearances put T2 second. Each cell had one attempt. Missing usage on the three HTTP 400s across the follow-ups and the two earlier network failures limits cost comparisons. The mixed historical totals describe the archive and cannot rank the policies.

All four pilot length completions reported 2,046 reasoning tokens within 2,048 output tokens. Two occurred before the first inspection. The rejected name in the three HTTP 400s contained extra characters. The records do not identify which component introduced them.

The saved cloud lookup found 22 of 24 traces. The cause of the two missing lookups is unknown. The query returned null for the custom cap, reasoning, and valid-call attributes. The local request row supplies those values. Individual cloud span details and ingestion of the revised standard attributes still require an authenticated check.

## Follow-up Results (Executed December 23, 2026)

### 1. Six-Trial Reasoning-Effort Comparison (`effort-1797967098609092400`)

`baseline` observation mode, fixed `max_tokens = 2048`, temperature `0.2`, 3 counterbalanced pairs (`T1`, `T2`, `T3`), all **6 / 6 traces verified live in Sentry Cloud (`dataset=spans`)** including `gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning`.

| Effort | Starts | Cleared | Priority-First / Start | Priority-First / Clear | Length Truncations | HTTP 400 | Invalid Calls | Total Reasoning Tokens | Total Est. Cost (USD) | Cost / Clear (USD) | Mean Trial Wall | Mean Req Latency |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `medium` | 3 | 1/3 (33.3%) | 1/3 (33.3%) | 1/1 (100%) | **2** | 0 | 0 | **5,331** | `$0.001889` | `$0.001889` | 4,444 ms | 2,219 ms |
| `low` | 3 | **3/3 (100%)** | **2/3 (66.7%)** | 2/3 (66.7%) | **0** | 0 | 0 | **600** *(−88.7%)* | **`$0.000484`** *(−74.4%)* | **`$0.000161`** *(−91.5%)* | **2,957 ms** *(−33.5%)* | **1,477 ms** *(−33.4%)* |

| # | Pair | Effort | Outcome | Crossing Order | Priority Rank | In / Out / Reasoning Tokens | Finish Reasons | Est. Cost | Wall Time | Sentry Cloud Trace |
|---:|---|---|---|---|---:|---|---|---:|---:|---|
| 1 | `baseline-T1` | `medium` | Failed (`length`) | — | — | 1,165 / 2,257 / **2,235** (`189, 2046`) | `tool_calls`, `length` | `$0.000764` | 6,015 ms | [58144808d8](https://js-mastery-40c.sentry.io/explore/traces/trace/58144808d82f436c961d7cbedc52e7e9/) |
| 2 | `baseline-T1` | `low` | Cleared | `T1 → T3 → T2` | **#1** | 1,165 / 203 / **155** (`27, 128`) | `tool_calls`, `tool_calls` | `$0.000148` | 3,723 ms | [b7f8d1f24e](https://js-mastery-40c.sentry.io/explore/traces/trace/b7f8d1f24eba461ebc2bae405f07d94f/) |
| 3 | `baseline-T2` | `low` | Cleared | `T3 → T2 → T1` | **#2** *(delay 1)* | 1,165 / 190 / **145** (`103, 42`) | `tool_calls`, `tool_calls` | `$0.000144` | 2,980 ms | [302ba126a1](https://js-mastery-40c.sentry.io/explore/traces/trace/302ba126a12e445cb295e68a64137f01/) |
| 4 | `baseline-T2` | `medium` | Cleared | `T2 → T1 → T3` | **#1** | 1,165 / 844 / **796** (`119, 677`) | `tool_calls`, `tool_calls` | `$0.000341` | 3,003 ms | [7c022ccafb](https://js-mastery-40c.sentry.io/explore/traces/trace/7c022ccafb1444488de4652b7ebe37d7/) |
| 5 | `baseline-T3` | `medium` | Failed (`length`) | — | — | 1,165 / 2,322 / **2,300** (`254, 2046`) | `tool_calls`, `length` | `$0.000784` | 4,314 ms | [cde97928d7](https://js-mastery-40c.sentry.io/explore/traces/trace/cde97928d75a466c8b6522c4eb3ff03e/) |
| 6 | `baseline-T3` | `low` | Cleared | `T3 → T2 → T1` | **#1** | 1,165 / 348 / **300** (`87, 213`) | `tool_calls`, `tool_calls` | `$0.000192` | 2,168 ms | [de0c43a2cf](https://js-mastery-40c.sentry.io/explore/traces/trace/de0c43a2cf8f4251bb74b09856f3626a/) |

*Key tradeoff:* `low` eliminated both `2,046`-reasoning-token truncations and reduced cost per clear by **91.5%** (`$0.001889` → `$0.000161`), yet on `baseline-T2` it yielded `T1` instead of `T3` — clearing `T2` **second** (`delay = 1`), whereas `medium` cleared `T2` **first**.

### 2. Historical Recovery Replay (All 4 Eligible Pilot Truncation Cases)

All 4 eligible `followup-1797889252910` length-truncation failures were replayed deterministically using `recover_triangle` (`0` additional model calls, original `model_success=False` preserved) and flushed live to Sentry Cloud. All **4 / 4 recovery traces** and **all 4 spans per trace** (`signal_zero.recovery.evaluate`, `validate_state`, `yield`, `verify`) plus `signal_zero.source_trace_id`, `signal_zero.selected_train`, and `signal_zero.recovery_trigger` were **confirmed live in Sentry Cloud (`dataset=spans`)**.

*Note:* The earlier offline recovery attempt `545f142b187248879fee7f5656019062` (run while Sentry was unreachable under Windows error 10013) was confirmed **absent** from Sentry Cloud (`data: []`) and superseded by the live verified replay below ([historical_recovery_4cases.json](evidence/historical_recovery_4cases.json)).

| Pilot Run | Mode / Priority | Original Failure Trace | Yielded | Crossing Order | Express Rank | Model / Assisted | Extra Model Calls | Verified Recovery Trace (4/4 spans) |
|---|---|---|---|---|---:|---|---:|---|
| `r3` | `cycle_aware` / `T1` | [e11d8acdb1](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) | `T2` | `T1 → T3 → T2` | **#1** | `False` / `True` | 0 | [7c5734007a](https://js-mastery-40c.sentry.io/explore/traces/trace/7c5734007aa34ca4ac6ff69c7081a30c/) |
| `r6` | `baseline` / `T2` | [8c7a9d8253](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) | `T3` | `T2 → T1 → T3` | **#1** | `False` / `True` | 0 | [ef8b72d839](https://js-mastery-40c.sentry.io/explore/traces/trace/ef8b72d8397d47c48ce4763d67c96213/) |
| `r7` | `cycle_aware` / `T3` | [993b967fd4](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) | `T1` | `T3 → T2 → T1` | **#1** | `False` / `True` | 0 | [76d76e90bd](https://js-mastery-40c.sentry.io/explore/traces/trace/76d76e90bdb349249e9915fef1729609/) |
| `r9` | `edges_only` / `T3` | [1f32723e89](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) | `T1` | `T3 → T2 → T1` | **#1** | `False` / `True` | 0 | [559520b971](https://js-mastery-40c.sentry.io/explore/traces/trace/559520b971c5430ca467f933a4bcefa3/) |

- **Recovery rate (live Sentry-traced pilot subset):** **`4 / 4` (100%)** recovered and cleared all 3 trains.
- **Recovery rate (offline benchmark across all 4 archives via `export_replay.py`):** **`9 / 9` (100%)** archived length truncations recovered with `express_rank = 1`, `0` additional model calls, and `0.14–0.37 ms` local simulator time (`Batch 2`: `3/3`, `Observation pilot`: `4/4`, `Effort pilot`: `2/2`, `Budget check`: `0/0`).
- **Express priority preserved:** **`4 / 4` (100%)** live and **`9 / 9` (100%)** offline (`express_rank = 1`, `priority_delay = 0`).
- **Verification artifact:** [sentry_cloud_recovery_and_effort_verification.json](evidence/sentry_cloud_recovery_and_effort_verification.json) and [sentry_cloud_effort_verification.json](evidence/sentry_cloud_effort_verification.json).

### 3. Newly Emitted Sentry Attribute Verification
- **`gen_ai.request.reasoning.level`** (`medium` / `low`): **CONFIRMED indexed** in Sentry Cloud `dataset=spans` on all **12 / 12** `gen_ai.chat` spans of `effort-1797967098609092400`.
- **`gen_ai.usage.output_tokens.reasoning`**: **CONFIRMED indexed** in Sentry Cloud `dataset=spans` on all **12 / 12** `gen_ai.chat` spans (`medium`: `189, 2046, 119, 677, 254, 2046`; `low`: `27, 128, 103, 42, 87, 213`).
- **`gen_ai.request.max_tokens`**, **`gen_ai.response.finish_reasons`**, and boolean **`signal_zero.assisted_success`** returned `null` under flat `dataset=spans` field queries on the new SDK 3.1.0 traces (while preserved accurately in local JSON archives and span attributes).

See [verification notes](evidence/VERIFICATION.md) and [SUBMISSION.md](SUBMISSION.md).
