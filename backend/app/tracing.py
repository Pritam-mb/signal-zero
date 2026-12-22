"""Sentry Agent Tracing integration + local span mirror for UI waterfall.

Uses Sentry SDK 2.x OpenTelemetry-aligned GenAI semantic conventions:
  - gen_ai.invoke_agent  (root agent span)
  - gen_ai.chat          (model call span)
  - gen_ai.execute_tool  (tool call span, sibling to gen_ai.chat!)
"""

from __future__ import annotations

import json
import time
import uuid
from contextlib import contextmanager
from typing import Any, Iterator

import sentry_sdk
from sentry_sdk.ai import set_conversation_id
from sentry_sdk.consts import OP

from app.config import Settings

_SENTRY_INITIALIZED = False
_SENTRY_CLOUD_ENABLED = False


def init_sentry(settings: Settings) -> bool:
    """Initialize Sentry SDK. Returns True if real cloud DSN is active."""
    global _SENTRY_INITIALIZED, _SENTRY_CLOUD_ENABLED
    if _SENTRY_INITIALIZED:
        return _SENTRY_CLOUD_ENABLED

    _SENTRY_INITIALIZED = True
    if settings.sentry_dsn:
        sentry_sdk.init(
            dsn=settings.sentry_dsn,
            environment=settings.sentry_environment,
            release=settings.sentry_release,
            traces_sample_rate=settings.sentry_traces_sample_rate,
            data_collection={
                "gen_ai": {"inputs": True, "outputs": True},
            },
        )
        _SENTRY_CLOUD_ENABLED = True
    else:
        # Initialize with empty DSN disabled so start_span / start_transaction
        # still work cleanly without errors, while local mirror captures exact spans.
        sentry_sdk.init(
            dsn="",
            traces_sample_rate=1.0,
        )
        _SENTRY_CLOUD_ENABLED = False
    return _SENTRY_CLOUD_ENABLED


def is_sentry_cloud_enabled() -> bool:
    return _SENTRY_CLOUD_ENABLED


def _safe_json(value: Any, max_len: int = 4000) -> str:
    if isinstance(value, str):
        s = value
    else:
        try:
            s = json.dumps(value, ensure_ascii=False)
        except Exception:
            s = str(value)
    if len(s) > max_len:
        return s[:max_len] + "...(truncated)"
    return s


class CapturedSpan:
    """Mirrors a live Sentry span so the demo UI can inspect exact attributes."""

    def __init__(
        self,
        trace_id: str,
        span_id: str,
        parent_span_id: str | None,
        op: str,
        name: str,
        start_epoch_ms: float,
        rel_start_ms: float,
        sentry_span: Any,
    ) -> None:
        self.trace_id = trace_id
        self.span_id = span_id
        self.parent_span_id = parent_span_id
        self.op = op
        self.name = name
        self.start_epoch_ms = start_epoch_ms
        self.rel_start_ms = rel_start_ms
        self.duration_ms: float = 0.0
        self.status: str = "ok"
        self.attributes: dict[str, Any] = {}
        self._sentry_span = sentry_span

    def set_data(self, key: str, value: Any) -> None:
        if value is None:
            return
        self.attributes[key] = value
        if self._sentry_span is not None:
            try:
                if hasattr(self._sentry_span, "set_attribute"):
                    self._sentry_span.set_attribute(key, value)
                elif hasattr(self._sentry_span, "set_data"):
                    self._sentry_span.set_data(key, value)
            except Exception:
                pass

    def set_tag(self, key: str, value: str) -> None:
        self.attributes[f"tag.{key}"] = value
        if self._sentry_span is not None:
            try:
                if hasattr(self._sentry_span, "set_attribute"):
                    self._sentry_span.set_attribute(key, value)
                elif hasattr(self._sentry_span, "set_tag"):
                    self._sentry_span.set_tag(key, value)
            except Exception:
                pass

    def set_status(self, status: str) -> None:
        self.status = status
        if self._sentry_span is not None:
            try:
                if hasattr(self._sentry_span, "set_status"):
                    self._sentry_span.set_status(status)
                elif hasattr(self._sentry_span, "status"):
                    self._sentry_span.status = status
            except Exception:
                pass

    def to_dict(self) -> dict[str, Any]:
        return {
            "trace_id": self.trace_id,
            "span_id": self.span_id,
            "parent_span_id": self.parent_span_id,
            "op": self.op,
            "name": self.name,
            "start_epoch_ms": round(self.start_epoch_ms, 2),
            "rel_start_ms": round(self.rel_start_ms, 2),
            "duration_ms": round(self.duration_ms, 2),
            "status": self.status,
            "attributes": self.attributes,
        }


class TraceRecorder:
    """Records nested Sentry GenAI spans with exact sibling structure."""

    def __init__(self, conversation_id: str, settings: Settings) -> None:
        self.conversation_id = conversation_id
        self.settings = settings
        self.sentry_cloud_enabled = init_sentry(settings)
        self.trace_id: str = uuid.uuid4().hex
        self.spans: list[CapturedSpan] = []
        self._origin_perf: float = time.perf_counter()
        self._stack: list[CapturedSpan] = []

    def _rel_ms(self) -> float:
        return (time.perf_counter() - self._origin_perf) * 1000.0

    @contextmanager
    def _open_sdk_span(
        self, op: str, name: str, is_root: bool = False
    ) -> Iterator[Any]:
        """Support both Sentry SDK 3.x (OTel-native start_span) and 2.x (start_transaction)."""
        if is_root and hasattr(sentry_sdk, "new_trace"):
            # Ensure each agent invocation gets its own dedicated trace_id in SDK 3.x.
            sentry_sdk.new_trace()
        if is_root and hasattr(sentry_sdk, "start_transaction"):
            with sentry_sdk.start_transaction(op=op, name=name) as sp:
                yield sp
        elif hasattr(sentry_sdk, "start_span"):
            try:
                kwargs: dict[str, Any] = {
                    "name": name,
                    "attributes": {"sentry.op": op},
                }
                if is_root:
                    kwargs["parent_span"] = None
                context = sentry_sdk.start_span(**kwargs)
            except TypeError:
                context = sentry_sdk.start_span(op=op, name=name)
            with context as sp:
                yield sp
        else:
            yield None

    def start_agent_span(self, name: str, attributes: dict[str, Any] | None = None):
        return self.start_root_span(name, OP.GEN_AI_INVOKE_AGENT, attributes)

    @contextmanager
    def start_root_span(
        self,
        name: str,
        op: str,
        attributes: dict[str, Any] | None = None,
    ) -> Iterator[CapturedSpan]:
        if op == OP.GEN_AI_INVOKE_AGENT:
            set_conversation_id(self.conversation_id)
        with self._open_sdk_span(op=op, name=name, is_root=True) as txn:
            real_trace_id = getattr(txn, "trace_id", None)
            if real_trace_id:
                self.trace_id = real_trace_id
            real_span_id = getattr(txn, "span_id", None) or uuid.uuid4().hex[:16]
            captured = CapturedSpan(
                trace_id=self.trace_id,
                span_id=real_span_id,
                parent_span_id=None,
                op=op,
                name=name,
                start_epoch_ms=time.time() * 1000.0,
                rel_start_ms=self._rel_ms(),
                sentry_span=txn,
            )
            captured.set_data("sentry.op", op)
            if op == OP.GEN_AI_INVOKE_AGENT:
                captured.set_data("gen_ai.operation.name", "invoke_agent")
                captured.set_data("gen_ai.conversation.id", self.conversation_id)
            if attributes:
                for k, v in attributes.items():
                    captured.set_data(k, v)
            self.spans.append(captured)
            self._stack.append(captured)
            t0 = time.perf_counter()
            try:
                yield captured
            except Exception as exc:
                captured.set_status("error")
                if "error.type" not in captured.attributes:
                    captured.set_data("error.type", type(exc).__name__)
                raise
            finally:
                captured.duration_ms = (time.perf_counter() - t0) * 1000.0
                self._stack.pop()


    @contextmanager
    def start_child_span(
        self,
        op: str,
        name: str,
        attributes: dict[str, Any] | None = None,
    ) -> Iterator[CapturedSpan]:
        parent = self._stack[-1] if self._stack else None
        with self._open_sdk_span(op=op, name=name, is_root=False) as sp:
            real_span_id = getattr(sp, "span_id", None) or uuid.uuid4().hex[:16]
            captured = CapturedSpan(
                trace_id=self.trace_id,
                span_id=real_span_id,
                parent_span_id=parent.span_id if parent else None,
                op=op,
                name=name,
                start_epoch_ms=time.time() * 1000.0,
                rel_start_ms=self._rel_ms(),
                sentry_span=sp,
            )
            captured.set_data("sentry.op", op)
            if attributes:
                for k, v in attributes.items():
                    captured.set_data(k, v)
            self.spans.append(captured)
            self._stack.append(captured)
            t0 = time.perf_counter()
            try:
                yield captured
            except Exception as exc:
                captured.set_status("error")
                if "error.type" not in captured.attributes:
                    captured.set_data("error.type", type(exc).__name__)
                raise
            finally:
                captured.duration_ms = (time.perf_counter() - t0) * 1000.0
                self._stack.pop()

    def build_sentry_trace_url(self) -> str | None:
        if not self.sentry_cloud_enabled:
            return None
        org = self.settings.sentry_org_slug
        if org:
            return f"https://{org}.sentry.io/explore/traces/trace/{self.trace_id}/"
        return f"https://sentry.io/explore/traces/trace/{self.trace_id}/"

    def to_dict(self) -> dict[str, Any]:
        return {
            "trace_id": self.trace_id,
            "conversation_id": self.conversation_id,
            "sentry_cloud_enabled": self.sentry_cloud_enabled,
            "sentry_trace_url": self.build_sentry_trace_url(),
            "span_count": len(self.spans),
            "spans": [s.to_dict() for s in self.spans],
        }


def serialize_for_span(value: Any) -> str:
    return _safe_json(value)


def flush_batch() -> None:
    if is_sentry_cloud_enabled():
        sentry_sdk.flush(timeout=10)
        print("Sentry flush returned. Remote ingestion requires a separate lookup.")
