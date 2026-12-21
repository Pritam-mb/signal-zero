from dataclasses import replace
from unittest.mock import patch
import json

import httpx

from app.agent import _is_valid_tool_call, _request_error_type, run_dispatcher_agent
from app.config import get_settings
from app.simulator import JunctionSimulator
from plan_experiment import trace_ids_are_unique


def offline_settings():
    return replace(get_settings(), llm_api_key="offline-test", sentry_dsn="", max_decisions=6)


def completion(message, finish, usage=None):
    return {
        "id": "offline",
        "model": "test-model",
        "choices": [{"message": message, "finish_reason": finish}],
        "usage": usage or {},
    }


def test_edge_only_observation_contains_edges_without_cycle_annotation():
    sim = JunctionSimulator("deadlock_triangle", "T2")
    base = sim.get_observation("baseline")
    edges = sim.get_observation("edges_only")
    full = sim.get_observation("cycle_aware")
    assert set(edges) - set(base) == {"wait_for_edges"}
    assert "deadlock_analysis" not in edges
    assert edges["wait_for_edges"] == full["deadlock_analysis"]["wait_for_edges"]


def test_missing_required_tool_arguments_are_not_counted_as_valid():
    assert not _is_valid_tool_call({
        "function": {"name": "yield_tentative", "arguments": "{}"}
    })
    assert _is_valid_tool_call({
        "function": {"name": "yield_tentative", "arguments": json.dumps({"train_id": "T3"})}
    })


def test_truncated_model_response_is_recorded_without_a_tool_call():
    response = completion({"role": "assistant", "content": "partial"}, "length",
                          {"prompt_tokens": 400, "completion_tokens": 2048, "total_tokens": 2448})
    with patch("app.agent._call_chat_completions", return_value=response):
        run = run_dispatcher_agent(settings=offline_settings())
    request = run["model_requests"][0]
    assert request["finish_reason"] == "length"
    assert request["output_tokens"] == 2048
    assert request["valid_tool_calls"] == 0
    assert request["requested_output_cap"] is None
    assert run["error"] is None
    assert run["trace"]["conversation_id"] == run["run_id"]


def test_transport_timeout_keeps_usage_unknown():
    with patch("app.agent._call_chat_completions", side_effect=httpx.ConnectTimeout("offline")):
        run = run_dispatcher_agent(settings=offline_settings())
    request = run["model_requests"][0]
    assert request["finish_reason"] is None
    assert request["output_tokens"] is None
    assert request["error_type"] == "ConnectTimeout"
    assert run["error"].startswith("ConnectTimeout:")


def test_http_400_is_preserved_as_the_request_error_type():
    assert _request_error_type(RuntimeError("LLM API HTTP 400: invalid tool arguments")) == "HTTP 400"
    assert _request_error_type(httpx.ConnectTimeout("offline")) == "ConnectTimeout"


def test_blocked_tool_execution_remains_ok_and_wrong_priority_is_visible():
    calls = [
        completion({
            "role": "assistant",
            "tool_calls": [
                {"id": "inspect", "type": "function", "function": {"name": "inspect_junction", "arguments": "{}"}},
                {"id": "retry", "type": "function", "function": {"name": "retry_request", "arguments": '{"train_id":"T1"}'}},
            ],
        }, "tool_calls"),
        completion({"role": "assistant", "content": "The train remains blocked."}, "stop"),
    ]
    with patch("app.agent._call_chat_completions", side_effect=calls):
        run = run_dispatcher_agent(settings=offline_settings())
    retry = next(span for span in run["trace"]["spans"]
                 if span["op"] == "gen_ai.execute_tool"
                 and span["attributes"].get("gen_ai.tool.name") == "retry_request")
    assert retry["status"] == "ok"
    assert run["tool_history"][1]["blocked_outcome"] is True
    assert run["tool_history"][1]["state_version_before"] == run["tool_history"][1]["state_version_after"]

    sim = JunctionSimulator("deadlock_triangle", "T2")
    result = sim.yield_tentative("T2", actor="test")
    assert result["crossing_sequence"] == ["T1", "T3", "T2"]
    assert sim.get_state()["priority_crossing_position"] == 3


def test_duplicated_root_trace_ids_are_detected():
    trace_ids = ["trace-a", "trace-b", "trace-a"]
    assert not trace_ids_are_unique(trace_ids)
    assert trace_ids_are_unique(["trace-a", "trace-b"])
