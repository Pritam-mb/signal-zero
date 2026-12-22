## Recording the failure

Start with the observation pilot. **Inspect turn-one failure** opens the matching chat and local request record. Expand recorded playback to see its single frozen frame. A successful recorded run uses the same scrubber and the exact saved crossing events. The manual junction is independent.

**Comparison** lists the selected follow-up trials with output, express rank, and action source. Choose the output bar to inspect the corresponding request. The saved lookup determines cloud confirmation. The Changed Tool view previews observations available after inspection.

# SIGNAL ZERO — Complete UI Design & Frontend Handoff Overview

Use this specification to hand off the **SIGNAL ZERO** UI to a designer or frontend engineer. It documents the product goal, hard constraints, screen-by-screen anatomy, interactive states, data contracts, backend API, real metrics, and verification checklist.

---

## 1. Product Purpose & Audience

**SIGNAL ZERO** (*"One junction, three trains, one AI dispatcher"*) is an interactive railway deadlock simulator and AI observability demo built for the **DEV.to × Sentry Agent Tracing Challenge (`#sentrychallenge`)**.

**Primary audiences:**
1. **Challenge judges & engineers** reviewing screenshots, a 30–60s demo video, and the live app.
2. **Developers** inspecting how Sentry Agent Tracing catches LLM failure modes.

**The 4 moments the UI must communicate effortlessly (ideally within 3 seconds per tab):**
1. **The Red Triangle** — Three trains are deadlocked in a cycle (`T1 → T2 → T3 → T1`); pressing **Yield T3** deterministically clears **`T2 → T1 → T3`**.
2. **The Real Sentry Trace** — Exact sibling span hierarchy (`gen_ai.invoke_agent` → `gen_ai.chat` / `gen_ai.execute_tool`), real token/cost metrics, and red anomaly flags for **`TRUNCATED: length`** (`finish_reason: "length"`) and **`RETRY UNCHANGED`**.
3. **The Changed Observation Tool** — A controlled A/B diff showing that **only** `inspect_junction()` changed by adding `deadlock_analysis` (cycle + who blocks whom).
4. **The Comparison Replay** — Side-by-side Baseline vs Cycle-Aware replay, KPI deltas, comparison charts, Control & Simple Rule rows, and the 90-schedule simulator verification.

---

## 2. Hard Constraints (Do Not Violate)

- **Keep the railway diagram simple 2D SVG.** **Skip 3D** and **skip extra agents**.
- **Deterministic fixed steps:** Every simulation state is a discrete immutable `CoreSnapshot` tied to `state_version` and `step`. Animation speed (`Slow / Normal / Fast / Instant`) only controls playback pacing — it must **never** alter simulator state or outcomes.
- **Exact domain rules shown accurately in UI:**
  - Sections: `A`, `B`, `C` arranged in a triangle.
  - Trains placed **outside** the junction:
    - `T1`: route `A → B` (holds tentative `A`, requests `B` blocked by `T2`)
    - `T2`: route `B → C` (holds tentative `B`, requests `C` blocked by `T3`)
    - `T3`: route `C → A` (holds tentative `C`, requests `A` blocked by `T1`)
  - **Blocked requests must appear in red.**
  - **Yield button on each train:** Releases **only** a tentative booking and pauses that train until another crosses. Disable Yield if completed, holding nothing, or holding any `occupied` section (**never release an occupied section**).
  - Fixed scan order: `T1 → T2 → T3`, repeated until all complete or nothing changes.
  - **Required manual verification:** Pressing **Yield T3** on the default deadlock must clear **`T2 → T1 → T3`**.
- **Honest data presentation:**
  - A blocked booking is a **valid business outcome** (span `status: "ok"`), NOT a crash/error banner.
  - Do **not** fake retry-loop anomalies if the real traces show `0` retries. Highlight whatever the real traces actually show (e.g., `finish_reason: "length"`, HTTP 400 tool validation error, transient TLS/network faults).
- **Preserve Sentry SDK wiring:**
  - [instrument.ts](file:///c:/Users/PRITAM/sentry/frontend/src/instrument.ts) must remain the **first import** in [main.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/main.tsx).
  - Keep `<Sentry.ErrorBoundary>` wrapping `<App />`.
  - Keep `VITE_SENTRY_DSN` in `.env.local` (never hardcode keys/DSNs).
  - Keep `build.sourcemap: 'hidden'` in [vite.config.ts](file:///c:/Users/PRITAM/sentry/frontend/vite.config.ts).

---

## 3. Tech Stack & Frontend File Map

- **Stack:** React 18, TypeScript 5.6, Vite 6.4, plain CSS (`index.css`), `@sentry/react ^11.28.0`. **No CSS framework or chart library is currently installed** (all charts and diagrams are clean inline SVG/CSS).
- **Dev server:** `http://127.0.0.1:5173/` (proxies `/api/*` → `http://127.0.0.1:8010`).
- **Build command:** `cd frontend && npm run build` (`tsc -b && vite build`).

| File | Responsibility |
|---|---|
| [index.html](file:///c:/Users/PRITAM/sentry/frontend/index.html) | Page title & Google Fonts (`Space Grotesk`, `Inter`, `JetBrains Mono`) |
| [src/main.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/main.tsx) | Loads `./instrument` first, wraps `<App />` in `Sentry.ErrorBoundary` |
| [src/instrument.ts](file:///c:/Users/PRITAM/sentry/frontend/src/instrument.ts) | `@sentry/react` init (Tracing `1.0` dev / `0.1` prod, Session Replay `0.1` / `1.0` on error, trace propagation to `/api`) |
| [src/types.ts](file:///c:/Users/PRITAM/sentry/frontend/src/types.ts) | Complete TypeScript interfaces matching backend JSON payloads |
| [src/api.ts](file:///c:/Users/PRITAM/sentry/frontend/src/api.ts) | Typed `fetch` wrapper for every `/api/*` endpoint |
| [src/index.css](file:///c:/Users/PRITAM/sentry/frontend/src/index.css) | Dark railway control-room design tokens, layout grid, components, animations |
| [src/App.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/App.tsx) | App shell, global state, data bootstrap, playback timer, 4-tab navigation |
| [src/components/JunctionDiagram.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/components/JunctionDiagram.tsx) | 2D SVG triangle (`A`, `B`, `C`), sleepers, pulsing nodes, red blocked arrows, outside trains, legend, per-train Yield/Retry cards |
| [src/components/TimelinePanel.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/components/TimelinePanel.tsx) | Scrollable list of recorded discrete events; click to scrub snapshot |
| [src/components/TraceWaterfall.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/components/TraceWaterfall.tsx) | KPI strip, Sentry GenAI span waterfall, anomaly flags, token column, attribute summary chips, raw JSON inspector |
| [src/components/ToolDiffView.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/components/ToolDiffView.tsx) | Visual wait-for cycle chain + side-by-side `baseline` vs `cycle_aware` JSON with green line highlights |
| [src/components/ComparisonPanel.tsx](file:///c:/Users/PRITAM/sentry/frontend/src/components/ComparisonPanel.tsx) | Key Findings KPIs, 3 SVG bar charts, metrics table, side-by-side Baseline vs Cycle-Aware replay, 90-schedule check card |

---

## 4. Current Design System (Visual Tokens)

- **Theme:** Dark railway control-room / dispatch board
- **Fonts:**
  - Display headings: `Space Grotesk` (600/700)
  - Body UI: `Inter` (400–700)
  - Telemetry / IDs / JSON / metrics: `JetBrains Mono` (400–700)
- **Surface palette:**
  - Canvas `--bg`: `#070b11` (with faint red top-left and blue top-right radial glow)
  - Primary panel `--surface`: `#0e141f`
  - Elevated header/card `--surface-2`: `#141c2b`
  - Active/hover `--surface-3`: `#1b2638`
  - Borders: `#202d40` / `--border-strong`: `#2f425d`
- **Semantic signal colors (important for railway clarity):**
  - Free section: `#3b4a5e` (muted rail gray)
  - Tentative booking / Yield action: `#f59e0b` (amber)
  - Blocked request / Deadlock / Truncation / Anomaly: `#ef4444` (signal red)
  - Occupied / Crossing / Cleared / Success: `#10b981` (emerald)
  - Paused until other train crosses: `#a78bfa` (violet)
  - Model span / Info / Active scrub: `#38bdf8` (sky blue)
  - Express priority badge: `#fbbf24` (gold)
- **Container:** Max width `1380px`, centered, `20px 24px 56px` padding.
- **Responsive breakpoints:** Single-column stacking at `1040px` (main 2-column grid), `960px` (4-card summary strip → 2 columns), `900px` (charts, diff grid, waterfall rows), `720px` (train cards → 1 column).

---

## 5. Screen-by-Screen UI Breakdown

### Global Chrome (shown on all 4 tabs)
1. **Top gradient accent bar** (`2px`, red → amber → blue → green)
2. **Header bar:**
   - Left: Red triangle icon mark + `SIGNAL ZERO` wordmark + subtitle (`One junction · Three trains · One AI dispatcher · Sentry Agent Tracing`)
   - Right: Live status pills from `/api/health`:
     - Model pill (e.g., `openai/gpt-oss-20b`, blue dot when key configured / red when missing)
     - Sentry pill (`Sentry Cloud Connected` green pulsing dot / `Local SDK Capture` amber)
3. **4-Card At-a-Glance Summary Ribbon:**
   - **Junction State:** `DEADLOCK (3/3)` (red tint) / `CLEARED (3/3)` (green tint) / `X/3 CROSSED` + cycle or crossing order
   - **Express Priority:** Active priority train (`T1` / `T2` / `T3`) + delay crossings
   - **Saved Experiment:** Baseline vs Cycle-Aware pass counts (e.g. `2/5 vs 3/5`) + total Sentry traces + retries count
   - **90-Schedule Check:** `48 cyclic / 42 clear` + `48/48 cleared by yield+pause`
4. **Segmented Tab Switcher (with live badges):**
   - `1. Red Triangle` — badge: `3 blocked` (red) or `clear` (green)
   - `2. Sentry Trace` — badge: `11 traces` (blue)
   - `3. Changed Tool` — badge: `+1 field` (green)
   - `4. Comparison Replay` — badge: `5× vs 5×`
5. **Error Banner (conditional):** Red inline alert strip for network / API errors.
6. **Footer note:** Fixed-step determinism disclaimer + stack summary.

---

### Tab 1 — Red Triangle Junction (`1.58fr / 1fr` 2-column layout)

**Left Panel: Triangle Junction (`A`, `B`, `C`)**
- Header: Title + `v{state_version}` pill + `step {step}` pill + CTA buttons:
  - `Dispatch Baseline AI` (secondary)
  - `Dispatch Cycle-Aware AI` (primary blue)
- Control Bar:
  - `Scenario` dropdown: `Deadlock Triangle (T1/T2/T3)` | `Control (Missing Booking)`
  - `Priority` dropdown: `T1 Express (AB)` | `T2 Express (BC)` | `T3 Express (CA)`
  - `Speed` dropdown: `Slow (1.1s)` | `Normal (0.65s)` | `Fast (0.25s)` | `Instant`
  - `Wait 1 Scan` button
  - `Reset` button (danger red outline)
- **2D SVG Railway Diagram (`viewBox="0 0 640 434"`):**
  - Subtle dark grid background (radial red glow when deadlocked, green glow when cleared).
  - Equilateral triangle:
    - Top vertex `(320, 74)`, Bottom-left `(168, 318)`, Bottom-right `(472, 318)`
    - Track **A** (left edge), **B** (bottom edge), **C** (right edge) with railroad sleepers/ties, glowing track stroke, and center badge (`A / T1 RES` or `FREE` or `OCC`).
  - Corner switch nodes with pulsing red ring while deadlocked.
  - Inside triangle: dashed animated red curved arrows (`REQ B`, `REQ C`, `REQ A`) connecting held → requested sections when blocked, plus center `DEADLOCK CYCLE / T1 → T2 → T3 → T1` or `JUNCTION CLEARED / T2 → T1 → T3` label.
  - Outside triangle: 3 train boxes (`T1` left, `T2` bottom, `T3` right) connected via feeder tracks, showing status lamp dot, gold `EXPRESS` tag on the priority train, ID + crossing order `#1/#2/#3`, route (`A→B`), and status word.
- **Color Legend:** Free, Tentative booking, Blocked request, Occupied/crossing, Paused until other crosses.
- **3 Train Action Cards (`T1`, `T2`, `T3`):**
  - ID + `PRIORITY` tag (if priority train) + status pill (`BLOCKED`, `HOLDING`, `PAUSED`, `CROSSED #1`)
  - Route, Holding, Requesting (mono)
  - **`Yield T1/T2/T3`** button (amber; subtle glow ring on whichever train holds the priority train's requested section while deadlocked; disabled if completed, empty, or occupied)
  - **`Retry`** button (disabled if completed or paused)
- **Status Banner:** Red deadlock hint (`Press Yield T3 to verify T2 → T1 → T3.`), green cleared order summary with priority delay, or neutral scan-order status.

**Right Panel: Event Timeline**
- Header: `Event Timeline` + `{N} events` pill + `Discrete immutable steps`
- **Playback Stepper Bar:** `◀` (prev) | `Play` / `Pause` | `▶` (next) | `Live` | `{idx+1} / {N}`
- **Scrollable Event List:** Each card has colored left accent bar (green=crossing, amber=yield, red=blocked), header (`v{version} · step {step} · {actor}` + `{completed}/3 crossed`), and message. Clicking any item scrubs the SVG diagram to that exact snapshot.

---

### Tab 2 — Sentry Agent Trace

- **Top Control Bar:**
  - `New Baseline Run` button
  - `New Cycle-Aware Run` button (primary)
  - `Saved Runs` dropdown listing all runs from `latest_experiment.json` (variant, index, outcome, tokens, retries)
- **4 KPI Cards:**
  - `Outcome` (`CLEARED` green or `X/3` red + crossing order)
  - `Priority Delay ({train})` (`0`, `1`, or `—` + crossed position)
  - `Retries Unchanged` (red if `> 0`, green if `0` + decisions used `/6`)
  - `Tokens / Cost` (total tokens + USD + wall time in seconds)
- **Conditional Error Banner:** Shows API/network error if the run failed (e.g. `WinError 10054`, SSL `ConnectTimeout`, HTTP 400).
- **Waterfall Panel:**
  - Header: variant pill (`baseline` / `cycle_aware`), model pill, truncated `trace_id`, `Sentry Cloud Sent` / `Local SDK Capture` pill, primary **`Open in Sentry ↗`** external link button.
  - Service prompt & sibling hierarchy callout.
  - Interactive span rows (`4` columns: indented `op` + flag badge + `name` | horizontal proportional timing bar | `in / out tok` | `duration ms`).
  - Anomaly coloring (red row + red bar) when `retry_unchanged_state === true`, `error.type` exists, or `gen_ai.chat` has `finish_reason: "length"`.
- **Span Attribute Inspector Panel (for clicked span):**
  - Quick summary chips (`model`, `in_tokens`, `out_tokens`, `finish`, `state_version`, `result`, `est_cost`).
  - Pretty-printed raw `attributes` JSON.

---

### Tab 3 — Changed Tool Response (`inspect_junction()`)

- Header with two toggle buttons: `Default Deadlock State` | `Use Live Junction State`.
- Callout explaining the controlled experiment invariant (*only `inspect_junction()` changes*).
- **Horizontal Wait-For Cycle Strip:** `[T1] ── wants B ──→ [T2] ── wants C ──→ [T3] ── wants A ──→ [T1]` + `CYCLE DETECTED` red pill.
- **2-Column Side-by-Side JSON Viewer:**
  - Left: `Baseline — v1 per-train booking results` (`state v{n}`)
  - Right: `Treatment — v2 + deadlock_analysis` with green line-level highlighting on the entire added `deadlock_analysis` block.

---

### Tab 4 — Comparison Replay

- Header with **`Run 5× Experiment ({priority})`** primary button (disabled + loading text while executing 11 live runs).
- **4 Dynamic Key Findings KPI Cards:**
  - `Success Lift` (`40% → 60%`, etc.)
  - `Length Truncations` (`3 → 0` + API errors + total retries)
  - `Cost Delta` (show usage coverage alongside raw totals)
  - `Latency Delta` (percent & average seconds)
- **3 Inline Bar Charts:**
  - `Success Rate` (4 rows: Baseline red, Cycle-Aware emerald, Control blue, Simple Rule gold)
  - `Average Cost per Run` (USD)
  - `Average Wall Time` (seconds / ms)
- **Experiment Metadata Callout:** model, provider, priority train, max 6 decisions, scoring rule (completion → priority delay → cost).
- **Metrics Summary Table:** Columns: `Variant`, `Successes`, `Avg Priority Delay`, `Retries Unchanged`, `Avg Decisions`, `Total Tokens`, `Est. Cost (USD)`, `Avg Wall Time`.
- **Side-by-Side Run Replay (2 columns):**
  - Dropdown selector for **Baseline Run** (`#1–#5`) on left and **Cycle-Aware Run** (`#1–#5`) on right.
  - Each column shows: outcome pill, `Trace Waterfall` button (jumps to Tab 2), direct `Sentry ↗` link, compact stat strip (tokens, cost, wall time, delay, retries), non-interactive final-state SVG `JunctionDiagram`, and decision log (showing `TRUNCATED: finish_reason=length` or model error cleanly).
- **Local 90-Schedule Simulator Check Card:** 4 KPI cards (`90`, `48`, `42`, `48/48`) + required disclaimer (*"Simulator check only. Measures neither AI behavior nor the probability of a real railway incident."*).

---

## 6. Complete Backend API Contract

Base URL (via Vite proxy): `/api` → `http://127.0.0.1:8010/api`

| Method | Path | Purpose | Key Payload / Response |
|---|---|---|---|
| `GET` | `/api/health` | Config status | `{ status, model, provider, has_llm_key, sentry_cloud_enabled, max_decisions, price_input_per_1m, price_output_per_1m }` |
| `GET` | `/api/simulator/state` | Live junction state | `SimulatorState` (includes `events[]` with immutable `snapshot` per event) |
| `POST` | `/api/simulator/reset` | Reset junction | Body: `{ scenario, priority_train }` → `{ ok, state }` |
| `POST` | `/api/simulator/yield` | Yield tentative booking | Body: `{ train_id }` → `{ result, state }` |
| `POST` | `/api/simulator/retry` | Retry next section | Body: `{ train_id }` → `{ result, state }` |
| `POST` | `/api/simulator/wait` | Advance 1 fixed scan | `{ result, state }` |
| `GET` | `/api/simulator/observation-diff` | v1 vs v2 tool JSON | Query: `scenario`, `priority_train`, `use_live` → `ObservationDiffResponse` |
| `GET` | `/api/simulator/check-90` | 90-schedule check | `EnumCheckResult` (cached after first call) |
| `POST` | `/api/agent/run` | Run 1 traced LLM episode | Body: `{ variant, scenario, priority_train }` → `AgentRunResult` |
| `POST` | `/api/rule/run` | Run priority-holder rule | Body: `{ scenario, priority_train }` → `RuleRunResult` |
| `GET` | `/api/experiment/latest` | Load saved 5× experiment | `{ exists, experiment: ExperimentResult \| null }` |
| `POST` | `/api/experiment/run` | Execute fresh 5×+5×+ctrl+rule | Body: `{ runs_per_variant, priority_train }` → `{ exists, experiment }` |

*Note:* All exact TypeScript interfaces live in [frontend/src/types.ts](file:///c:/Users/PRITAM/sentry/frontend/src/types.ts).

---

## 7. Real Reference Data (Use This for Realistic Mockups / Copy)

From the live saved run in [backend/results/latest_experiment.json](file:///c:/Users/PRITAM/sentry/backend/results/latest_experiment.json) (`openai/gpt-oss-20b` via Groq, `priority = T2`, **`11/11` unique Sentry Cloud trace IDs**):

- **Baseline (5 runs):** `2/5` (40%), `0` retries unchanged, `3/5` hit **`finish_reason: "length"`** (`2,455–3,345` tok), `14,247` total tokens, `$0.003134`, `4.10s` avg wall time.
  - Sample failure trace: `https://js-mastery-40c.sentry.io/explore/traces/trace/27fc11ba54c8470da44d0e3c7c5ca2b8/`
- **Cycle-Aware (5 runs):** `3/5` overall (`3/3` non-network runs = 100%), `0` truncations, `0` retries unchanged, `2` transient Groq network faults (`WinError 10054` & SSL `ConnectTimeout`), `7,748` total tokens, `$0.001336`.
  - Sample success trace: `https://js-mastery-40c.sentry.io/explore/traces/trace/487e636c471a44db914a1faf81dd61dc/`
- **Control (missing booking, 1 run):** `1/1` (100%), `delay: 0`, `0` yields (`inspect_junction()` → `retry_request(T2)`), `2,326` tokens, `$0.000438`.
- **Simple Rule (yield priority blocker, 1 run):** `1/1` (100%), `delay: 0`, `0` tokens, `$0.000000`, `0.1ms`.
- **90-Schedule Check:** `90` total distinct sequences, `48` cyclic, `42` cleared naturally, `48/48` cyclic cleared by yielding/pausing any single train.

---

## 8. High-Impact Redesign Ideas (Optional Enhancements)

If someone is polishing or redesigning this UI further, these are the highest-value upgrades:
1. **Animated train movement along tracks** during discrete step playback (purely visual interpolation between immutable `CoreSnapshot` states — never changing state order).
2. **Keyboard shortcuts** on Tab 1 (`Space` = Play/Pause, `←/→` = step timeline, `R` = Reset, `1/2/3` = Yield T1/T2/T3).
3. **True inline SVG / canvas comparison view** for `finish_reason: "length"` vs `tool_calls` output-token usage across all 10 runs (visually dramatizing the observed output of 2,048 tokens).
4. **One-click "Screenshot / Presentation Mode"** hiding dev controls and centering the diagram + key numbers in a 16:9 frame for DEV.to cover image & demo video.
5. **Mobile polish** (`390px` viewport): ensure the SVG triangle labels stay legible, tables scroll horizontally cleanly, and the tab bar doesn't crowd.
6. **Code-splitting** (Rollup flagged a minor `>500 kB` chunk warning after adding `@sentry/react` — easily silenced with `manualChunks` in `vite.config.ts`).

---

## 9. Acceptance Checklist for Any UI Redesign

- [ ] `cd frontend && npm run build` passes with zero TypeScript errors and still emits hidden source maps.
- [ ] On Tab 1, pressing **Yield T3** visually transitions through crossings in exact order **`T2 → T1 → T3`**.
- [ ] Pressing **Reset** restores the red 3-way deadlock (`T1→T2→T3→T1`).
- [ ] Switching `Scenario` to *Control (Missing Booking)* shows no deadlock cycle and clears without yielding.
- [ ] Switching `Priority` (`T1`/`T2`/`T3`) updates the `EXPRESS` badge on the SVG diagram and cards.
- [ ] Clicking timeline items scrubs the diagram accurately; `Speed` changes never affect final crossing order.
- [ ] `Yield` is disabled when a train is completed, holds no sections, or holds an `occupied` section.
- [ ] Tab 2 displays real Sentry `gen_ai.*` spans, highlights `finish_reason: "length"` and `retry_unchanged_state` in red, shows token counts, and links to Sentry Cloud.
- [ ] Tab 3 clearly highlights `deadlock_analysis` as the **only** added field between baseline and cycle-aware `inspect_junction()`.
- [ ] Tab 4 displays the summary metrics table, charts, side-by-side Baseline vs Cycle-Aware replay, and the 90-schedule check disclaimer.
- [ ] No hardcoded API keys or DSNs anywhere in `src/` (only `import.meta.env.VITE_SENTRY_DSN`).
- [ ] `Sentry.ErrorBoundary` and `import './instrument'` remain first in `src/main.tsx`.
