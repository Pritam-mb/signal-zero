"""Environment-driven configuration for SIGNAL ZERO backend."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _load_dotenv(env_path: Path) -> None:
    """Lightweight .env loader (no external dependency required)."""
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_BACKEND_DIR = Path(__file__).resolve().parent.parent
_load_dotenv(_BACKEND_DIR / ".env")
_load_dotenv(_BACKEND_DIR.parent / ".env")


@dataclass(frozen=True)
class Settings:
    sentry_dsn: str
    sentry_environment: str
    sentry_release: str
    sentry_traces_sample_rate: float
    sentry_org_slug: str
    llm_provider: str
    llm_base_url: str
    llm_api_key: str
    llm_model: str
    llm_temperature: float
    llm_timeout_s: float
    # Estimated pricing per 1M tokens (USD) for cost accounting
    price_input_per_1m: float
    price_output_per_1m: float
    max_decisions: int
    results_dir: Path
    llm_max_output_tokens: int | None = None
    llm_reasoning_effort: str | None = None


def get_settings() -> Settings:
    # Auto-detect available API key without hardcoding any secret.
    explicit_key = os.getenv("LLM_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    modelscope_key = os.getenv("MODELSCOPE_API_KEY", "").strip()

    if explicit_key:
        api_key = explicit_key
        provider = os.getenv("LLM_PROVIDER", "openai-compatible")
        base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1")
        model = os.getenv("LLM_MODEL", "gpt-4o-mini")
        p_in = float(os.getenv("LLM_PRICE_INPUT_PER_1M", "0.15"))
        p_out = float(os.getenv("LLM_PRICE_OUTPUT_PER_1M", "0.60"))
    elif openai_key:
        api_key = openai_key
        provider = os.getenv("LLM_PROVIDER", "openai")
        base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1")
        model = os.getenv("LLM_MODEL", "gpt-4o-mini")
        p_in = float(os.getenv("LLM_PRICE_INPUT_PER_1M", "0.15"))
        p_out = float(os.getenv("LLM_PRICE_OUTPUT_PER_1M", "0.60"))
    elif modelscope_key:
        api_key = modelscope_key
        provider = os.getenv("LLM_PROVIDER", "").strip() or "modelscope"
        base_url = os.getenv("LLM_BASE_URL", "").strip() or "https://api-inference.modelscope.cn/v1"
        model = os.getenv("LLM_MODEL", "").strip() or "Qwen/Qwen3.5-35B-A3B"
        p_in = float(os.getenv("LLM_PRICE_INPUT_PER_1M", "0.10") or "0.10")
        p_out = float(os.getenv("LLM_PRICE_OUTPUT_PER_1M", "0.30") or "0.30")
    else:
        api_key = ""
        provider = os.getenv("LLM_PROVIDER", "unconfigured")
        base_url = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1")
        model = os.getenv("LLM_MODEL", "gpt-4o-mini")
        p_in = float(os.getenv("LLM_PRICE_INPUT_PER_1M", "0.15"))
        p_out = float(os.getenv("LLM_PRICE_OUTPUT_PER_1M", "0.60"))

    sentry_env = os.getenv("SENTRY_ENVIRONMENT", "development").strip()
    default_trace_rate = "1.0" if sentry_env.lower() in ("development", "dev", "local") else "0.1"
    return Settings(
        sentry_dsn=os.getenv("SENTRY_DSN", "").strip(),
        sentry_environment=sentry_env,
        sentry_release=os.getenv("SENTRY_RELEASE", "signal-zero@0.1.0").strip(),
        sentry_traces_sample_rate=float(
            os.getenv("SENTRY_TRACES_SAMPLE_RATE", default_trace_rate).strip() or default_trace_rate
        ),
        sentry_org_slug=os.getenv("SENTRY_ORG_SLUG", "js-mastery-40c").strip(),
        llm_provider=provider,
        llm_base_url=base_url.rstrip("/"),
        llm_api_key=api_key,
        llm_model=model,
        llm_temperature=float(os.getenv("LLM_TEMPERATURE", "0.2")),
        llm_timeout_s=float(os.getenv("LLM_TIMEOUT_S", "45")),
        price_input_per_1m=p_in,
        price_output_per_1m=p_out,
        max_decisions=int(os.getenv("MAX_DECISIONS", "6")),
        results_dir=_BACKEND_DIR / "results",
        llm_max_output_tokens=(
            int(os.environ["LLM_MAX_OUTPUT_TOKENS"])
            if os.getenv("LLM_MAX_OUTPUT_TOKENS", "").strip()
            else None
        ),
        llm_reasoning_effort=(
            os.environ["LLM_REASONING_EFFORT"].strip()
            if os.getenv("LLM_REASONING_EFFORT", "").strip()
            else None
        ),
    )


def estimate_cost_usd(
    input_tokens: int, output_tokens: int, settings: Settings | None = None
) -> float:
    s = settings or get_settings()
    cost = (
        (input_tokens / 1_000_000.0) * s.price_input_per_1m
        + (output_tokens / 1_000_000.0) * s.price_output_per_1m
    )
    return round(cost, 8)
