from dataclasses import replace
import hashlib
import json
from pathlib import Path
from unittest.mock import MagicMock, patch

from app.agent import run_dispatcher_agent
from app.config import get_settings
from app.simulator import JunctionSimulator, recover_triangle
from plan_experiment import effort_order, pair_counts


def settings():
    return replace(get_settings(), sentry_dsn="", llm_api_key="offline", llm_max_output_tokens=2048)


def response(calls=None, finish="length"):
    message = {"role": "assistant", "tool_calls": calls or []}
    return {"choices": [{"message": message, "finish_reason": finish}],
            "usage": {"completion_tokens": 2048, "completion_tokens_details": {"reasoning_tokens": 2046}}}


def test_effort_pair_payloads():
    order = effort_order("full")
    assert len(order) == 12 and len(effort_order("baseline")) == 6
    assert len({r["pair_id"] for r in order}) == 6
    assert sum(r["order"] == 1 and r["effort"] == "low" for r in order) == 3
    assert pair_counts(order, [])["incomplete"] == 6
    for first, second in zip(order[::2], order[1::2]):
        payloads = []
        for row in (first, second):
            client = MagicMock()
            reply = client.return_value.__enter__.return_value.post.return_value
            reply.status_code = 200
            reply.json.return_value = response()
            cfg = replace(settings(), llm_reasoning_effort=row["effort"])
            with patch("app.agent.httpx.Client", client):
                run = run_dispatcher_agent(row["mode"], priority_train=row["priority"], settings=cfg)
            body = client.return_value.__enter__.return_value.post.call_args.kwargs["json"].copy()
            assert body.pop("reasoning_effort") == row["effort"] and body["max_tokens"] == 2048
            assert run["model_requests"][0]["input_tokens"] is None
            payloads.append(json.dumps(body, sort_keys=True))
        assert payloads[0] == payloads[1]


def test_invalid_calls_never_dispatch():
    for name, args in [("yield_tentative<|channel|>commentary", "{}"),
                       ("yield_tentative", '{"train_id":"T4"}'), ("wait_step", "{"),
                       ("inspect_junction", '{"extra":1}'), ("wait_step", None)]:
        call = {"id": "x", "function": {"name": name, "arguments": args}}
        with patch("app.agent._call_chat_completions", return_value=response([call],"tool_calls")):
            run = run_dispatcher_agent(settings=settings())
        assert run["termination"] == "invalid_tool_call"
        assert not run["tool_history"] and run["crossing_sequence"] == []
        assert all(s["op"] != "gen_ai.execute_tool" for s in run["trace"]["spans"])


def test_recovery_keeps_model_score():
    with patch("app.agent._call_chat_completions", return_value=response()):
        run = run_dispatcher_agent(settings=settings(), enable_recovery=True)
    assert not run["all_completed"] and not run["crossing_sequence"]
    assert run["recovery"]["assisted_success"] and run["recovery"]["target"] == "T3"
    assert run["recovery"]["after"]["crossing_sequence"] == ["T2","T1","T3"]
    assert [s["op"] for s in run["trace"]["spans"]][-1] == "simulation.recovery"


def test_recovery_refusals():
    for condition in ("stale", "occupied", "missing", "control", "already", "transport"):
        sim = JunctionSimulator("control_missing_booking" if condition == "control" else "deadlock_triangle","T2")
        if condition == "occupied":
            sim.sections["C"].state = "occupied"
        if condition == "missing":
            sim.priority_train = None
        if condition == "already":
            recover_triangle(sim, sim.state_version, "length_without_action")
        before = sim.get_state()
        assert not recover_triangle(sim, sim.state_version + int(condition == "stale"),
                                    "timeout" if condition == "transport" else "length_without_action")["applied"]
        assert sim.get_state() == before


def test_archive_reads_and_digests():
    from app.main import list_archives, read_archive, preview_recovery
    from fastapi import HTTPException
    archives = list_archives()
    assert len(archives) >= 3
    for archive in archives:
        assert read_archive(archive)["runs"]
    try:
        read_archive("../latest_experiment")
    except HTTPException as exc:
        assert exc.status_code == 404
    else:
        raise AssertionError("Unknown archive accepted")
    pilot = "followup-1797889252910"
    run = read_archive(pilot)["runs"][2]
    assert preview_recovery(pilot, run["run_id"])["assisted_success"]
    for path, digest in json.loads(Path(__file__).with_name("archive_digests.json").read_text()).items():
        assert hashlib.sha256((get_settings().results_dir/path).read_bytes()).hexdigest() == digest

def test_provider_rejection_recovery_is_specific():
    from app.agent import provider_error_category
    from app.main import read_archive
    run = read_archive("followup-1797889252910")["runs"][3]
    assert run["error"] == "HTTP 400: malformed tool name"
    assert provider_error_category(400, "invalid request mentioning yield_tentative") == "request_rejected"
    for error, eligible in [("LLM API HTTP 400: request_rejected", False),
                            ("LLM API HTTP 400: malformed_tool", True)]:
        with patch("app.agent._call_chat_completions", side_effect=RuntimeError(error)):
            result = run_dispatcher_agent(settings=settings(), enable_recovery=True)
        assert bool(result["recovery"]) == eligible
        assert result["model_requests"][0]["output_tokens"] is None
        assert not result["tool_history"]


def test_exact_request_ceiling_on_repeated_inspections():
    call = {"id":"inspect","type":"function","function":{"name":"inspect_junction","arguments":"{}"}}
    with patch("app.agent._call_chat_completions", return_value=response([call], "tool_calls")) as mock:
        run = run_dispatcher_agent(settings=settings())
    assert mock.call_count == 6 and run["termination"] == "decision_limit"
    assert not run["recovery"]


def test_linked_rule_replay_records_actual_stages():
    from app.main import read_archive, trace_recovery
    archive = "followup-1797889252910"
    run = read_archive(archive)["runs"][2]
    with patch("app.agent._call_chat_completions", side_effect=AssertionError("model request")):
        result = trace_recovery(archive, run["run_id"])
    trace = result["trace"]
    root, validation, action, verification = trace["spans"]
    assert [span["op"] for span in trace["spans"]] == [
        "signal_zero.recovery." + name for name in ("evaluate", "validate_state", "yield", "verify")]
    assert trace["trace_id"] != result["source_trace"] == run["trace"]["trace_id"]
    assert root["attributes"]["signal_zero.source_trace_id"] == result["source_trace"]
    assert all(span["parent_span_id"] == root["span_id"] for span in (validation, action, verification))
    assert action["attributes"]["signal_zero.selected_train"] == "T2"
    assert verification["attributes"]["signal_zero.express_rank"] == 1
    assert result["additional_model_calls"] == 0 and result["assisted_success"]
