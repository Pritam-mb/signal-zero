export type SectionId = 'A' | 'B' | 'C';
export type TrainId = 'T1' | 'T2' | 'T3';
export type ScenarioId = 'deadlock_triangle' | 'control_missing_booking' | 'empty';
export type ObservationMode = 'baseline' | 'edges_only' | 'cycle_aware';

export interface SectionState {
  section_id: SectionId;
  holder: TrainId | null;
  state: 'free' | 'tentative' | 'occupied';
}

export interface TrainState {
  train_id: TrainId;
  route: [SectionId, SectionId];
  held_sections: SectionId[];
  requested_section: SectionId | null;
  status: 'waiting' | 'holding' | 'blocked' | 'paused' | 'crossing' | 'completed';
  paused: boolean;
  completed: boolean;
  crossing_order: number | null;
  last_result: string;
}

export interface CoreSnapshot {
  state_version: number;
  step: number;
  sections: Record<SectionId, SectionState>;
  trains: Record<TrainId, TrainState>;
  crossing_sequence: TrainId[];
  trains_completed: number;
  deadlocked: boolean;
  all_completed: boolean;
}

export interface SimEvent {
  event_id: number;
  state_version: number;
  step: number;
  event_type: string;
  actor: string;
  action: string;
  result: string;
  message: string;
  trains_completed: number;
  blocked_request?: { train: string; section: string; blocker: string } | null;
  crossing_train?: TrainId | null;
  snapshot: CoreSnapshot;
}

export interface WaitForEdge {
  waiting_train: TrainId;
  requested_section: SectionId;
  blocking_train: TrainId;
}

export interface CycleInfo {
  cycle_detected: boolean;
  cycle_trains: TrainId[];
  wait_for_edges: WaitForEdge[];
  summary: string;
}

export interface SimulatorState {
  scenario: ScenarioId;
  priority_train: TrainId;
  state_version: number;
  step: number;
  scan_order: TrainId[];
  sections: Record<SectionId, SectionState>;
  trains: Record<TrainId, TrainState>;
  crossing_sequence: TrainId[];
  trains_completed: number;
  all_completed: boolean;
  deadlocked: boolean;
  cycle_info: CycleInfo;
  priority_crossing_position: number | null;
  priority_delay: number | null;
  events: SimEvent[];
}

export interface HealthInfo {
  status: string;
  model: string;
  provider: string;
  has_llm_key: boolean;
  sentry_cloud_enabled: boolean;
  max_decisions: number;
  price_input_per_1m: number;
  price_output_per_1m: number;
}

export interface CapturedSpan {
  trace_id: string;
  span_id: string;
  parent_span_id: string | null;
  op: string;
  name: string;
  start_epoch_ms: number;
  rel_start_ms: number;
  duration_ms: number;
  status: string;
  attributes: Record<string, unknown>;
}

export interface TraceBundle {
  trace_id: string;
  conversation_id: string;
  sentry_cloud_enabled: boolean;
  sentry_trace_url: string | null;
  span_count: number;
  spans: CapturedSpan[];
}

export interface ToolHistoryItem {
  decision: number;
  tool: string;
  args: Record<string, unknown>;
  state_version_before: number;
  state_version_after: number;
  applied_action: string;
  result: string;
  state_changed: boolean;
  trains_completed: number;
  blocked_outcome: boolean;
  retry_unchanged_state: boolean;
  duplicate_call_same_state: boolean;
  payload: Record<string, unknown>;
}

export interface AgentRunResult {
  recovery?: {applied:boolean; assisted_success?:boolean; target?:TrainId};
  cloud_verified?: boolean;
  reasoning_effort?: string | null;
  requested_output_cap?: number | null;
  model_requests?: {decision_index:number; span_id?:string; finish_reason:string|null; output_tokens:number|null; reasoning_tokens:number|null; requested_output_cap:number|null; valid_tool_calls:number|null; error_type:string|null}[];
  run_id: string;
  variant: ObservationMode;
  scenario: ScenarioId;
  priority_train: TrainId;
  run_index: number;
  model: string;
  provider: string;
  prompt: string;
  max_decisions: number;
  all_completed: boolean;
  trains_completed: number;
  crossing_sequence: TrainId[];
  priority_crossing_position: number | null;
  priority_delay: number | null;
  decisions_used: number;
  blocked_attempts: number;
  retries_unchanged_state: number;
  duplicate_calls_same_state: number;
  tokens_input: number;
  tokens_output: number;
  tokens_total: number;
  estimated_cost_usd: number;
  wall_time_ms: number;
  score_tuple: number[];
  final_message: string;
  error: string | null;
  tool_history: ToolHistoryItem[];
  trace: TraceBundle;
  final_state: SimulatorState;
}

export interface RuleRunResult {
  strategy: string;
  scenario: ScenarioId;
  priority_train: TrainId;
  all_completed: boolean;
  trains_completed: number;
  crossing_sequence: TrainId[];
  priority_crossing_position: number | null;
  priority_delay: number | null;
  decisions: number;
  retries_unchanged_state: number;
  tokens_total: number;
  estimated_cost_usd: number;
  wall_time_ms: number;
  actions: Record<string, unknown>[];
  final_state: SimulatorState;
}

export interface SummaryRow {
  label: string;
  runs: number;
  successes: number;
  success_rate: number;
  avg_priority_delay: number | null;
  total_retries_unchanged_state: number;
  avg_retries_unchanged_state: number;
  total_duplicate_calls_same_state: number;
  avg_decisions: number;
  total_tokens: number;
  avg_tokens: number;
  total_cost_usd: number;
  avg_cost_usd: number;
  avg_wall_time_ms: number;
}

export interface ExperimentResult {
  created_at_epoch_ms: number;
  model: string;
  provider: string;
  priority_train: TrainId;
  runs_per_variant: number;
  max_decisions: number;
  sentry_cloud_enabled: boolean;
  summary: {
    baseline: SummaryRow;
    cycle_aware: SummaryRow;
    control: SummaryRow;
    rule: SummaryRow;
  };
  baseline_runs: AgentRunResult[];
  cycle_aware_runs: AgentRunResult[];
  control_run: AgentRunResult;
  rule_run: RuleRunResult;
}

export interface ObservationDiffResponse {
  scenario: ScenarioId;
  priority_train: TrainId;
  state_version: number;
  baseline: Record<string, unknown>;
  cycle_aware: Record<string, unknown>;
  edges_only?: Record<string,unknown>;
  added_field: string;
}

export interface EnumCheckResult {
  total_sequences: number;
  cyclic_cases: number;
  cleared_without_yield: number;
  cyclic_cleared_by_yielding_any_train: number;
  sample_cyclic_schedules: string[];
  disclaimer: string;
}
