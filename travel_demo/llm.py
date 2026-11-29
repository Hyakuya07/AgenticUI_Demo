"""Provider-agnostic LLM client.

Reads settings from the .env in the GenUI_For_Agents folder root. Azure OpenAI is the
default; any OpenAI-compatible endpoint works with LLM_PROVIDER=openai. Common alternate
variable names are accepted so an existing .env usually works unchanged.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

from dotenv import load_dotenv
from openai import AsyncAzureOpenAI, AsyncOpenAI

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / ".env")          # GenUI_For_Agents/.env (primary)
load_dotenv(ROOT.parent / ".env")   # parent folder fallback; never overrides


def _env(*names: str, default: str = "") -> str:
    for n in names:
        v = os.getenv(n, "").strip()
        if v:
            return v
    return default


@dataclass
class LLMConfig:
    provider: str
    model: str          # Azure: deployment name
    endpoint: str
    configured: bool
    missing: list[str]


def load_config() -> LLMConfig:
    provider = _env("LLM_PROVIDER", default="azure").lower()
    if provider == "azure":
        vals = {
            "AZURE_OPENAI_API_KEY": _env("AZURE_OPENAI_API_KEY", "AZURE_OPENAI_KEY", "AZURE_API_KEY"),
            "AZURE_OPENAI_ENDPOINT": _env("AZURE_OPENAI_ENDPOINT", "AZURE_ENDPOINT", "AZURE_API_BASE"),
            "AZURE_OPENAI_DEPLOYMENT": _env(
                "AZURE_OPENAI_DEPLOYMENT", "AZURE_OPENAI_DEPLOYMENT_NAME",
                "AZURE_OPENAI_MODEL", "AZURE_DEPLOYMENT", "AZURE_OPENAI_CHAT_DEPLOYMENT_NAME",
            ),
        }
        missing = [k for k, v in vals.items() if not v]
        return LLMConfig("azure", vals["AZURE_OPENAI_DEPLOYMENT"], vals["AZURE_OPENAI_ENDPOINT"], not missing, missing)
    key = _env("OPENAI_API_KEY")
    return LLMConfig(
        "openai", _env("OPENAI_MODEL", default="gpt-4o-mini"),
        _env("OPENAI_BASE_URL", default="https://api.openai.com/v1"),
        bool(key), [] if key else ["OPENAI_API_KEY"],
    )


def make_client() -> tuple[AsyncOpenAI, str]:
    """Returns (client, model). Azure's `model` is the deployment name."""
    cfg = load_config()
    if not cfg.configured:
        raise RuntimeError(f"LLM not configured; missing in .env: {', '.join(cfg.missing)}")
    if cfg.provider == "azure":
        endpoint = cfg.endpoint.rstrip("/")
        key = _env("AZURE_OPENAI_API_KEY", "AZURE_OPENAI_KEY", "AZURE_API_KEY")
        if endpoint.endswith("/openai/v1"):
            # Azure "v1" GA surface: plain OpenAI client, no api-version needed.
            return AsyncOpenAI(api_key=key, base_url=endpoint + "/"), cfg.model
        version = _env("AZURE_OPENAI_API_VERSION", "OPENAI_API_VERSION", "AZURE_API_VERSION", default="2024-10-21")
        return AsyncAzureOpenAI(api_key=key, azure_endpoint=endpoint, api_version=version), cfg.model
    return AsyncOpenAI(api_key=_env("OPENAI_API_KEY"), base_url=cfg.endpoint), cfg.model
