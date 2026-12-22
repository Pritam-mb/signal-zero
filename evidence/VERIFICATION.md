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

[Failure and usage](pilot-failure.png), [rule replay](rule-replay.png), [budget comparison](budget-comparison.png). These are local dashboard captures. Live effort trials, private Sentry screenshots, an actual run recording and signed-out demo verification are pending. The old mixed-mode aggregate cannot establish a policy ranking.

Changed backend modules include agent, tracing, simulator, main and plan_experiment. Frontend changes cover archive selection, comparison, request inspection, playback and observation preview. README, UI_OVERVIEW, SUBMISSION and EXPERIMENT_REPORT now identify the pilot evidence. The implementation is in the working tree based on 3882c8d. The saved plans include source hashes.

## December 23 recovery and quota check

Groq model metadata lookup failed before receiving a response (Windows network error 10051). No effort trial started. Medium and low effort metrics are pending. The CLI writes metrics_by_effort after each completed start, including per-run and per-request timing, known estimated cost, and usage coverage.

The T1 pilot failure was replayed once with the configured Sentry SDK and an independent root trace. [Local SDK record](recovery-67d761f77c274616944349fcfb5329d4.json). Evaluation, validation, yield and verification have separate span IDs. State version advanced from 1 to 6. T2 yielded and T1 crossed first. The original model score remains failed. End-to-end replay elapsed time was 29.10 ms, including SDK setup around the root span. The local root span measured 12.57 ms.

The SDK attempted delivery and returned from flush. Remote ingestion is unverified. The Sentry host was unreachable from the execution environment (Windows error 10013), and no Sentry read token was configured. Look up [the separate recovery trace](https://js-mastery-40c.sentry.io/explore/traces/trace/545f142b187248879fee7f5656019062/) after ingestion. Its source_trace_id points to [the pilot failure](https://js-mastery-40c.sentry.io/explore/traces/trace/e11d8acdb12848eaa1c8c217d09c0807/).

Five production dashboard captures are available as **local evidence**. The recovery view renders the saved SDK replay, and the dispatcher views render the archived real pilot runs. Private Sentry UI captures remain outstanding.

1. [Failed dispatcher waterfall](local-captures/01-failed-waterfall.png)
2. [Local request usage](local-captures/02-local-usage.png)
3. [Provider HTTP 400](local-captures/03-http-400.png)
4. [Executed yield](local-captures/04-executed-yield.png)
5. [Incident summary and four recovery spans](local-captures/05-linked-rule-replay.png)

The project virtual environment passed 23 offline tests, including trace linkage and parentage. TypeScript and the production build passed.
