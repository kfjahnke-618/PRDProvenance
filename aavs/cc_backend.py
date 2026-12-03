"""Claude through the user's Claude Code login (no API key) - the "claude_code" agent mode.

Uses the Claude Agent SDK, which runs Claude Code headless and authenticates with
the account signed in via ``claude auth login``. Intended for personal development
and the class demo; a deployment for other users would use an API key ("claude" mode).

Same prompt, same check tools, same packet guardrails as the API mode. The SDK
session is locked down so the agent cannot do anything else:
  * ``tools=[]``             - no built-in tools: no shell, file access, web search or fetch;
  * the only tools are our read-only checks + submit_finding (an in-process MCP server);
  * ``setting_sources=[]``   - the user's personal Claude settings, hooks and CLAUDE.md are not loaded;
  * ``strict_mcp_config``    - no other MCP servers;
  * ``permission_mode="dontAsk"`` - anything not pre-approved is denied rather than prompted.
"""
import asyncio
import json
import os
import shutil
import subprocess
from functools import lru_cache

from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ClaudeSDKError, CLINotFoundError, ProcessError,
                              ResultMessage, TextBlock, create_sdk_mcp_server, query, tool)

from . import config, llm
from .agent import SYSTEM_PROMPT, TOOLS, ClaudePlanner

SERVER = "aavs"
TOOL_NAMES = [f"mcp__{SERVER}__{t['name']}" for t in TOOLS]


def _cli_path():
    import claude_agent_sdk
    bundled = os.path.join(os.path.dirname(claude_agent_sdk.__file__), "_bundled", "claude")
    return bundled if os.path.exists(bundled) else shutil.which("claude") or os.path.expanduser("~/.local/bin/claude")


@lru_cache(maxsize=1)
def logged_in() -> bool:
    """True when Claude Code is signed in (``claude auth login``)."""
    try:
        out = subprocess.run([_cli_path(), "auth", "status"], capture_output=True, text=True, timeout=20)
        return bool(json.loads(out.stdout).get("loggedIn"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def _options(model=None, effort=None, **kw) -> ClaudeAgentOptions:
    config.INSTANCE_DIR.mkdir(parents=True, exist_ok=True)
    return ClaudeAgentOptions(
        tools=[], setting_sources=[], strict_mcp_config=True, permission_mode="dontAsk",
        model=model or config.MODEL, effort=effort or config.EFFORT, cwd=str(config.INSTANCE_DIR), **kw)


async def _collect(prompt, options):
    result, texts = None, []
    async for msg in query(prompt=prompt, options=options):
        if isinstance(msg, AssistantMessage):
            texts += [b.text for b in msg.content if isinstance(b, TextBlock)]
        elif isinstance(msg, ResultMessage):
            result = msg
    if result is None:
        raise llm.LLMError("Claude Code returned no result.")
    # Running out of turns is not fatal: whatever findings were submitted are kept and the
    # rest of the claims are recorded as unchecked.
    if result.is_error and result.subtype != "error_max_turns":
        detail = "; ".join(result.errors or []) or (result.result or "")
        raise llm.LLMError(f"Claude Code error ({result.subtype}, HTTP {result.api_error_status}): {detail[:300]}")
    return result, texts


def _run(coro):
    try:
        return asyncio.run(coro)
    except llm.LLMError:
        raise
    except CLINotFoundError as e:
        raise llm.LLMError("Claude Code CLI not found. Install it and run `claude auth login`.") from e
    except ProcessError as e:
        raise llm.LLMError(f"Claude Code process failed (is `claude auth login` done?): {e}") from e
    except ClaudeSDKError as e:
        raise llm.LLMError(f"Claude Agent SDK error: {e}") from e


async def _with_timeout(coro, seconds):
    if not seconds:
        return await coro
    try:
        return await asyncio.wait_for(coro, seconds)
    except asyncio.TimeoutError as e:
        raise llm.LLMError(f"Claude call timed out after {seconds:g} s.") from e


def extract_json(system: str, prompt: str, schema: dict, model: str | None = None, timeout: float | None = None) -> dict:
    """Single structured-output call (claim extraction, the big picture)."""
    res, texts = _run(_with_timeout(_collect(prompt, _options(model=model, system_prompt=system, max_turns=4,
                                                              output_format={"type": "json_schema", "schema": schema})),
                                    timeout))
    if isinstance(res.structured_output, dict):
        return res.structured_output
    text = res.result or "".join(texts)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < 0:
        raise llm.LLMError("Claude Code did not return JSON for claim extraction.")
    return json.loads(text[start:end + 1])


def run_specialist(sp):
    """One source specialist (specialists.Specialist) through Claude Code: same lock-down, only its own two tools."""
    server_name = f"aavs_{sp.check_type}"

    def sdk_tool(spec):
        name = spec["name"]

        @tool(name, spec["description"], spec["input_schema"])
        async def handler(args):
            text, is_err = sp.handle_call(name, args)
            return {"content": [{"type": "text", "text": text}], "is_error": is_err}
        return handler

    def opts(**kw):
        server = create_sdk_mcp_server(server_name, tools=[sdk_tool(t) for t in sp.tools])
        return _options(model=config.MODEL_SPECIALIST, effort=config.EFFORT_SPECIALIST, system_prompt=sp.system(),
                        mcp_servers={server_name: server}, allowed_tools=[f"mcp__{server_name}__{t['name']}" for t in sp.tools],
                        max_turns=config.MAX_AGENT_TURNS, **kw)

    import time
    deadline = time.time() + config.SPECIALIST_TIMEOUT_S

    def left():
        r = deadline - time.time()
        if r <= 0:
            raise llm.LLMError(f"time limit of {config.SPECIALIST_TIMEOUT_S:g} s reached")
        return r
    res, _ = _run(_with_timeout(_collect(sp.opening_prompt(), opts()), left()))
    for _ in range(2):
        if not sp.pending():
            break
        res, _ = _run(_with_timeout(_collect(sp.nudge_text(), opts(resume=res.session_id)), left()))


class ClaudeCodePlanner(ClaudePlanner):
    mode = "claude_code"

    def _sdk_tool(self, spec):
        name = spec["name"]

        @tool(name, spec["description"], spec["input_schema"])
        async def handler(args):
            text, is_err = self.handle_call(name, args)
            return {"content": [{"type": "text", "text": text}], "is_error": is_err}
        return handler

    def _opts(self, **kw):
        server = create_sdk_mcp_server(SERVER, tools=[self._sdk_tool(t) for t in TOOLS])
        return _options(system_prompt=SYSTEM_PROMPT, mcp_servers={SERVER: server}, allowed_tools=TOOL_NAMES,
                        max_turns=config.MAX_AGENT_TURNS, **kw)

    def run(self):
        if not self.pending():
            return self.proposals
        res, _ = _run(_collect(self.opening_prompt(), self._opts()))
        for _ in range(2):            # same two reminders as the API mode
            if not self.pending():
                break
            res, _ = _run(_collect(self.nudge_text(), self._opts(resume=res.session_id)))
        return self.proposals
