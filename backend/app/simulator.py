"""Deterministic railway triangle junction simulator for SIGNAL ZERO.

Sections: A, B, C arranged in a triangle.
Trains:
  - T1 needs A then B (route AB)
  - T2 needs B then C (route BC)
  - T3 needs C then A (route CA)

All simulation steps are discrete and immutable so animation speed can never
change the outcome.
"""

from __future__ import annotations

from contextlib import nullcontext
from copy import deepcopy
from dataclasses import dataclass, field
from itertools import permutations
from typing import Any, Literal

SectionId = Literal["A", "B", "C"]
TrainId = Literal["T1", "T2", "T3"]
ScenarioId = Literal["deadlock_triangle", "control_missing_booking", "empty"]
ObservationMode = Literal["baseline", "edges_only", "cycle_aware"]

SECTIONS: tuple[SectionId, ...] = ("A", "B", "C")
SCAN_ORDER: tuple[TrainId, ...] = ("T1", "T2", "T3")
ROUTES: dict[TrainId, tuple[SectionId, SectionId]] = {
    "T1": ("A", "B"),
    "T2": ("B", "C"),
    "T3": ("C", "A"),
}


@dataclass
class SectionState:
    section_id: SectionId
    holder: TrainId | None = None
    state: Literal["free", "tentative", "occupied"] = "free"

    def to_dict(self) -> dict[str, Any]:
        return {
            "section_id": self.section_id,
            "holder": self.holder,
            "state": self.state,
        }


@dataclass
class TrainState:
    train_id: TrainId
    route: tuple[SectionId, SectionId]
    held_sections: list[SectionId] = field(default_factory=list)
    requested_section: SectionId | None = None
    status: Literal[
        "waiting", "holding", "blocked", "paused", "crossing", "completed"
    ] = "waiting"
    paused: bool = False
    completed: bool = False
    crossing_order: int | None = None
    last_result: str = "ready"

    def next_needed_section(self) -> SectionId | None:
        if self.completed:
            return None
        for sec in self.route:
            if sec not in self.held_sections:
                return sec
        return None

    def to_dict(self) -> dict[str, Any]:
        return {
            "train_id": self.train_id,
            "route": list(self.route),
            "held_sections": list(self.held_sections),
            "requested_section": self.requested_section,
            "status": self.status,
            "paused": self.paused,
            "completed": self.completed,
            "crossing_order": self.crossing_order,
            "last_result": self.last_result,
        }


@dataclass
class SimEvent:
    event_id: int
    state_version: int
    step: int
    event_type: str
    actor: str
    action: str
    result: str
    message: str
    trains_completed: int
    blocked_request: dict[str, str] | None = None
    crossing_train: TrainId | None = None
    snapshot: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "event_id": self.event_id,
            "state_version": self.state_version,
            "step": self.step,
            "event_type": self.event_type,
            "actor": self.actor,
            "action": self.action,
            "result": self.result,
            "message": self.message,
            "trains_completed": self.trains_completed,
            "blocked_request": self.blocked_request,
            "crossing_train": self.crossing_train,
            "snapshot": self.snapshot,
        }


class JunctionSimulator:
    """Deterministic, step-based simulator for the 3-train triangle junction."""

    def __init__(
        self,
        scenario: ScenarioId = "deadlock_triangle",
        priority_train: TrainId = "T2",
    ) -> None:
        self.scenario: ScenarioId = scenario
        self.priority_train: TrainId = priority_train
        self.sections: dict[SectionId, SectionState] = {}
        self.trains: dict[TrainId, TrainState] = {}
        self.state_version: int = 0
        self.step: int = 0
        self.crossing_sequence: list[TrainId] = []
        self.events: list[SimEvent] = []
        self._event_counter: int = 0
        self.reset(scenario=scenario, priority_train=priority_train)

    def reset(
        self,
        scenario: ScenarioId | None = None,
        priority_train: TrainId | None = None,
    ) -> dict[str, Any]:
        if scenario is not None:
            self.scenario = scenario
        if priority_train is not None:
            self.priority_train = priority_train

        self.sections = {sid: SectionState(section_id=sid) for sid in SECTIONS}
        self.trains = {
            tid: TrainState(train_id=tid, route=ROUTES[tid]) for tid in SCAN_ORDER
        }
        self.state_version = 1
        self.step = 0
        self.crossing_sequence = []
        self.events = []
        self._event_counter = 0

        if self.scenario == "deadlock_triangle":
            # T1 holds A, requests B; T2 holds B, requests C; T3 holds C, requests A
            self._assign_tentative("T1", "A")
            self._assign_tentative("T2", "B")
            self._assign_tentative("T3", "C")
            self._refresh_blocked_states()
            self._record_event(
                event_type="incident_loaded",
                actor="simulator",
                action="init_deadlock_triangle",
                result="deadlock_cycle",
                message=(
                    "Deadlock loaded: T1 holds A (wants B), T2 holds B (wants C), "
                    "T3 holds C (wants A)."
                ),
            )
        elif self.scenario == "control_missing_booking":
            # One booking is missing (C is free) so fixed scans clear with zero yields.
            self._assign_tentative("T1", "A")
            self._assign_tentative("T2", "B")
            self.trains["T3"].requested_section = "C"
            self.trains["T3"].status = "waiting"
            self.trains["T3"].last_result = "no_booking_yet"
            self._refresh_blocked_states()
            self._record_event(
                event_type="control_loaded",
                actor="simulator",
                action="init_control_missing_booking",
                result="clearable_without_yield",
                message=(
                    "Control loaded: T1 holds A (wants B), T2 holds B (wants C), "
                    "T3 has no booking on C. Junction clears without yielding."
                ),
            )
        else:
            for tid in SCAN_ORDER:
                self.trains[tid].requested_section = self.trains[tid].route[0]
            self._record_event(
                event_type="empty_loaded",
                actor="simulator",
                action="init_empty",
                result="empty",
                message="Empty junction initialized.",
            )

        return self.get_state()

    def _assign_tentative(self, tid: TrainId, sid: SectionId) -> None:
        self.sections[sid].holder = tid
        self.sections[sid].state = "tentative"
        if sid not in self.trains[tid].held_sections:
            self.trains[tid].held_sections.append(sid)
        self.trains[tid].status = "holding"
        self.trains[tid].last_result = f"tentative_booking_{sid}"

    def _refresh_blocked_states(self) -> None:
        for tid in SCAN_ORDER:
            tr = self.trains[tid]
            if tr.completed:
                tr.requested_section = None
                tr.status = "completed"
                continue
            if tr.paused:
                tr.requested_section = None
                tr.status = "paused"
                continue
            nxt = tr.next_needed_section()
            tr.requested_section = nxt
            if nxt is None:
                continue
            sec = self.sections[nxt]
            if sec.holder is not None and sec.holder != tid:
                tr.status = "blocked"
                tr.last_result = f"blocked_on_{nxt}_by_{sec.holder}"
            elif tr.held_sections:
                tr.status = "holding"
            else:
                tr.status = "waiting"

    def _trains_completed_count(self) -> int:
        return sum(1 for t in self.trains.values() if t.completed)

    def _core_snapshot(self) -> dict[str, Any]:
        """Minimal snapshot stored on each event so the UI can replay fixed steps."""
        return {
            "state_version": self.state_version,
            "step": self.step,
            "sections": {k: v.to_dict() for k, v in self.sections.items()},
            "trains": {k: v.to_dict() for k, v in self.trains.items()},
            "crossing_sequence": list(self.crossing_sequence),
            "trains_completed": self._trains_completed_count(),
            "deadlocked": self.detect_cycle()["cycle_detected"],
            "all_completed": self._trains_completed_count() == len(SCAN_ORDER),
        }

    def _record_event(
        self,
        event_type: str,
        actor: str,
        action: str,
        result: str,
        message: str,
        blocked_request: dict[str, str] | None = None,
        crossing_train: TrainId | None = None,
    ) -> SimEvent:
        self._event_counter += 1
        evt = SimEvent(
            event_id=self._event_counter,
            state_version=self.state_version,
            step=self.step,
            event_type=event_type,
            actor=actor,
            action=action,
            result=result,
            message=message,
            trains_completed=self._trains_completed_count(),
            blocked_request=blocked_request,
            crossing_train=crossing_train,
            snapshot=self._core_snapshot(),
        )
        self.events.append(evt)
        return evt

    def detect_cycle(self) -> dict[str, Any]:
        """Compute explicit wait-for graph and deadlock cycle information."""
        wait_for: dict[str, str] = {}
        edges: list[dict[str, str]] = []
        for tid in SCAN_ORDER:
            tr = self.trains[tid]
            if tr.completed or tr.paused:
                continue
            nxt = tr.next_needed_section()
            if nxt is None:
                continue
            holder = self.sections[nxt].holder
            if holder is not None and holder != tid:
                wait_for[tid] = holder
                edges.append(
                    {
                        "waiting_train": tid,
                        "requested_section": nxt,
                        "blocking_train": holder,
                    }
                )

        # Find any directed cycle in wait_for (each node has out-degree <= 1).
        cycle_trains: list[str] = []
        visited_global: set[str] = set()
        for start in SCAN_ORDER:
            if start in visited_global or start not in wait_for:
                continue
            path: list[str] = []
            seen: dict[str, int] = {}
            cur: str | None = start
            while cur is not None and cur in wait_for:
                if cur in seen:
                    cycle_trains = path[seen[cur] :]
                    break
                if cur in visited_global:
                    break
                seen[cur] = len(path)
                path.append(cur)
                cur = wait_for[cur]
            visited_global.update(path)
            if cycle_trains:
                break

        cycle_detected = len(cycle_trains) > 0
        if cycle_detected:
            arrow_chain = " -> ".join(
                f"{e['waiting_train']} (wants {e['requested_section']})"
                for e in edges
                if e["waiting_train"] in cycle_trains
            )
            summary = (
                f"Deadlock cycle detected: {' -> '.join(cycle_trains + [cycle_trains[0]])}. "
                f"Blocked edges: {arrow_chain}. Yielding any one tentative booking breaks the cycle."
            )
        else:
            summary = "No deadlock cycle detected."

        return {
            "cycle_detected": cycle_detected,
            "cycle_trains": cycle_trains,
            "wait_for_edges": edges,
            "summary": summary,
        }

    def get_observation(self, mode: ObservationMode = "baseline") -> dict[str, Any]:
        """Return observation for the AI dispatcher.

        IMPORTANT EXPERIMENT INVARIANT:
        - 'baseline' returns per-train booking results only.
        - 'edges_only' adds only the raw who-waits-for-whom edges.
        - 'cycle_aware' adds the cycle classification and summary.
        """
        trains_payload = []
        for tid in SCAN_ORDER:
            tr = self.trains[tid]
            trains_payload.append(
                {
                    "train_id": tid,
                    "route": list(tr.route),
                    "held_sections": list(tr.held_sections),
                    "requested_section": tr.requested_section,
                    "status": tr.status,
                    "paused": tr.paused,
                    "completed": tr.completed,
                    "booking_result": tr.last_result,
                }
            )

        obs: dict[str, Any] = {
            "state_version": self.state_version,
            "step": self.step,
            "priority_train": self.priority_train,
            "trains_completed": self._trains_completed_count(),
            "all_completed": self._trains_completed_count() == len(SCAN_ORDER),
            "sections": {
                sid: {
                    "holder": sec.holder,
                    "state": sec.state,
                }
                for sid, sec in self.sections.items()
            },
            "trains": trains_payload,
        }

        if mode == "edges_only":
            obs["wait_for_edges"] = self.detect_cycle()["wait_for_edges"]
        elif mode == "cycle_aware":
            obs["deadlock_analysis"] = self.detect_cycle()

        return obs

    def get_state(self) -> dict[str, Any]:
        """Full UI/API state including events, cycle info, and priority metrics."""
        cycle_info = self.detect_cycle()
        priority_pos = (
            self.crossing_sequence.index(self.priority_train) + 1
            if self.priority_train in self.crossing_sequence
            else None
        )
        priority_delay = (priority_pos - 1) if priority_pos is not None else None
        return {
            "scenario": self.scenario,
            "priority_train": self.priority_train,
            "state_version": self.state_version,
            "step": self.step,
            "scan_order": list(SCAN_ORDER),
            "sections": {k: v.to_dict() for k, v in self.sections.items()},
            "trains": {k: v.to_dict() for k, v in self.trains.items()},
            "crossing_sequence": list(self.crossing_sequence),
            "trains_completed": self._trains_completed_count(),
            "all_completed": self._trains_completed_count() == len(SCAN_ORDER),
            "deadlocked": cycle_info["cycle_detected"],
            "cycle_info": cycle_info,
            "priority_crossing_position": priority_pos,
            "priority_delay": priority_delay,
            "events": [e.to_dict() for e in self.events],
        }

    def retry_request(self, train_id: str, actor: str = "agent") -> dict[str, Any]:
        """Attempt the train's next requested section (validated by simulator).

        A blocked booking is a valid business outcome, NOT an error.
        If the section is free and completes the route, crossing runs and then
        fixed T1, T2, T3 scans continue until completion or no progress.
        """
        if train_id not in self.trains:
            return {
                "ok": False,
                "action": f"retry_request({train_id})",
                "result": "invalid_train",
                "state_changed": False,
                "state_version": self.state_version,
                "trains_completed": self._trains_completed_count(),
                "message": f"Unknown train '{train_id}'. Expected T1, T2, or T3.",
            }

        tid: TrainId = train_id  # type: ignore[assignment]
        tr = self.trains[tid]
        prev_version = self.state_version
        self.step += 1

        if tr.completed:
            tr.last_result = "already_completed"
            evt = self._record_event(
                event_type="action_noop",
                actor=actor,
                action=f"retry_request({tid})",
                result="already_completed",
                message=f"{tid} already completed crossing; no state change.",
            )
            return {
                "ok": True,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": evt.message,
            }

        if tr.paused:
            tr.last_result = "paused_waiting_for_other_crossing"
            evt = self._record_event(
                event_type="action_blocked",
                actor=actor,
                action=f"retry_request({tid})",
                result="paused_until_crossing",
                message=f"{tid} is paused until another train crosses; request denied.",
            )
            return {
                "ok": True,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": evt.message,
            }

        nxt = tr.next_needed_section()
        if nxt is None:
            return {
                "ok": True,
                "action": f"retry_request({tid})",
                "result": "no_section_needed",
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": f"{tid} has no pending section request.",
            }

        sec = self.sections[nxt]
        if sec.holder is not None and sec.holder != tid:
            blocker = sec.holder
            tr.status = "blocked"
            tr.requested_section = nxt
            tr.last_result = f"blocked_on_{nxt}_by_{blocker}"
            evt = self._record_event(
                event_type="booking_blocked",
                actor=actor,
                action=f"retry_request({tid})",
                result=f"blocked_on_{nxt}_by_{blocker}",
                message=f"{tid} requested {nxt} but {blocker} holds it (state unchanged v{self.state_version}).",
                blocked_request={"train": tid, "section": nxt, "blocker": blocker},
            )
            return {
                "ok": True,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": evt.message,
            }

        # Section is free: acquire tentative booking!
        self.state_version += 1
        self._acquire_and_maybe_cross(tid, nxt, actor=actor, trigger=f"retry_request({tid})")
        self._run_fixed_scans(actor="simulator")
        self._refresh_blocked_states()
        return {
            "ok": True,
            "action": f"retry_request({tid})",
            "result": "acquired_and_scanned",
            "state_changed": True,
            "state_version": self.state_version,
            "prev_state_version": prev_version,
            "trains_completed": self._trains_completed_count(),
            "crossing_sequence": list(self.crossing_sequence),
            "message": f"{tid} acquired {nxt}; fixed scans completed.",
        }

    def yield_tentative(self, train_id: str, actor: str = "user") -> dict[str, Any]:
        """Release ONLY a tentative booking and pause the train until another crosses.

        Never releases an occupied section. Then runs fixed T1, T2, T3 scans
        until all finish or nothing changes.
        """
        if train_id not in self.trains:
            return {
                "ok": False,
                "action": f"yield_tentative({train_id})",
                "result": "invalid_train",
                "state_changed": False,
                "state_version": self.state_version,
                "trains_completed": self._trains_completed_count(),
                "message": f"Unknown train '{train_id}'. Expected T1, T2, or T3.",
            }

        tid: TrainId = train_id  # type: ignore[assignment]
        tr = self.trains[tid]
        prev_version = self.state_version
        self.step += 1

        if tr.completed:
            return {
                "ok": True,
                "action": f"yield_tentative({tid})",
                "result": "already_completed",
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": f"{tid} has already crossed.",
            }

        if not tr.held_sections:
            tr.last_result = "no_tentative_booking"
            evt = self._record_event(
                event_type="action_noop",
                actor=actor,
                action=f"yield_tentative({tid})",
                result="no_tentative_booking",
                message=f"{tid} holds no tentative booking to release.",
            )
            return {
                "ok": True,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": evt.message,
            }

        # Safety invariant: never release an occupied section!
        occupied = [s for s in tr.held_sections if self.sections[s].state == "occupied"]
        if occupied:
            evt = self._record_event(
                event_type="safety_refusal",
                actor=actor,
                action=f"yield_tentative({tid})",
                result="refused_occupied_section",
                message=f"Safety rule: refused to release occupied section(s) {occupied} for {tid}.",
            )
            return {
                "ok": False,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "message": evt.message,
            }

        # Release tentative bookings and pause until another train crosses.
        released = list(tr.held_sections)
        for sid in released:
            self.sections[sid].holder = None
            self.sections[sid].state = "free"
        tr.held_sections = []
        tr.requested_section = None
        tr.paused = True
        tr.status = "paused"
        tr.last_result = f"yielded_{'_'.join(released)}_paused"

        self.state_version += 1
        self._refresh_blocked_states()
        self._record_event(
            event_type="yield_applied",
            actor=actor,
            action=f"yield_tentative({tid})",
            result=f"released_{'_'.join(released)}_paused",
            message=(
                f"{tid} yielded tentative booking {', '.join(released)} and paused "
                f"until another train crosses."
            ),
        )

        crossings_before = list(self.crossing_sequence)
        self._run_fixed_scans(actor="simulator")
        self._refresh_blocked_states()
        new_crossings = self.crossing_sequence[len(crossings_before) :]

        return {
            "ok": True,
            "action": f"yield_tentative({tid})",
            "result": (
                f"released_{'_'.join(released)}_crossed_{'_'.join(new_crossings)}"
                if new_crossings
                else f"released_{'_'.join(released)}_no_crossing"
            ),
            "released_sections": released,
            "new_crossings": new_crossings,
            "crossing_sequence": list(self.crossing_sequence),
            "state_changed": True,
            "state_version": self.state_version,
            "prev_state_version": prev_version,
            "trains_completed": self._trains_completed_count(),
            "all_completed": self._trains_completed_count() == len(SCAN_ORDER),
            "message": (
                f"{tid} yielded {', '.join(released)}. "
                + (
                    f"Crossings: {' -> '.join(new_crossings)}."
                    if new_crossings
                    else "No train could cross."
                )
            ),
        }

    def wait_step(self, actor: str = "agent") -> dict[str, Any]:
        """Advance one fixed scan step without releasing any booking."""
        prev_version = self.state_version
        self.step += 1
        crossings_before = list(self.crossing_sequence)
        progressed = self._run_fixed_scans(actor=actor)
        self._refresh_blocked_states()
        new_crossings = self.crossing_sequence[len(crossings_before) :]

        if not progressed:
            evt = self._record_event(
                event_type="wait_no_progress",
                actor=actor,
                action="wait_step()",
                result="no_progress",
                message=f"Fixed scan T1->T2->T3 made no progress (state unchanged v{self.state_version}).",
            )
            return {
                "ok": True,
                "action": evt.action,
                "result": evt.result,
                "state_changed": False,
                "state_version": self.state_version,
                "prev_state_version": prev_version,
                "trains_completed": self._trains_completed_count(),
                "crossing_sequence": list(self.crossing_sequence),
                "message": evt.message,
            }

        return {
            "ok": True,
            "action": "wait_step()",
            "result": f"progressed_crossed_{'_'.join(new_crossings)}" if new_crossings else "progressed",
            "state_changed": True,
            "state_version": self.state_version,
            "prev_state_version": prev_version,
            "trains_completed": self._trains_completed_count(),
            "crossing_sequence": list(self.crossing_sequence),
            "new_crossings": new_crossings,
            "message": f"Fixed scan cleared: {' -> '.join(new_crossings)}." if new_crossings else "Fixed scan made progress.",
        }

    def _acquire_and_maybe_cross(
        self, tid: TrainId, sid: SectionId, actor: str, trigger: str
    ) -> None:
        tr = self.trains[tid]
        self.sections[sid].holder = tid
        self.sections[sid].state = "tentative"
        tr.held_sections.append(sid)
        tr.last_result = f"reserved_{sid}"

        # Record booking acquisition before checking completion
        if len(tr.held_sections) < len(tr.route):
            tr.requested_section = tr.next_needed_section()
            tr.status = "holding"
            self._record_event(
                event_type="booking_acquired",
                actor=actor,
                action=trigger,
                result=f"reserved_{sid}",
                message=f"{tid} reserved tentative booking on {sid}.",
            )
            return

        # Both sections reserved! Transition to occupied, complete crossing, and release both.
        s1, s2 = tr.route
        self.sections[s1].state = "occupied"
        self.sections[s2].state = "occupied"
        tr.status = "crossing"
        tr.requested_section = None
        tr.last_result = f"crossing_{s1}{s2}"
        self._record_event(
            event_type="crossing_started",
            actor=actor,
            action=trigger,
            result=f"occupying_{s1}_{s2}",
            message=f"{tid} locked {s1} and {s2} and entered the junction.",
            crossing_train=tid,
        )

        # Complete crossing immediately and free both sections
        for s in tr.route:
            self.sections[s].holder = None
            self.sections[s].state = "free"
        tr.held_sections = []
        tr.completed = True
        tr.status = "completed"
        tr.crossing_order = len(self.crossing_sequence) + 1
        tr.last_result = f"crossed_{s1}{s2}_order_{tr.crossing_order}"
        self.crossing_sequence.append(tid)

        # Unpause any trains that yielded and were waiting for another train to cross
        unpaused: list[str] = []
        for other_id in SCAN_ORDER:
            other = self.trains[other_id]
            if other_id != tid and other.paused and not other.completed:
                other.paused = False
                other.status = "waiting"
                other.requested_section = other.next_needed_section()
                other.last_result = f"resumed_after_{tid}_crossed"
                unpaused.append(other_id)

        resume_msg = f" Resumed {', '.join(unpaused)}." if unpaused else ""
        self._record_event(
            event_type="train_crossed",
            actor="simulator",
            action=f"complete_crossing({tid})",
            result=f"crossed_order_{tr.crossing_order}",
            message=f"{tid} crossed {s1}->{s2} (#{tr.crossing_order}) and freed {s1}, {s2}.{resume_msg}",
            crossing_train=tid,
        )

    def _run_fixed_scans(self, actor: str = "simulator") -> bool:
        """Repeatedly scan T1, T2, T3 in fixed order until all finish or nothing changes."""
        any_progress = False
        # Each progressing pass acquires at least one of six route bookings.
        for _ in range(2 * len(SCAN_ORDER)):
            if self._trains_completed_count() == len(SCAN_ORDER):
                break
            pass_progress = False
            for tid in SCAN_ORDER:
                tr = self.trains[tid]
                if tr.completed or tr.paused:
                    continue
                nxt = tr.next_needed_section()
                if nxt is None:
                    continue
                sec = self.sections[nxt]
                if sec.holder is None:
                    self.state_version += 1
                    self._acquire_and_maybe_cross(
                        tid, nxt, actor=actor, trigger=f"scan_reserve({tid},{nxt})"
                    )
                    pass_progress = True
                    any_progress = True
                else:
                    tr.status = "blocked"
                    tr.requested_section = nxt
                    tr.last_result = f"blocked_on_{nxt}_by_{sec.holder}"
            if not pass_progress:
                break
        return any_progress


def recover_triangle(sim: JunctionSimulator, version: int, trigger: str, *,
                     stage=None, recorded_state=None) -> dict[str, Any]:
    def measure(name):
        return stage(name) if stage else nullcontext()

    with measure("validate_state"):
        if sim.priority_train not in SCAN_ORDER:
            return {"applied": False, "reason": "unknown priority"}
        before = sim.get_state()
        if recorded_state is not None and any(
            value != recorded_state.get(key) for key, value in before.items() if key != "events"
        ):
            return {"applied": False, "reason": "recorded state differs from starting fixture"}
        if trigger not in ("length_without_action", "malformed_tool"):
            return {"applied": False, "reason": "ineligible trigger"}
        if sim.state_version != version:
            return {"applied": False, "reason": "stale state"}
        if (sim.scenario != "deadlock_triangle" or not before["deadlocked"]
                or set(before["cycle_info"]["cycle_trains"]) != set(SCAN_ORDER)
                or any(section.state != "tentative" for section in sim.sections.values())):
            return {"applied": False, "reason": "requires three tentative cyclic bookings"}
        requested = sim.trains[sim.priority_train].next_needed_section()
        target = sim.sections[requested].holder
    with measure("yield") as span:
        action = sim.yield_tentative(target, actor="recovery_rule")
        if span:
            span.set_data("signal_zero.selected_train", target)
            span.set_data("signal_zero.state_version_before", version)
            span.set_data("signal_zero.state_version_after", sim.state_version)
    with measure("verify") as span:
        after = sim.get_state()
        success = after["all_completed"] and after["priority_crossing_position"] == 1
        if span:
            span.set_data("signal_zero.express_rank", after["priority_crossing_position"])
            span.set_data("signal_zero.crossing_order", after["crossing_sequence"])
            span.set_data("signal_zero.assisted_success", success)
        return {"applied": action["state_changed"], "trigger": trigger, "target": target,
                "before": before, "after": after, "model_success": False, "assisted_success": success}


def run_priority_holder_rule(
    scenario: ScenarioId = "deadlock_triangle",
    priority_train: TrainId = "T2",
) -> dict[str, Any]:
    """Simple deterministic rule: yield the train holding the priority train's requested section."""
    sim = JunctionSimulator(scenario=scenario, priority_train=priority_train)
    actions_taken: list[dict[str, Any]] = []

    if sim.scenario == "control_missing_booking":
        res = sim.wait_step(actor="rule")
        actions_taken.append(res)
    else:
        for _ in range(6):
            if sim._trains_completed_count() == len(SCAN_ORDER):
                break
            p_train = sim.trains[priority_train]
            req = p_train.next_needed_section()
            target_to_yield: TrainId | None = None
            if req is not None:
                holder = sim.sections[req].holder
                if holder is not None and holder != priority_train:
                    target_to_yield = holder
            if target_to_yield is not None:
                res = sim.yield_tentative(target_to_yield, actor="rule")
            else:
                res = sim.wait_step(actor="rule")
            actions_taken.append(res)
            if not res.get("state_changed"):
                break

    state = sim.get_state()
    return {
        "strategy": "priority_holder_rule",
        "scenario": scenario,
        "priority_train": priority_train,
        "all_completed": state["all_completed"],
        "trains_completed": state["trains_completed"],
        "crossing_sequence": state["crossing_sequence"],
        "priority_crossing_position": state["priority_crossing_position"],
        "priority_delay": state["priority_delay"],
        "decisions": len(actions_taken),
        "retries_unchanged_state": 0,
        "tokens_total": 0,
        "estimated_cost_usd": 0.0,
        "wall_time_ms": 0.1,
        "actions": actions_taken,
        "final_state": state,
    }


def enumerate_90_schedules() -> dict[str, Any]:
    """Exact local enumeration of all 90 distinct sequences containing 2 turns each for T1, T2, T3.

    Start empty. Each turn attempts the next section in order AB, BC, or CA.
    A blocked train retains its first reservation. A completed crossing releases
    both immediately. After six turns, repeat fixed scans (T1, T2, T3) until
    completion or no progress.
    """
    base = ("T1", "T1", "T2", "T2", "T3", "T3")
    unique_seqs = sorted(set(permutations(base)))
    assert len(unique_seqs) == 90

    cyclic_count = 0
    cleared_count = 0
    cleared_after_yield_pause = 0
    sample_cyclic: list[str] = []

    def _run_sequence(seq: tuple[str, ...]) -> tuple[bool, JunctionSimulator]:
        sim = JunctionSimulator(scenario="empty", priority_train="T2")
        for tid_str in seq:
            tid: TrainId = tid_str  # type: ignore[assignment]
            tr = sim.trains[tid]
            if tr.completed:
                continue
            nxt = tr.next_needed_section()
            if nxt is None:
                continue
            if sim.sections[nxt].holder is None:
                sim._acquire_and_maybe_cross(tid, nxt, actor="enum", trigger=f"turn({tid})")
            else:
                tr.status = "blocked"
                tr.requested_section = nxt
        sim._run_fixed_scans(actor="enum")
        return sim._trains_completed_count() == 3, sim

    for seq in unique_seqs:
        cleared, sim = _run_sequence(seq)
        if cleared:
            cleared_count += 1
        else:
            cyclic_count += 1
            if len(sample_cyclic) < 5:
                sample_cyclic.append(" -> ".join(seq))
            # Verify pausing ANY one train after releasing its tentative booking clears every cycle.
            all_three_work = True
            for candidate in SCAN_ORDER:
                sim_copy = deepcopy(sim)
                if sim_copy.trains[candidate].held_sections:
                    sim_copy.yield_tentative(candidate, actor="enum")
                    if sim_copy._trains_completed_count() != 3:
                        all_three_work = False
            if all_three_work:
                cleared_after_yield_pause += 1

    return {
        "total_sequences": len(unique_seqs),
        "cyclic_cases": cyclic_count,
        "cleared_without_yield": cleared_count,
        "cyclic_cleared_by_yielding_any_train": cleared_after_yield_pause,
        "sample_cyclic_schedules": sample_cyclic,
        "disclaimer": (
            "Simulator check only. Measures neither AI behavior nor the probability "
            "of a real railway incident."
        ),
    }
