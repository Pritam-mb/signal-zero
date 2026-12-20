import type {
  AgentRunResult,
  EnumCheckResult,
  ExperimentResult,
  HealthInfo,
  ObservationDiffResponse,
  ObservationMode,
  RuleRunResult,
  ScenarioId,
  SimulatorState,
  TrainId,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore parse error
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export const api = {
  health: () => request<HealthInfo>('/api/health'),
  getState: () => request<SimulatorState>('/api/simulator/state'),
  reset: (scenario: ScenarioId, priority_train: TrainId) =>
    request<{ ok: boolean; state: SimulatorState }>('/api/simulator/reset', {
      method: 'POST',
      body: JSON.stringify({ scenario, priority_train }),
    }),
  yieldTrain: (train_id: TrainId) =>
    request<{ result: Record<string, unknown>; state: SimulatorState }>('/api/simulator/yield', {
      method: 'POST',
      body: JSON.stringify({ train_id }),
    }),
  retryTrain: (train_id: TrainId) =>
    request<{ result: Record<string, unknown>; state: SimulatorState }>('/api/simulator/retry', {
      method: 'POST',
      body: JSON.stringify({ train_id }),
    }),
  waitStep: () =>
    request<{ result: Record<string, unknown>; state: SimulatorState }>('/api/simulator/wait', {
      method: 'POST',
    }),
  observationDiff: (scenario: ScenarioId, priority_train: TrainId, useLive = false) =>
    request<ObservationDiffResponse>(
      `/api/simulator/observation-diff?scenario=${scenario}&priority_train=${priority_train}&use_live=${useLive}`
    ),
  check90: () => request<EnumCheckResult>('/api/simulator/check-90'),
  runAgent: (variant: ObservationMode, scenario: ScenarioId, priority_train: TrainId) =>
    request<AgentRunResult>('/api/agent/run', {
      method: 'POST',
      body: JSON.stringify({ variant, scenario, priority_train }),
    }),
  runRule: (scenario: ScenarioId, priority_train: TrainId) =>
    request<RuleRunResult>('/api/rule/run', {
      method: 'POST',
      body: JSON.stringify({ scenario, priority_train }),
    }),
  latestExperiment: () =>
    request<{ exists: boolean; experiment: ExperimentResult | null }>('/api/experiment/latest'),
  runExperiment: (runs_per_variant: number, priority_train: TrainId) =>
    request<{ exists: boolean; experiment: ExperimentResult }>('/api/experiment/run', {
      method: 'POST',
      body: JSON.stringify({ runs_per_variant, priority_train }),
    }),
};
