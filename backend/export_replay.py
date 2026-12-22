"""Create a public, allowlisted snapshot and benchmark without contacting a provider."""
import hashlib
import json
import time
from pathlib import Path

from app.simulator import JunctionSimulator, recover_triangle

ROOT = Path(__file__).resolve().parent
LABELS = {"batch-1797781382468": "Batch 2", "followup-1797889252910": "Observation pilot",
          "followup-1797889418512": "Budget check"}
PRIORITY = ("T1", "T2", "T3")


def request_rows(run):
    rows = []
    records = run.get("model_requests", [])
    for span in run["trace"]["spans"]:
        if span["op"] != "gen_ai.chat":
            continue
        attrs = span["attributes"]
        turn = attrs.get("signal_zero.turn")
        record = next((r for r in records if r.get("span_id", span["span_id"]) == span["span_id"]
                       and r["decision_index"] == turn), {})
        finish = attrs.get("gen_ai.response.finish_reasons") or []
        if isinstance(finish, str):
            finish = json.loads(finish)
        valid = record.get("valid_tool_calls")
        if not record and attrs.get("gen_ai.output.messages"):
            try:
                messages = json.loads(attrs["gen_ai.output.messages"])
                if messages and all(m.get("role") == "assistant" and not m.get("tool_calls") for m in messages):
                    valid = 0
            except (ValueError, TypeError):
                pass
        rows.append(dict(turn=turn, span=span["span_id"], ms=span["duration_ms"],
                         version=record.get("observation_state_version", attrs.get("signal_zero.state_version")),
                         finish=record.get("finish_reason", finish[0] if finish else None),
                         output=record.get("output_tokens", attrs.get("gen_ai.usage.output_tokens")),
                         reasoning=record.get("reasoning_tokens"), cap=record.get("requested_output_cap"),
                         valid=valid, error=record.get("error_type") or attrs.get("error.type")))
    return rows


def classify(run, terminal):
    if run["all_completed"]:
        return "Successful resolution" if run["priority_crossing_position"] == 1 else "Incorrect priority decision"
    if terminal.get("finish") == "length":
        return "Output truncation"
    error = run.get("error") or ""
    if "malformed_tool" in error or ("tool_use_failed" in error and "not in request.tools" in error):
        return "Malformed tool request"
    if terminal.get("error") == "invalid_tool_call":
        return "Invalid tool arguments"
    if any(kind in error for kind in ("Timeout", "ConnectError", "NetworkError")):
        return "Transport failure"
    if run.get("termination") == "decision_limit":
        return "Decision-budget exhaustion"
    return "Unclassified failure"


def frames(state):
    return [dict(message=e["message"], snapshot=e["snapshot"]) for e in state["events"]]


def benchmark(run, terminal):
    if terminal.get("valid") != 0:
        return {"success": False, "reason": "No complete zero-action record"}
    sim = JunctionSimulator(run["scenario"], run["priority_train"])
    start = time.perf_counter()
    result = recover_triangle(sim, terminal["version"], "length_without_action", recorded_state=run["final_state"])
    ms = (time.perf_counter() - start) * 1000
    if not result["applied"]:
        return {"success": False, "reason": result["reason"]}
    return dict(success=result["assisted_success"], target=result["target"], ms=round(ms,4),
                rank=result["after"]["priority_crossing_position"], frames=frames(result["after"]),
                modelCalls=0, additionalModelCost=0, originalModelSuccess=False)


def export():
    archives = []
    for folder in sorted((ROOT/"results/archive").iterdir()):
        file = folder/"experiment.json"
        if not file.is_file() or (folder.name not in LABELS and not folder.name.startswith("effort-")):
            continue
        data = json.loads(file.read_text("utf8"))
        runs = data.get("runs") or [*data["baseline_runs"], *data["cycle_aware_runs"], data["control_run"]]
        cleaned = []
        for r in runs:
            calls = request_rows(r)
            terminal = calls[-1] if calls else {}
            status = classify(r, terminal)
            trace = r["trace"]
            cleaned.append(dict(id=r["run_id"], priority=r["priority_train"], mode=r["variant"],
                effort=r.get("reasoning_effort"), scenario=r["scenario"], index=r["run_index"],
                trace=trace["trace_id"], status=status, rank=r["priority_crossing_position"],
                calls=calls, frames=frames(r["final_state"]), stages=[
                    dict(op=s["op"], name=s["name"], ms=s["duration_ms"], span=s["span_id"],
                         start=s["rel_start_ms"]) for s in trace["spans"]],
                recovery=benchmark(r,terminal) if status=="Output truncation" else None))
        archives.append(dict(id=folder.name, label=LABELS.get(folder.name,"Effort pilot"),
                             digest=hashlib.sha256(file.read_bytes()).hexdigest(), runs=cleaned))
    return archives


if __name__ == "__main__":
    archives = export()
    path = ROOT.parent/"frontend/replay/archives.json"
    path.write_text(json.dumps(archives,separators=(",",":"),ensure_ascii=True), encoding="utf8")
    for a in archives:
        cases=[r["recovery"] for r in a["runs"] if r["recovery"]]
        print(a["label"],sum(c["success"] for c in cases),"/",len(cases),"truncations recovered")
