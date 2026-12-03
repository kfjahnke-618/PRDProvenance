"""Thin wrapper around the Anthropic SDK (PRD 5.2, 6.3)."""
import anthropic

from . import config

_client = None


class LLMError(Exception):
    pass


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(max_retries=4, timeout=600.0)
    return _client


def create(**kwargs):
    """messages.create with server-side refusal fallbacks and a typed error chain."""
    effort = kwargs.pop("effort", None) or config.EFFORT
    kwargs.setdefault("model", config.MODEL)
    kwargs.setdefault("max_tokens", 16000)
    kwargs.setdefault("output_config", {})
    kwargs["output_config"].setdefault("effort", effort)
    timeout = kwargs.pop("timeout", None)       # per-call limit; our own retry loop handles a hung call
    cl = client() if timeout is None else client().with_options(timeout=timeout, max_retries=0)
    try:
        if config.USE_FALLBACKS:
            resp = cl.beta.messages.create(betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs)
        else:
            resp = cl.messages.create(**kwargs)
    except anthropic.AuthenticationError as e:
        raise LLMError("Anthropic authentication failed - set ANTHROPIC_API_KEY.") from e
    except anthropic.BadRequestError as e:
        raise LLMError(f"Bad request to Claude: {e.message}") from e
    except anthropic.RateLimitError as e:
        raise LLMError("Rate limited by the Anthropic API after retries.") from e
    except anthropic.APIStatusError as e:
        raise LLMError(f"Anthropic API error {e.status_code}: {e.message}") from e
    except anthropic.APITimeoutError as e:
        raise LLMError("Claude call timed out.") from e
    except anthropic.APIConnectionError as e:
        raise LLMError("Could not reach the Anthropic API.") from e
    if resp.stop_reason == "refusal":
        cat = getattr(getattr(resp, "stop_details", None), "category", None)
        raise LLMError(f"Claude declined the request (category: {cat}).")
    return resp


def text_of(resp) -> str:
    return "".join(b.text for b in resp.content if b.type == "text")
