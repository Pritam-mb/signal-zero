# SIGNAL ZERO local verification

The observation pilot is the default evidence archive. The selected T1 cycle-aware request finished on turn one with length, before inspection. Its local request row contains 2,046 reasoning tokens within 2,048 output tokens, zero valid calls and an unspecified output cap. Its original event log has one frozen frame. The same-state deterministic replay yields T2 and clears T1 first. The model retains its original failed score.

## Offline checks

- All 22 test functions passed in the project's Python virtual environment, with zero skipped. The global Python pytest run encountered incompatible FastAPI/Pydantic dependencies. The project environment has no pytest runner, so each test function was executed directly there.
- Production frontend passed TypeScript compilation and Vite build.
- Dedicated Chromium exercised manual Yield T3 and reset, all three archives, the pilot failure shortcut, the edges-only preview, budget rank selection, recorded playback and scrubbing. The read-only screenshot pass blocked nonlocal requests and writes and reported zero browser errors.
- All saved historical JSON digests matched after playback, including both follow-ups, Batch 2, the latest pointer and the original cloud lookup. See [the digest list](../backend/tests/archive_digests.json).
- The small and full effort dry runs saved 3 or 6 pairs with 36 or 72 model requests maximum. Offline tests intercepted the outgoing HTTP payloads for each pair and compared them after removing only reasoning_effort. Both arms sent max_tokens=2048.
- A generic HTTP 400, stale state, occupied section, missing priority and non-cycle control cannot trigger the tested recovery. The T2 synthetic failure yielded T3 and cleared T2, T1, T3. A second recovery refused to act.

## Capture targets

Use these archived trace URLs for authenticated Sentry screenshots. Request usage below is from local records. Costs are known estimates across the trial. A rejected request can lack usage. Only the saved remote lookup has been checked here.

| Run | Sentry trace | Run time (ms) | Known input / output | Known estimated USD | Requests with usage |
|---|---|---:|---:|---:|---:|
| followup-1797889252910 / baseline / T1 / 1 | [9da8a7911f2543ff92171589858193f6](https://js-mastery-40c.sentry.io/explore/traces/trace/9da8a7911f2543ff92171589858193f6/) | 4157.31 | 1165 / 1774 | 0.00061957 | 2/2 |
| followup-1797889252910 / edges_only / T1 / 2 | [1619705b7c5e4ff785a465f888bc0dce](https://js-mastery-40c.sentry.io/explore/traces/trace/1619705b7c5e4ff785a465f888bc0dce/) | 2075.62 | 1241 / 872 | 0.00035467 | 2/2 |
| followup-1797889252910 / cycle_aware / T1 / 3 | [e11d8acdb12848eaa1c8c217d09c0807](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/) | 3246.92 | 407 / 2048 | 0.00064492 | 1/1 |
| followup-1797889252910 / edges_only / T2 / 4 | [22c2ba9e15e64eb99cd87a93b2c17148](https://js-mastery-40c.sentry.io/explore/traces/trace/22c2ba9e15e64eb99cd87a93b2c17148/) | 4234.17 | 407 / 272 | 0.00011213 | 1/2 |
| followup-1797889252910 / cycle_aware / T2 / 5 | [5a96c0fd1248468688e74a750dcf9c6c](https://js-mastery-40c.sentry.io/explore/traces/trace/5a96c0fd1248468688e74a750dcf9c6c/) | 3012.91 | 1328 / 762 | 0.00032820 | 2/2 |
| followup-1797889252910 / baseline / T2 / 6 | [8c7a9d8253e546e4b66b372d2bf18c9f](https://js-mastery-40c.sentry.io/explore/traces/trace/8c7a9d8253e546e4b66b372d2bf18c9f/) | 6533.69 | 1165 / 2157 | 0.00073447 | 2/2 |
| followup-1797889252910 / cycle_aware / T3 / 7 | [993b967fd40f4c8d9baeb6b058989b8f](https://js-mastery-40c.sentry.io/explore/traces/trace/993b967fd40f4c8d9baeb6b058989b8f/) | 3725.12 | 407 / 2048 | 0.00064492 | 1/1 |
| followup-1797889252910 / baseline / T3 / 8 | [2410885d51d94165ae0e6d195937988f](https://js-mastery-40c.sentry.io/explore/traces/trace/2410885d51d94165ae0e6d195937988f/) | 3556.94 | 1165 / 1815 | 0.00063187 | 2/2 |
| followup-1797889252910 / edges_only / T3 / 9 | [1f32723e896b44cfa0267ecf8dc13c4d](https://js-mastery-40c.sentry.io/explore/traces/trace/1f32723e896b44cfa0267ecf8dc13c4d/) | 4144.50 | 1241 / 2225 | 0.00076057 | 2/2 |
| followup-1797889418512 / baseline / T2 / 1 | [36635d2dce6e4507a0611efb6cc43415](https://js-mastery-40c.sentry.io/explore/traces/trace/36635d2dce6e4507a0611efb6cc43415/) | 3365.73 | 407 / 175 | 0.00008302 | 1/2 |
| followup-1797889418512 / baseline / T2 / 2 | [35eacfb59a2d45a1ae7a71e7a4cb9db9](https://js-mastery-40c.sentry.io/explore/traces/trace/35eacfb59a2d45a1ae7a71e7a4cb9db9/) | 3492.26 | 1165 / 1225 | 0.00045487 | 2/2 |
| followup-1797889418512 / cycle_aware / T2 / 3 | [3a0406f4b6f249a789f586e791ae9015](https://js-mastery-40c.sentry.io/explore/traces/trace/3a0406f4b6f249a789f586e791ae9015/) | 2820.07 | 1328 / 1322 | 0.00049620 | 2/2 |
| followup-1797889418512 / cycle_aware / T2 / 4 | [67cf3e912f044967b64e8b559a4ed5a7](https://js-mastery-40c.sentry.io/explore/traces/trace/67cf3e912f044967b64e8b559a4ed5a7/) | 3418.26 | 407 / 160 | 0.00007852 | 1/2 |

For the failure screenshot use pilot trial 3. For a working inspection and yield use pilot trial 5. Pilot trial 4 shows the rejected tool name. Budget trial 3 shows T2 crossing second. Capture the individual chat attributes as well as the query view. The saved query returned null for custom reasoning, cap and valid-call fields. Individual authenticated span inspection and verification of newly emitted attributes remain open.

## Deliverables

[Failure and usage](pilot-failure.png), [rule replay](rule-replay.png), [budget comparison](budget-comparison.png). These are local dashboard captures. Authenticated Sentry Cloud screenshots and a publicly accessible demo URL or finished video remain open. The old mixed-mode aggregate cannot establish a policy ranking.

Changed backend modules include agent, tracing, simulator, main, export_replay, and plan_experiment. Frontend changes cover archive selection, comparison, request inspection, playback, observation preview, token-budget bar, and standalone read-only replay (`frontend/public/replay.html`). README, UI_OVERVIEW, SUBMISSION, and EXPERIMENT_REPORT are updated and committed at `dbf84f1`.

## December 23 historical attempt (superseded below)

An earlier run failed to reach Groq (Windows network error 10051) and Sentry Cloud (Windows error 10013). Its local-only recovery record ([recovery-67d761f77c274616944349fcfb5329d4.json](recovery-67d761f77c274616944349fcfb5329d4.json), trace `545f142b187248879fee7f5656019062`, `29.10 ms` end-to-end with SDK setup / `12.57 ms` root span) was subsequently confirmed **absent** from Sentry Cloud (`data: []`) and is **superseded** by the live-verified results below.

## December 23 live verification (commit `dbf84f1`, current truth)

- **Live reasoning-effort pilot (`effort-1797967098609092400`, baseline, fixed `max_tokens=2048`):** Complete (6/6 traces verified in Sentry Cloud).
  - `medium`: **1/3 cleared**, **1/3 express-first**, `2` length truncations (`2,046` reasoning tokens each), `5,331` total reasoning tokens, `$0.001889` / clear.
  - `low`: **3/3 cleared**, **2/3 express-first** (`T2` crossed #2 once), `0` length truncations, `600` total reasoning tokens, `$0.000161` / clear.
  - `gen_ai.request.reasoning.level` and `gen_ai.usage.output_tokens.reasoning` match local usage on all **12/12** `gen_ai.chat` spans in Sentry Cloud ([sentry_cloud_effort_verification.json](sentry_cloud_effort_verification.json)). The optional `cycle_aware` effort extension remains open.
- **Live historical recovery traces (`historical_recovery_4cases.json`):** All **4/4** eligible pilot truncations (`r3`, `r6`, `r7`, `r9`) replayed with `0` extra model calls, `model_success=False` preserved, `express_rank=1`, and **4/4** traces with all 4 spans (`evaluate`, `validate_state`, `yield`, `verify`) plus `signal_zero.source_trace_id` confirmed live in Sentry Cloud ([sentry_cloud_recovery_and_effort_verification.json](sentry_cloud_recovery_and_effort_verification.json)).
- **Offline historical recovery benchmark (`frontend/public/replay.html`):** **9/9** archived truncations recovered locally with express first and `0` additional model calls (`Batch 2`: 3/3, `Observation pilot`: 4/4, `Effort pilot`: 2/2, `Budget check`: 0/0).
- **Regression & browser checks:** **26/26** backend tests passed in `backend/.venv`, production frontend built with zero TypeScript errors (`tsc -b && node replay/build.mjs && vite build`), and standalone replay (`frontend/public/replay.html`) verified offline in Chromium (all 6 walkthrough steps, play/pause, all 4 archives, zero page errors, local requests only).

Five production dashboard captures are available as **local evidence**. Authenticated Sentry UI captures remain outstanding.

1. [Failed dispatcher waterfall](local-captures/01-failed-waterfall.png)
2. [Local request usage](local-captures/02-local-usage.png)
3. [Provider HTTP 400](local-captures/03-http-400.png)
4. [Executed yield](local-captures/04-executed-yield.png)
5. [Incident summary and four recovery spans](local-captures/05-linked-rule-replay.png)

## Still open before submission
1. **Authenticated Sentry Cloud screenshots** (4 target URLs listed in [SUBMISSION.md](../SUBMISSION.md)).
2. **Publicly accessible demo URL or finished video** (host `frontend/dist/` so `/replay.html` is reachable signed out, and/or record the 90s demo video using the script in [SUBMISSION.md](../SUBMISSION.md)).
