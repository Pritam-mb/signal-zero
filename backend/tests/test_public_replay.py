import json
from pathlib import Path
from export_replay import export, classify

ROOT = Path(__file__).resolve().parents[2]


def test_all_archived_length_failures_are_scored_separately():
    archives = export()
    cases = [r for a in archives for r in a["runs"] if r["status"] == "Output truncation"]
    assert len(cases) == 9
    for case in cases:
        result = case["recovery"]
        assert result["success"] and result["rank"] == 1
        assert result["modelCalls"] == result["additionalModelCost"] == 0
        assert not result["originalModelSuccess"] and not case["frames"][-1]["snapshot"]["all_completed"]
        assert result["frames"][-1]["snapshot"]["crossing_sequence"][0] == case["priority"]
    assert sum(c["calls"][-1]["reasoning"] is None for c in cases) == 3


def test_reasoning_and_source_links_against_saved_cloud_query():
    lookup = json.loads((ROOT/"evidence/sentry_cloud_effort_verification.json").read_text())
    runs = json.loads((ROOT/"backend/results/archive"/lookup["effort_archive"]/"experiment.json").read_text())["runs"]
    local = {(r["trace"]["trace_id"], c["span_id"]):c for r in runs for c in r["model_requests"]}
    cloud = {(r["trace_id"],s["id"]):s for r in lookup["effort"] if r["in_sentry"] for s in r["chat_spans"]}
    assert len(cloud) == 12 and set(cloud) == set(local)
    for key, c in local.items():
        assert c["reasoning_tokens"] == cloud[key]["gen_ai.usage.output_tokens.reasoning"]
        assert c["output_tokens"] == cloud[key]["gen_ai.usage.output_tokens"]
    recoveries=json.loads((ROOT/"evidence/sentry_cloud_recovery_and_effort_verification.json").read_text())["recovery"]
    assert len(recoveries) == 4
    for rec in recoveries:
        root = next(s for s in rec["spans"] if s["span.op"]=="signal_zero.recovery.evaluate")
        assert rec["in_sentry"] and root["signal_zero.source_trace_id"] == rec["source_trace_id"]
        assert all(s["trace"] == rec["recovery_trace_id"] for s in rec["spans"])
        assert len(rec["spans"]) == 4


def test_unseen_incident_categories_and_unknowns():
    run = {"all_completed":False,"termination":"decision_limit"}
    assert classify(run,{}) == "Decision-budget exhaustion"
    assert classify(run,{"error":"invalid_tool_call"}) == "Invalid tool arguments"
    assert classify({"all_completed":False},{}) == "Unclassified failure"
