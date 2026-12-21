"""Claude via the Claude Code CLI (`claude -p`) with the Thribus OAuth token.

No API key: the planner runs on the same Claude subscription the Bukowiski
bridge uses (CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`). Installed into
freefall/providers by thribus-platform/integrations/freefall/apply.sh.

Spec: `claude-code:<model>` (haiku, sonnet, opus or a full model id).
Token: env CLAUDE_CODE_OAUTH_TOKEN, else the file in FREEFALL_CLAUDE_TOKEN_FILE
(default ~/.thribus/freefall-claude.env, a line CLAUDE_CODE_OAUTH_TOKEN=...).
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import AsyncIterator, Sequence

from .base import Frame, Message, ProviderError, StreamTiming, ToolSpec

DEFAULT_MODEL = "haiku"
TOKEN_FILE = Path(os.environ.get("FREEFALL_CLAUDE_TOKEN_FILE", "~/.thribus/freefall-claude.env")).expanduser()
SEARCH_DIRS = ("~/.local/bin", "/opt/homebrew/bin", "/usr/local/bin")


def _token() -> str | None:
    tok = os.environ.get("CLAUDE_CODE_OAUTH_TOKEN")
    if tok:
        return tok
    try:
        for line in TOKEN_FILE.read_text().splitlines():
            line = line.strip().removeprefix("export ").strip()
            if line.startswith("CLAUDE_CODE_OAUTH_TOKEN="):
                return line.split("=", 1)[1].strip().strip("'\"") or None
    except OSError:
        return None
    return None


def _claude_bin() -> str | None:
    explicit = os.environ.get("FREEFALL_CLAUDE_BIN")
    if explicit:
        return explicit if os.access(explicit, os.X_OK) else None
    path = os.pathsep.join(str(Path(d).expanduser()) for d in SEARCH_DIRS)
    return shutil.which("claude", path=path)


def build_input(messages: list[Message], images: Sequence[Frame]) -> tuple[str, str]:
    """(system prompt, one stream-json user line). The CLI takes user turns
    only, so earlier turns are folded into the text with their role."""
    system = "\n\n".join(m.content for m in messages if m.role == "system")
    turns = [m for m in messages if m.role != "system"]
    if len(turns) == 1:
        text = turns[0].content
    else:
        text = "\n\n".join(f"[{m.role}]\n{m.content}" for m in turns)
    content = [
        {"type": "image", "source": {"type": "base64", "media_type": f.mime, "data": f.b64()}} for f in images
    ]
    content.append({"type": "text", "text": text or "(no text)"})
    line = json.dumps({"type": "user", "message": {"role": "user", "content": content}})
    return system, line


class ClaudeCodeProvider:
    supports_images = True
    supports_audio_in = False

    def __init__(self, model: str):
        self.model = model or DEFAULT_MODEL
        self.name = f"claude-code:{self.model}"
        self.timing = StreamTiming()
        self._cwd = tempfile.mkdtemp(prefix="freefall-claude-")

    async def stream(
        self,
        messages: list[Message],
        *,
        images: Sequence[Frame] = (),
        tools: Sequence[ToolSpec] = (),
        max_tokens: int = 800,
    ) -> AsyncIterator[str]:
        self.timing = StreamTiming()
        token = _token()
        if not token:
            raise ProviderError(f"no Claude token (CLAUDE_CODE_OAUTH_TOKEN or {TOKEN_FILE})")
        exe = _claude_bin()
        if not exe:
            raise ProviderError("claude CLI not found (set FREEFALL_CLAUDE_BIN)")
        system, line = build_input(messages, images)
        args = [
            "-p",
            "--input-format", "stream-json",
            "--output-format", "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--model", self.model,
            "--tools", "",
            "--strict-mcp-config",
            "--setting-sources", "",
            "--disable-slash-commands",
            "--no-session-persistence",
        ]
        if system:
            args += ["--system-prompt", system]
        # Clean env: no inherited API keys or Claude Code session vars, so the
        # CLI authenticates with the subscription token only.
        env = {
            "HOME": os.environ.get("HOME", str(Path.home())),
            "USER": os.environ.get("USER", ""),
            "PATH": os.pathsep.join([str(Path(exe).parent), "/usr/bin", "/bin"]),
            "LANG": os.environ.get("LANG", "en_US.UTF-8"),
            "CLAUDE_CODE_OAUTH_TOKEN": token,
            "CC_MIRROR_SKIP": "1",
        }
        proc = await asyncio.create_subprocess_exec(
            exe, *args,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
            cwd=self._cwd,
            limit=16 * 1024 * 1024,
        )
        done = False
        try:
            proc.stdin.write(line.encode() + b"\n")
            await proc.stdin.drain()
            proc.stdin.close()
            self.timing.mark_headers()
            async for raw in proc.stdout:
                try:
                    ev = json.loads(raw)
                except ValueError:
                    continue
                kind = ev.get("type")
                if kind == "stream_event":
                    e = ev.get("event") or {}
                    if e.get("type") == "content_block_delta":
                        d = e.get("delta") or {}
                        text = d.get("text") if d.get("type") == "text_delta" else None
                        if text:
                            self.timing.mark_token()
                            yield text
                    elif e.get("type") == "message_delta":
                        if (e.get("delta") or {}).get("stop_reason") == "max_tokens":
                            self.timing.truncated = True
                elif kind == "result":
                    usage = ev.get("usage") or {}
                    self.timing.input_tokens = usage.get("input_tokens")
                    self.timing.output_tokens = usage.get("output_tokens")
                    if ev.get("is_error"):
                        raise ProviderError(f"Claude CLI error: {str(ev.get('result') or ev.get('subtype'))[:200]}")
                    self.timing.mark_done()
                    done = True
                    return
            err = (await proc.stderr.read()).decode(errors="replace").strip()
            raise ProviderError(f"Claude CLI ended without a result: {err[-300:] or 'no output'}")
        finally:
            if proc.returncode is None:
                if not done:
                    proc.kill()
                try:
                    await asyncio.wait_for(proc.wait(), 5)
                except asyncio.TimeoutError:
                    proc.kill()


def create(model: str, config) -> ClaudeCodeProvider:
    return ClaudeCodeProvider(model)
