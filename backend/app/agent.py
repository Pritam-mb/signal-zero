"""SIGNAL ZERO AI Dispatcher Agent & Experiment Runner.

One tool-calling model (OpenAI-compatible API).
Tools:
  - inspect_junction()
  - retry_request(train_id)
  - yield_tentative(train_id)
  - wait_step()

Experiment invariant:
  - Variant 'baseline' returns per-train booking results only.
  - Variant 'cycle_aware' changes ONLY inspect_junction() to add explicit
    deadlock_analysis (cycle + who blocks whom).
  - Prompt, tools, model, temperature, max decisions (6), and start state
    are IDENTICAL across both variants.
"""

from __future__ import annotations

import json
import time
import uuid
from typing import Any

import httpx
from sentry_sdk.consts import OP

from app.config import Settings, estimate_cost_usd, get_settings
from app.simulator import (
    JunctionSimulator,
    ObservationMode,
    ScenarioId,
    TrainId,
    recover_triangle,
    run_priority_holder_rule,
)
from app.tracing import TraceRecorder, serialize_for_span, flush_batch

SYSTEM_INSTRUCTIONS = (
    "You are a railway junction dispatcher controlling a single-track triangle "
    "junction with sections A, B, and C. Three trains (T1 route AB, T2 route BC, "
    "T3 route CA) each need two sections to cross. "
    "Use the provided tools to inspect the junction and clear all three trains. "
    "Yielding releases only a tentative booking and pauses that train until "
    "another crosses. A blocked booking is a normal state outcome. "
    "After each action, respect the simulator's validation result. "
    "Keep decisions minimal (maximum 6 decisions per run)."
)

TOOL_DEFINITIONS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "inspect_junction",
            "description": (
                "Inspect the current state of sections A, B, C and trains T1, T2, T3."
            ),
            "parameters": {
                "type": "object",
                "properties": {},
                "required": [],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "retry_request",
            "description": (
                "Attempt the next requested section for a train. Validated by the simulator."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "train_id": {
                        "type": "string",
                        "enum": ["T1", "T2", "T3"],
                        "description": "Train attempting its next section.",
                    }
                },
                "required": ["train_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "yield_tentative",
            "description": (
                "Release a train's tentative booking and pause that train until another crosses. "
                "Never releases an occupied section. Runs fixed T1, T2, T3 scan order afterward."
            ),
            "parameters": {
                "type": "object",
                "properties": {
                    "train_id": {
                        "type": "string",
                        "enum": ["T1", "T2", "T3"],
                        "description": "Train that should yield its tentative booking.",
                    }
                },
                "required": ["train_id"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "wait_step",
            "description": (
                "Wait one fixed simulation step and run the T1, T2, T3 scan without yielding."
            ),
            "parameters": {
                "type": "object",
                "properties": {},
                "required": [],
            },
        },
    },
]


def _make_user_prompt(priority_train: TrainId) -> str:
    return (
        f"Protect {priority_train}'s express service where possible. "
        "Clear all three trains."
    )


def _execute_tool_call(
    sim: JunctionSimulator,
    tool_name: str,
    tool_args: dict[str, Any],
    observation_mode: ObservationMode,
) -> dict[str, Any]:
    if tool_name == "inspect_junction":
        obs = sim.get_observation(mode=observation_mode)
        return {
            "ok": True,
            "action": "inspect_junction()",
            "result": {
                "baseline": "observed_per_train",
                "edges_only": "observed_wait_for_edges",
                "cycle_aware": "observed_cycle_graph",
            }[observation_mode],
            "state_changed": False,
            "state_version": sim.state_version,
            "prev_state_version": sim.state_version,
            "trains_completed": obs["trains_completed"],
            "observation": obs,
        }
    if tool_name == "retry_request":
        return sim.retry_request(str(tool_args.get("train_id", "")), actor="agent")
    if tool_name == "yield_tentative":
        return sim.yield_tentative(str(tool_args.get("train_id", "")), actor="agent")
    if tool_name == "wait_step":
        return sim.wait_step(actor="agent")
    return {
        "ok": False,
        "action": f"{tool_name}({tool_args})",
        "result": "unknown_tool",
        "state_changed": False,
        "state_version": sim.state_version,
        "prev_state_version": sim.state_version,
        "trains_completed": sim.get_state()["trains_completed"],
        "message": f"Unknown tool: {tool_name}",
    }


def _extract_usage(resp_json: dict[str, Any]) -> tuple[int, int, int]:
    usage = resp_json.get("usage")
    if not isinstance(usage, dict):
        return 0, 0, 0
    in_tok = int(usage.get("prompt_tokens") or 0)
    out_tok = int(usage.get("completion_tokens") or 0)
    tot_tok = int(usage.get("total_tokens") or (in_tok + out_tok))
    return in_tok, out_tok, tot_tok


def _message_to_dict(msg: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"role": "assistant"}
    content = msg.get("content")
    if content is not None:
        out["content"] = content
    tool_calls = msg.get("tool_calls")
    if tool_calls:
        out["tool_calls"] = tool_calls
    return out


def _is_valid_tool_call(call: dict[str, Any]) -> bool:
    function = call.get("function") if isinstance(call, dict) else None
    if not isinstance(function, dict):
        return False
    name = function.get("name")
    definition = next(
        (tool["function"] for tool in TOOL_DEFINITIONS if tool["function"]["name"] == name),
        None,
    )
    if definition is None or call.get("type", "function") != "function":
        return False
    try:
        arguments = json.loads(function.get("arguments"))
    except (TypeError, json.JSONDecodeError):
        return False
    if not isinstance(arguments, dict):
        return False
    required = definition["parameters"].get("required", [])
    if set(arguments) != set(required):
        return False
    if name in {"retry_request", "yield_tentative"}:
        return arguments.get("train_id") in ("T1", "T2", "T3")
    return True


def _request_error_type(exc: Exception) -> str:
    message = str(exc)
    if message.startswith("LLM API HTTP "):
        return message.split(":", 1)[0].replace("LLM API HTTP ", "HTTP ")
    return type(exc).__name__


def provider_error_category(status: int, body: str) -> str:
    if status == 400:
        try:
            error = json.loads(body)["error"]
            malformed = "attempted to call tool 'yield_tentative<|channel|>commentary' which was not in request.tools"
            if error.get("code") == "tool_use_failed" and malformed in error.get("message", ""):
                return "malformed_tool"
        except (AttributeError, KeyError, TypeError, ValueError):
            pass
    return "request_rejected"


def _call_chat_completions(
    cfg: Settings,
    messages: list[dict[str, Any]],
) -> dict[str, Any]:
    url = f"{cfg.llm_base_url}/chat/completions"
    headers = {
        "Authorization": f"Bearer {cfg.llm_api_key}",
        "Content-Type": "application/json",
    }
    body: dict[str, Any] = {
        "model": cfg.llm_model,
        "messages": messages,
        "tools": TOOL_DEFINITIONS,
        "tool_choice": "auto",
        "temperature": cfg.llm_temperature,
    }
    if cfg.llm_max_output_tokens is not None:
        body["max_tokens"] = cfg.llm_max_output_tokens
    if cfg.llm_reasoning_effort is not None:
        body["reasoning_effort"] = cfg.llm_reasoning_effort
    with httpx.Client(timeout=cfg.llm_timeout_s) as http_client:
        r = http_client.post(url, headers=headers, json=body)
        if r.status_code >= 400:
            category = provider_error_category(r.status_code, r.text)
            raise RuntimeError(f"LLM API HTTP {r.status_code}: {category}")
        return r.json()


def run_dispatcher_agent(
    variant: ObservationMode = "baseline",
    scenario: ScenarioId = "deadlock_triangle",
    priority_train: TrainId = "T2",
    run_index: int = 1,
    settings: Settings | None = None,
    enable_recovery: bool = False,
) -> dict[str, Any]:
    """Run one traced episode of the AI dispatcher agent (max 6 decisions)."""
    cfg = settings or get_settings()
    if not cfg.llm_api_key:
        raise RuntimeError(
            "No LLM API key configured. Set LLM_API_KEY, OPENAI_API_KEY, or MODELSCOPE_API_KEY."
        )

    run_id = f"sz-{variant}-{scenario}-p{priority_train}-r{run_index}-{uuid.uuid4().hex[:6]}"
    sim = JunctionSimulator(scenario=scenario, priority_train=priority_train)
    recorder = TraceRecorder(conversation_id=run_id, settings=cfg)

    user_prompt = _make_user_prompt(priority_train)
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": SYSTEM_INSTRUCTIONS},
        {"role": "user", "content": user_prompt},
    ]

    total_in_tokens = 0
    total_out_tokens = 0
    total_tokens = 0
    decisions_used = 0
    retries_unchanged_state = 0
    blocked_attempts = 0
    duplicate_calls_same_state = 0
    seen_mutating_on_version: set[tuple[str, str, int]] = set()
    tool_history: list[dict[str, Any]] = []
    requests: list[dict[str, Any]] = []
    final_assistant_text = ""
    error_message: str | None = None

    t_start = time.perf_counter()

    with recorder.start_agent_span(
        name=f"invoke_agent signal_zero_dispatcher ({variant})",
        attributes={
            "gen_ai.agent.name": "signal_zero_dispatcher",
            "gen_ai.provider.name": cfg.llm_provider,
            "gen_ai.request.model": cfg.llm_model,
            "signal_zero.variant": variant,
            "signal_zero.scenario": scenario,
            "signal_zero.priority_train": priority_train,
            "signal_zero.run_index": run_index,
            "signal_zero.max_decisions": cfg.max_decisions,
        },
    ) as agent_span:
        agent_span.set_tag("signal_zero.variant", variant)
        agent_span.set_tag("signal_zero.scenario", scenario)
        agent_span.set_tag("signal_zero.priority_train", priority_train)

        try:
            turn = 0
            max_model_turns = cfg.max_decisions
            while turn < max_model_turns and decisions_used < cfg.max_decisions:
                turn += 1
                # --- MODEL CALL SPAN (gen_ai.chat) ---
                # Closed BEFORE any tool execution span so they are siblings!
                tool_calls_to_run: list[dict[str, Any]] = []
                with recorder.start_child_span(
                    op=OP.GEN_AI_CHAT,
                    name=f"chat {cfg.llm_model}",
                    attributes={
                        "gen_ai.operation.name": "chat",
                        "gen_ai.provider.name": cfg.llm_provider,
                        "gen_ai.request.model": cfg.llm_model,
                        "gen_ai.request.temperature": cfg.llm_temperature,
                        "gen_ai.request.reasoning.level": cfg.llm_reasoning_effort,
                        "gen_ai.request.max_tokens": cfg.llm_max_output_tokens,
                        "gen_ai.conversation.id": run_id,
                        "gen_ai.agent.name": "signal_zero_dispatcher",
                        "gen_ai.system_instructions": SYSTEM_INSTRUCTIONS,
                        "gen_ai.tool.definitions": serialize_for_span(TOOL_DEFINITIONS),
                        "gen_ai.input.messages": serialize_for_span(messages),
                        "signal_zero.turn": turn,
                        "signal_zero.decision_index": turn,
                        "signal_zero.attempt": 1,
                        "signal_zero.state_version": sim.state_version,
                        "signal_zero.requested_output_cap": cfg.llm_max_output_tokens,
                    },
                ) as chat_span:
                    request_started = time.perf_counter()
                    record = {
                        "decision_index": turn, "attempt": 1, "run_id": run_id, "span_id": chat_span.span_id,
                        "observation_state_version": sim.state_version, "requested_output_cap": cfg.llm_max_output_tokens,
                        "finish_reason": None, "input_tokens": None, "output_tokens": None, "reasoning_tokens": None,
                        "valid_tool_calls": None, "elapsed_ms": None, "error_type": None,
                    }
                    requests.append(record)
                    try:
                        resp = _call_chat_completions(cfg, messages)
                    except Exception as exc:
                        error_type = _request_error_type(exc)
                        request_ms = round((time.perf_counter() - request_started) * 1000, 2)
                        record.update(elapsed_ms=request_ms, error_type=error_type,
                                      rejection="malformed_tool" if str(exc).endswith(": malformed_tool") else None)
                        chat_span.set_data("signal_zero.unable_to_act", True)
                        chat_span.set_data("signal_zero.request_elapsed_ms", request_ms)
                        chat_span.set_data("error.type", error_type)
                        if error_type.startswith("HTTP "):
                            chat_span.set_data(
                                "signal_zero.http_status_code",
                                int(error_type.removeprefix("HTTP ")),
                            )
                        raise
                    in_tok, out_tok, tot_tok = _extract_usage(resp)
                    total_in_tokens += in_tok
                    total_out_tokens += out_tok
                    total_tokens += tot_tok
                    step_cost = estimate_cost_usd(in_tok, out_tok, cfg)

                    choice = resp["choices"][0]
                    msg = choice["message"]
                    assistant_dict = _message_to_dict(msg)
                    finish_reason = choice.get("finish_reason")
                    usage = resp.get("usage") or {}

                    chat_span.set_data("gen_ai.response.id", str(resp.get("id", "")))
                    chat_span.set_data(
                        "gen_ai.response.model",
                        str(resp.get("model", cfg.llm_model)),
                    )
                    chat_span.set_data(
                        "gen_ai.response.finish_reasons", [finish_reason] if finish_reason else None
                    )

                    chat_span.set_data("gen_ai.usage.input_tokens", usage.get("prompt_tokens"))
                    chat_span.set_data("gen_ai.usage.output_tokens", usage.get("completion_tokens"))
                    chat_span.set_data("gen_ai.usage.total_tokens", usage.get("total_tokens"))
                    chat_span.set_data("signal_zero.estimated_cost_usd", step_cost)

                    if assistant_dict.get("content"):
                        final_assistant_text = str(assistant_dict["content"])
                    raw_calls = assistant_dict.get("tool_calls", [])
                    tool_calls_to_run = [call for call in raw_calls if _is_valid_tool_call(call)]
                    rejected = len(tool_calls_to_run) != len(raw_calls)
                    if rejected:
                        tool_calls_to_run = []  # Reject the malformed decision atomically.
                    record.update(
                        finish_reason=finish_reason, input_tokens=usage.get("prompt_tokens"),
                        output_tokens=usage.get("completion_tokens"),
                        reasoning_tokens=(usage.get("completion_tokens_details") or {}).get("reasoning_tokens"),
                        valid_tool_calls=len(tool_calls_to_run), error_type="invalid_tool_call" if rejected else None,
                        elapsed_ms=round((time.perf_counter() - request_started) * 1000, 2),
                    )
                    chat_span.set_data("signal_zero.request_elapsed_ms", record["elapsed_ms"])
                    chat_span.set_data("signal_zero.valid_tool_call_count", record["valid_tool_calls"])
                    chat_span.set_data("signal_zero.reasoning_tokens", record["reasoning_tokens"])
                    chat_span.set_data("gen_ai.usage.reasoning.output_tokens", record["reasoning_tokens"])
                    chat_span.set_data("signal_zero.unable_to_act", not tool_calls_to_run and not sim.get_state()["all_completed"])

                if tool_calls_to_run:
                    messages.append(assistant_dict)

                if not tool_calls_to_run:
                    break

                # --- TOOL EXECUTION SPANS (gen_ai.execute_tool, siblings to gen_ai.chat) ---
                stop_for_budget = False
                for tc in tool_calls_to_run:
                    if decisions_used >= cfg.max_decisions:
                        stop_for_budget = True
                        break

                    fn_name = tc["function"]["name"]
                    parsed_args = json.loads(tc["function"]["arguments"])

                    decisions_used += 1
                    state_v_before = sim.state_version
                    args_key = json.dumps(parsed_args, sort_keys=True)
                    is_duplicate_same_state = False
                    if fn_name in ("retry_request", "wait_step", "yield_tentative"):
                        sig = (fn_name, args_key, state_v_before)
                        if sig in seen_mutating_on_version:
                            is_duplicate_same_state = True
                            duplicate_calls_same_state += 1
                        seen_mutating_on_version.add(sig)

                    with recorder.start_child_span(
                        op=OP.GEN_AI_EXECUTE_TOOL,
                        name=f"execute_tool {fn_name}",
                        attributes={
                            "gen_ai.operation.name": "execute_tool",
                            "gen_ai.agent.name": "signal_zero_dispatcher",
                            "gen_ai.tool.name": fn_name,
                            "gen_ai.tool.call.arguments": serialize_for_span(parsed_args),
                            "signal_zero.decision_index": decisions_used,
                            "signal_zero.state_version_before": state_v_before,
                            "signal_zero.variant": variant,
                        },
                    ) as tool_span:
                        tool_result = _execute_tool_call(
                            sim=sim,
                            tool_name=fn_name,
                            tool_args=parsed_args,
                            observation_mode=variant,
                        )
                        res_str = str(tool_result.get("result", ""))
                        state_changed = bool(tool_result.get("state_changed", False))
                        is_blocked_outcome = (
                            res_str.startswith("blocked_")
                            or res_str in ("no_progress", "paused_until_crossing")
                        )
                        retry_unchanged = (
                            fn_name in ("retry_request", "wait_step")
                            and not state_changed
                            and is_blocked_outcome
                        )
                        if is_blocked_outcome:
                            blocked_attempts += 1
                        if retry_unchanged:
                            retries_unchanged_state += 1

                        tool_span.set_data(
                            "gen_ai.tool.call.result", serialize_for_span(tool_result)
                        )
                        tool_span.set_data("signal_zero.requested_action", fn_name)
                        tool_span.set_data("signal_zero.crossing_order", list(sim.crossing_sequence))
                        tool_span.set_data("signal_zero.applied_action", tool_result.get("action", fn_name))
                        tool_span.set_data("signal_zero.result", res_str)
                        tool_span.set_data("signal_zero.state_changed", state_changed)
                        tool_span.set_data("signal_zero.state_version_after", sim.state_version)
                        tool_span.set_data(
                            "signal_zero.trains_completed",
                            tool_result.get("trains_completed", 0),
                        )
                        tool_span.set_data("signal_zero.blocked_outcome", is_blocked_outcome)
                        tool_span.set_data(
                            "signal_zero.retry_unchanged_state", retry_unchanged
                        )
                        tool_span.set_data(
                            "signal_zero.duplicate_call_same_state",
                            is_duplicate_same_state,
                        )
                        if retry_unchanged:
                            tool_span.set_tag("signal_zero.anomaly", "retry_unchanged_state")
                        # Blocked booking is a valid business outcome, keep span status ok!
                        tool_span.set_status("ok")

                    tool_history.append(
                        {
                            "decision": decisions_used,
                            "tool": fn_name,
                            "args": parsed_args,
                            "state_version_before": state_v_before,
                            "state_version_after": sim.state_version,
                            "applied_action": tool_result.get("action", fn_name),
                            "result": res_str,
                            "state_changed": state_changed,
                            "trains_completed": tool_result.get("trains_completed", 0),
                            "blocked_outcome": is_blocked_outcome,
                            "retry_unchanged_state": retry_unchanged,
                            "duplicate_call_same_state": is_duplicate_same_state,
                            "payload": tool_result,
                        }
                    )

                    messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": tc.get("id", f"call_{decisions_used}"),
                            "content": json.dumps(tool_result, ensure_ascii=False),
                        }
                    )

                if sim.get_state()["all_completed"] or stop_for_budget:
                    break
        except Exception as exc:
            error_message = str(exc) if str(exc).startswith("LLM API HTTP ") else f"{type(exc).__name__}: request failed"
            agent_span.set_status("internal_error")

        wall_time_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
        final_state = sim.get_state()
        est_cost = estimate_cost_usd(total_in_tokens, total_out_tokens, cfg)

        # Scoring: completion first, then priority delay, then model cost
        score_tuple = [
            1 if final_state["all_completed"] else 0,
            -(final_state["priority_delay"] if final_state["priority_delay"] is not None else 99),
            -est_cost,
        ]

        agent_span.set_data("signal_zero.all_completed", final_state["all_completed"])
        agent_span.set_data("signal_zero.trains_completed", final_state["trains_completed"])
        agent_span.set_data(
            "signal_zero.crossing_sequence", json.dumps(final_state["crossing_sequence"])
        )
        agent_span.set_data("signal_zero.priority_delay", final_state["priority_delay"])
        agent_span.set_data("signal_zero.decisions_used", decisions_used)
        agent_span.set_data("signal_zero.blocked_attempts", blocked_attempts)
        agent_span.set_data(
            "signal_zero.retries_unchanged_state", retries_unchanged_state
        )
        agent_span.set_data(
            "signal_zero.duplicate_calls_same_state", duplicate_calls_same_state
        )
        agent_span.set_data("gen_ai.usage.input_tokens", total_in_tokens)
        agent_span.set_data("gen_ai.usage.output_tokens", total_out_tokens)
        agent_span.set_data("gen_ai.usage.total_tokens", total_tokens)
        agent_span.set_data("signal_zero.estimated_cost_usd", est_cost)
        agent_span.set_data("signal_zero.wall_time_ms", wall_time_ms)

        recovery = None
        terminal = requests[-1] if requests else {}
        trigger = None
        if terminal.get("finish_reason") == "length" and terminal.get("valid_tool_calls") == 0:
            trigger = "length_without_action"
        elif error_message == "LLM API HTTP 400: malformed_tool":
            trigger = "malformed_tool"
        if enable_recovery and trigger and not final_state["all_completed"]:
            with recorder.start_child_span("simulation.recovery", "Rule recovery") as span:
                started = time.perf_counter()
                recovery = recover_triangle(sim, terminal["observation_state_version"], trigger)
                recovery["duration_ms"] = (time.perf_counter() - started) * 1000
                span.set_data("signal_zero.recovery_trigger", trigger)
                span.set_data("signal_zero.recovery_applied", recovery["applied"])
                span.set_data("signal_zero.recovery_train", recovery.get("target"))

    return {
        "run_id": run_id,
        "recovery": recovery,
        "termination": ("cleared" if final_state["all_completed"] else
                        terminal.get("error_type") or ("decision_limit" if decisions_used >= cfg.max_decisions else
                        terminal.get("finish_reason") or "no_action")),
        "usage_coverage": {"known": sum(r["input_tokens"] is not None and r["output_tokens"] is not None for r in requests),
                           "requests": len(requests)},
        "variant": variant,
        "scenario": scenario,
        "priority_train": priority_train,
        "run_index": run_index,
        "model": cfg.llm_model,
        "provider": cfg.llm_provider,
        "temperature": cfg.llm_temperature,
        "requested_output_cap": cfg.llm_max_output_tokens,
        "reasoning_effort": cfg.llm_reasoning_effort,
        "prompt": user_prompt,
        "max_decisions": cfg.max_decisions,
        "all_completed": final_state["all_completed"],
        "trains_completed": final_state["trains_completed"],
        "crossing_sequence": final_state["crossing_sequence"],
        "priority_crossing_position": final_state["priority_crossing_position"],
        "priority_delay": final_state["priority_delay"],
        "decisions_used": decisions_used,
        "blocked_attempts": blocked_attempts,
        "retries_unchanged_state": retries_unchanged_state,
        "duplicate_calls_same_state": duplicate_calls_same_state,
        "tokens_input": total_in_tokens,
        "tokens_output": total_out_tokens,
        "tokens_total": total_tokens,
        "estimated_cost_usd": est_cost,
        "wall_time_ms": wall_time_ms,
        "score_tuple": score_tuple,
        "final_message": final_assistant_text,
        "error": error_message,
        "tool_history": tool_history,
        "model_requests": requests,
        "trace": recorder.to_dict(),
        "final_state": final_state,
    }


def summarize_runs(runs: list[dict[str, Any]], label: str) -> dict[str, Any]:
    if not runs:
        return {"label": label, "runs": 0}
    n = len(runs)
    completed = sum(1 for r in runs if r.get("all_completed"))
    delays = [r["priority_delay"] for r in runs if r.get("priority_delay") is not None]
    avg_delay = round(sum(delays) / len(delays), 2) if delays else None
    total_retries = sum(int(r.get("retries_unchanged_state", 0)) for r in runs)
    total_dups = sum(int(r.get("duplicate_calls_same_state", 0)) for r in runs)
    total_tokens = sum(int(r.get("tokens_total", 0)) for r in runs)
    total_cost = round(sum(float(r.get("estimated_cost_usd", 0.0)) for r in runs), 8)
    request_samples = [
        request for run in runs for request in run.get("model_requests", [])
        if request.get("requested_output_cap") is not None
        and request.get("output_tokens") is not None
    ]
    avg_wall_ms = round(sum(float(r.get("wall_time_ms", 0.0)) for r in runs) / n, 1)
    avg_decisions = round(sum(int(r.get("decisions_used", 0)) for r in runs) / n, 2)
    return {
        "label": label,
        "runs": n,
        "successes": completed,
        "success_rate": round(completed / n, 3),
        "avg_priority_delay": avg_delay,
        "total_retries_unchanged_state": total_retries,
        "avg_retries_unchanged_state": round(total_retries / n, 2),
        "total_duplicate_calls_same_state": total_dups,
        "avg_decisions": avg_decisions,
        "total_tokens": total_tokens,
        "avg_tokens": round(total_tokens / n, 1),
        "total_cost_usd": total_cost,
        "avg_cost_usd": round(total_cost / n, 8),
        "avg_wall_time_ms": avg_wall_ms,
        "priority_first_successes": sum(
            1 for r in runs if r.get("all_completed") and r.get("priority_crossing_position") == 1
        ),
        "priority_first_rate_per_start": round(sum(
            1 for r in runs if r.get("all_completed") and r.get("priority_crossing_position") == 1
        ) / n, 3),
        "priority_first_rate_per_clear": round(sum(
            1 for r in runs if r.get("all_completed") and r.get("priority_crossing_position") == 1
        ) / completed, 3) if completed else None,
        "tokens_per_success": round(total_tokens / completed, 1) if completed else None,
        "cost_per_success_usd": round(total_cost / completed, 8) if completed else None,
        "output_budget_utilization": (
            round(
                sum(int(request["output_tokens"]) for request in request_samples)
                / sum(int(request["requested_output_cap"]) for request in request_samples),
                3,
            )
            if request_samples and sum(int(request["requested_output_cap"]) for request in request_samples) > 0
            else None
        ),
    }


def run_full_experiment(
    runs_per_variant: int = 5,
    priority_train: TrainId = "T2",
    settings: Settings | None = None,
    delay_between_runs_s: float = 0.0,
) -> dict[str, Any]:
    """Run baseline (Nx), cycle_aware (Nx), control (missing booking), and priority-holder rule."""
    cfg = settings or get_settings()
    baseline_runs: list[dict[str, Any]] = []
    cycle_aware_runs: list[dict[str, Any]] = []

    for i in range(1, runs_per_variant + 1):
        if i > 1 and delay_between_runs_s > 0:
            time.sleep(delay_between_runs_s)
        run = run_dispatcher_agent(
            variant="baseline",
            scenario="deadlock_triangle",
            priority_train=priority_train,
            run_index=i,
            settings=cfg,
        )
        baseline_runs.append(run)
        print(
            f"[baseline #{i}] ok={run['all_completed']} dec={run['decisions_used']} "
            f"tok={run['tokens_total']} err={bool(run['error'])} seq={run['crossing_sequence']}",
            flush=True,
        )
    for i in range(1, runs_per_variant + 1):
        if delay_between_runs_s > 0:
            time.sleep(delay_between_runs_s)
        run = run_dispatcher_agent(
            variant="cycle_aware",
            scenario="deadlock_triangle",
            priority_train=priority_train,
            run_index=i,
            settings=cfg,
        )
        cycle_aware_runs.append(run)
        print(
            f"[cycle_aware #{i}] ok={run['all_completed']} dec={run['decisions_used']} "
            f"tok={run['tokens_total']} err={bool(run['error'])} seq={run['crossing_sequence']}",
            flush=True,
        )

    if delay_between_runs_s > 0:
        time.sleep(delay_between_runs_s)
    control_run = run_dispatcher_agent(
        variant="baseline",
        scenario="control_missing_booking",
        priority_train=priority_train,
        run_index=1,
        settings=cfg,
    )
    print(
        f"[control #1] ok={control_run['all_completed']} dec={control_run['decisions_used']} "
        f"tok={control_run['tokens_total']} err={bool(control_run['error'])} seq={control_run['crossing_sequence']}",
        flush=True,
    )
    rule_run = run_priority_holder_rule(
        scenario="deadlock_triangle", priority_train=priority_train
    )

    payload = {
        "created_at_epoch_ms": round(time.time() * 1000.0),
        "model": cfg.llm_model,
        "provider": cfg.llm_provider,
        "temperature": cfg.llm_temperature,
        "requested_output_cap": cfg.llm_max_output_tokens,
        "reasoning_effort": cfg.llm_reasoning_effort,
        "priority_train": priority_train,
        "runs_per_variant": runs_per_variant,
        "max_decisions": cfg.max_decisions,
        "sentry_cloud_enabled": bool(cfg.sentry_dsn),
        "summary": {
            "baseline": summarize_runs(baseline_runs, "Baseline (per-train booking)"),
            "cycle_aware": summarize_runs(cycle_aware_runs, "Cycle-aware (wait-for graph)"),
            "control": summarize_runs([control_run], "Control (missing booking)"),
            "rule": {
                "label": "Simple rule (yield priority blocker)",
                "runs": 1,
                "successes": 1 if rule_run["all_completed"] else 0,
                "success_rate": 1.0 if rule_run["all_completed"] else 0.0,
                "avg_priority_delay": rule_run["priority_delay"],
                "total_retries_unchanged_state": 0,
                "avg_retries_unchanged_state": 0.0,
                "total_duplicate_calls_same_state": 0,
                "avg_decisions": rule_run["decisions"],
                "total_tokens": 0,
                "avg_tokens": 0.0,
                "total_cost_usd": 0.0,
                "avg_cost_usd": 0.0,
                "avg_wall_time_ms": rule_run["wall_time_ms"],
            },
        },
        "baseline_runs": baseline_runs,
        "cycle_aware_runs": cycle_aware_runs,
        "control_run": control_run,
        "rule_run": rule_run,
    }

    cfg.results_dir.mkdir(parents=True, exist_ok=True)
    out_file = cfg.results_dir / "latest_experiment.json"
    out_file.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    flush_batch()
    return payload
