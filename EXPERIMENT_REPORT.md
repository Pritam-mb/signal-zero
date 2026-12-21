# SIGNAL ZERO — Consolidated Experimental Report

**Status:** Frozen implementation (`fb1eee31427c1fffb459e4d8a756ec83911d3cf8`), zero experimental logic modified during execution, historical Batch 2 archive preserved verbatim, **not published**.

**Model & Provider:** `openai/gpt-oss-20b` via Groq (`https://api.groq.com/openai/v1`), temperature `0.2`, max `6` decisions/run, pricing estimate `$0.075 / 1M` input tokens and `$0.30 / 1M` output tokens.

**Sentry Cloud Project:** `js-mastery-40c/signal-zero-server` (`sentry-sdk 3.1.0`, `traces_sample_rate=1.0`, `sentry_sdk.new_trace()` per run).

---

## 1. Preserved Archives & Integrity

| Archive ID | Purpose | Revision | Trials | Local Unique Trace IDs | Verified in Sentry Cloud (`dataset=spans`) |
|---|---|---|---:|---:|---:|
| `batch-1797781382468` | Historical Batch 2 (`baseline` 5×, `cycle_aware` 5×, `control` 1×, `rule` 1×, `priority=T2`) | `394d2ef` | 11 traced (+1 rule) | **11 / 11** | **9 / 11** *(last 2 dropped on 2s shutdown flush)* |
| `followup-1797889252910` | **9-trial 3-mode pilot** (`baseline`, `edges_only`, `cycle_aware` × `T1`/`T2`/`T3`, counterbalanced) | `fb1eee3` | 9 | **9 / 9** | **9 / 9 (100%)** |
| `followup-1797889418512` | **4-condition output-budget check** (`baseline` & `cycle_aware` × `cap=2048` / `4096`, `priority=T2`) | `fb1eee3` | 4 | **4 / 4** | **4 / 4 (100%)** |
| **Total Archived** | | | **24 traced** | **24 / 24** | **22 / 24 (91.7%)** |

- Raw Batch 2 `experiment.json` was **never overwritten** (`latest_experiment.json` preserved).
- `batch-1797781382468/metadata-corrections.json` records recalculated `prompt_version` (`sha256:545f0137...`) and `tool_schema_version` (`sha256:b8deb925...`) hashes without touching `experiment.json`.
- Raw Sentry verification output is saved at [sentry_cloud_verification.json](file:///c:/Users/PRITAM/sentry/backend/results/sentry_cloud_verification.json).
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
| 1 | `baseline` | `2048` | Failed | — | No | 407 / 175 | `[155, None]` | `HTTP 400` *(Harmony token leak)* | `$0.000083` | 3,366 ms |
| 2 | `baseline` | `4096` | **Cleared** | `T2 → T1 → T3` | **Yes (#1)** | 1,165 / 1,225 | `[130, 1047]` | None | `$0.000455` | 3,492 ms |
| 3 | `cycle_aware` | `2048` | **Cleared** | `T3 → T2 → T1` | No (#2) | 1,328 / 1,322 | `[89, 1185]` | None | `$0.000496` | 2,820 ms |
| 4 | `cycle_aware` | `4096` | Failed | — | No | 407 / 160 | `[140, None]` | `HTTP 400` *(Harmony token leak)* | `$0.000079` | 3,418 ms |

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
| 4 | `edges_only` | `T2` | `HTTP 400` | — | 407 / 272 / 252 | `tool_calls`, `None` | Harmony token leak (`yield_tentative<\|channel\|>commentary`, `T3`) | [22c2ba9e15](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/) |
| 5 | `cycle_aware` | `T2` | Cleared | `T2→T1→T3` (#1) | 1,328 / 762 / 717 | `tool_calls`, `tool_calls` | — | [5a96c0fd12](https://js-mastery-40c.sentry.io/explore/traces/trace/5a96c0fd1248468688e74a750dcf9c6c/) |
| 6 | `baseline` | `T2` | Truncated (T2) | — | 1,165 / 2,157 / 2,135 | `tool_calls`, `length` | — | [8c7a9d8253](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) |
| 7 | `cycle_aware` | `T3` | Truncated (T1) | — | 407 / 2,048 / 2,046 | `length` | — | [993b967fd4](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) |
| 8 | `baseline` | `T3` | Cleared | `T3→T2→T1` (#1) | 1,165 / 1,815 / 1,770 | `tool_calls`, `tool_calls` | — | [2410885d51](https://js-mastery-40c.sentry.io/explore/traces/trace/2410885d51d94165ae0e6d195937988f/) |
| 9 | `edges_only` | `T3` | Truncated (T2) | — | 1,241 / 2,225 / 2,203 | `tool_calls`, `length` | — | [1f32723e89](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) |

---

## 4. Output-Budget Sensitivity Assessment

- **Inconclusive at `n = 1` per cell**, and **zero length truncations occurred at either `cap=2048` or `cap=4096`** in this 4-trial batch.
- However, the **9-trial pilot** (with `cap=None`) provides direct mechanistic evidence: **every single `finish_reason: "length"` truncation across the pilot hit exactly `2,048` output tokens with `2,046` internal `reasoning_tokens` (99.9%)**, leaving only `2` tokens for visible content or tool calls.
- Because both cleared runs in the budget check only needed `1,047`–`1,185` reasoning tokens on turn 2, we **cannot** claim that `cap=4096` prevents rare reasoning loops without a much larger sample (and two of the four budget-check trials were disrupted by Groq `HTTP 400` Harmony token leaks before finishing).

---

## 5. Sentry Cloud Verification Findings

Queried directly against `organizations/js-mastery-40c/events/?dataset=spans&project=4512634570735696` (per-trace `trace:<id>`):
- **Confirmed present:** `9/11` Batch 2, **`9/9` Pilot**, **`4/4` Output-Budget** (`22/24` total).
- **Verified populated in Sentry Cloud spans:** `span.op` (`gen_ai.invoke_agent`, `gen_ai.chat`, `gen_ai.execute_tool`, `http.client`), `gen_ai.request.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens`, `gen_ai.response.finish_reasons`, `error.type` (`RuntimeError` / `ConnectError`).
- **Two real observability gaps uncovered:**
  1. **Shutdown flush loss:** The last 2 Batch 2 traces (`bd196d124b` and `7a102b2a0f`) are **missing** in Sentry Cloud despite existing locally — matching the 2-second SDK shutdown flush warning under transient SSL instability.
  2. **Custom `signal_zero.*` attributes returned `null` in Discover `dataset=spans`:** Although `signal_zero.requested_output_cap` (`2048`/`4096`), `signal_zero.reasoning_tokens`, and `signal_zero.valid_tool_call_count` are accurately recorded in local archived JSON, querying those custom flat keys in `dataset=spans` returned `null` (whereas standard `gen_ai.*` keys indexed cleanly). Using standard OTel/Sentry keys (`gen_ai.request.max_tokens`, `gen_ai.usage.output_tokens.reasoning`) in a future version would make them directly queryable in Sentry Explore.

---

## 6. Key Discoveries & Limitations

### Unexpected Discoveries
1. **Zero retry loops (`0 / 23` trials):** The original hypothesis (repeated `retry_request` against unchanged state) never occurred. Every failure came from one of three distinct mechanisms:
   - **Reasoning-budget truncation (`7 / 23`):** `2,046 / 2,048` output tokens consumed by internal chain-of-thought.
   - **Harmony special-token leak (`3 / 13` newer trials + likely Batch 1 `#3`):** `openai/gpt-oss-20b` emitted `yield_tentative<|channel|>commentary` as the JSON tool name, triggering Groq `HTTP 400 tool_use_failed`.
   - **Transient transport/TLS faults (`2 / 23`):** `ConnectError [WinError 10054]` and SSL `ConnectTimeout` during Batch 2.
2. **Turn-1 truncation disproves observation-only causation:** In the pilot, `cycle_aware` truncated twice on **turn 1** *before* ever calling `inspect_junction()`. Thus, observation format **cannot** prevent turn-1 reasoning blowouts.
3. **Where richer observations *did* help:** On successful runs, `edges_only` (`824` reasoning tok) and `cycle_aware` (`717` reasoning tok) cut turn-2 reasoning tokens roughly **in half** compared to `baseline` (`1,726`–`1,770` reasoning tok) in the pilot — driving `cycle_aware`'s lower **cost per cleared run (`$0.000706` vs `$0.001132` baseline across all 23 trials)**.
4. **Priority-holder rule dominates:** Yielding the train holding the priority train's requested section achieved **100% completion, `100%` priority-first, `0` tokens, `$0.00`, `0.1 ms`**.

### Limitations
- Small sample sizes (`n = 3` per mode in pilot, `n = 1` per cell in output-budget check, `n = 10` combined for `baseline`/`cycle_aware`).
- Single provider (`groq` free tier: `100 RPD`, `8,000 TPM`) and single reasoning model (`openai/gpt-oss-20b`).
- Batch 1 raw records are unavailable locally and excluded from computed tables.
- Batch 2 lacks `reasoning_tokens` and `requested_output_cap` fields because it ran prior to commit `fb1eee3`.
- **Groq quota remaining after all runs:** Check before any further live runs (pilot + output-budget used `25` requests total from `63` remaining → ~`38` RPD remaining).
- **Dashboard note:** Automated changes did NOT overwrite `latest_experiment.json`; the UI's Tab 2 & Tab 4 continue displaying preserved Batch 2 (`batch-1797781382468`) as designed.
