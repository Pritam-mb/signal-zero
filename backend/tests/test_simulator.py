"""Verification tests for the SIGNAL ZERO deterministic simulator."""

from app.simulator import (
    JunctionSimulator,
    enumerate_90_schedules,
    run_priority_holder_rule,
)


def test_yield_t3_produces_t2_t1_t3() -> None:
    sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
    assert sim.detect_cycle()["cycle_detected"] is True
    assert sim.detect_cycle()["cycle_trains"] == ["T1", "T2", "T3"]

    res = sim.yield_tentative("T3", actor="user")
    assert res["ok"] is True
    assert res["crossing_sequence"] == ["T2", "T1", "T3"]
    assert sim.get_state()["all_completed"] is True
    assert sim.get_state()["priority_crossing_position"] == 1
    assert sim.get_state()["priority_delay"] == 0


def test_yield_t1_and_t2_clear_all() -> None:
    for tid, expected in [
        ("T1", ["T3", "T2", "T1"]),
        ("T2", ["T1", "T3", "T2"]),
        ("T3", ["T2", "T1", "T3"]),
    ]:
        sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
        res = sim.yield_tentative(tid, actor="user")
        assert res["crossing_sequence"] == expected, f"Yield {tid} got {res['crossing_sequence']}"


def test_blocked_retry_is_valid_business_outcome_and_no_state_change() -> None:
    sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
    v0 = sim.state_version
    res = sim.retry_request("T1", actor="agent")
    assert res["ok"] is True
    assert res["state_changed"] is False
    assert res["state_version"] == v0
    assert "blocked_on_B_by_T2" in res["result"]


def test_control_clears_without_yield() -> None:
    sim = JunctionSimulator(scenario="control_missing_booking", priority_train="T2")
    assert sim.detect_cycle()["cycle_detected"] is False
    res = sim.wait_step(actor="control")
    assert res["state_changed"] is True
    assert sim.get_state()["all_completed"] is True


def test_never_release_occupied_section() -> None:
    sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
    sim.sections["A"].state = "occupied"
    res = sim.yield_tentative("T1", actor="agent")
    assert res["ok"] is False
    assert res["result"] == "refused_occupied_section"
    assert sim.sections["A"].holder == "T1"


def test_priority_holder_rule_achieves_zero_priority_delay() -> None:
    for priority in ("T1", "T2", "T3"):
        out = run_priority_holder_rule("deadlock_triangle", priority)
        assert out["all_completed"] is True
        assert out["priority_delay"] == 0


def test_observation_diff_preserves_base_fields() -> None:
    sim = JunctionSimulator(scenario="deadlock_triangle", priority_train="T2")
    base = sim.get_observation("baseline")
    aware = sim.get_observation("cycle_aware")
    assert "deadlock_analysis" not in base
    assert "deadlock_analysis" in aware
    for k, v in base.items():
        assert aware[k] == v


def test_90_schedule_enumeration() -> None:
    stats = enumerate_90_schedules()
    print("90-schedule stats:", stats)
    assert stats["total_sequences"] == 90
    assert stats["cyclic_cases"] == 48
    assert stats["cleared_without_yield"] == 42
    assert stats["cyclic_cleared_by_yielding_any_train"] == 48


if __name__ == "__main__":
    test_yield_t3_produces_t2_t1_t3()
    test_yield_t1_and_t2_clear_all()
    test_blocked_retry_is_valid_business_outcome_and_no_state_change()
    test_control_clears_without_yield()
    test_never_release_occupied_section()
    test_priority_holder_rule_achieves_zero_priority_delay()
    test_observation_diff_preserves_base_fields()
    test_90_schedule_enumeration()
    print("ALL SIMULATOR TESTS PASSED!")
