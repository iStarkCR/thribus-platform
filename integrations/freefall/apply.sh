#!/usr/bin/env bash
# ============================================================================
# Freefall na estrutura Thribus — planner = Claude via CLI (token do Bukowiski)
# ============================================================================
# Aplica no checkout do freefall (~/.thribus/freefall) o provider `claude-code`
# (claude -p + CLAUDE_CODE_OAUTH_TOKEN, sem chave de API), registra no app como
# "Claude (Thribus)", recompila, instala em /Applications e seleciona no app.
# Idempotente: rodar de novo só reaplica o que faltar.
#
#   bash integrations/freefall/apply.sh            # aplica + build + instala
#   FREEFALL_MODEL=sonnet bash .../apply.sh        # modelo do planner (default haiku)
# ============================================================================
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
FF="${FREEFALL_DIR:-$HOME/.thribus/freefall}"
TOKEN_FILE="$HOME/.thribus/freefall-claude.env"
BRIDGE_ENV="$HOME/.thribus/bukowiski-bridge.env"
MODEL="${FREEFALL_MODEL:-haiku}"

[ -d "$FF/src/freefall/providers" ] || { echo "❌ freefall não encontrado em $FF"; exit 1; }

echo "🔐 Token do Claude (só o CLAUDE_CODE_OAUTH_TOKEN, arquivo 0600)…"
if [ ! -s "$TOKEN_FILE" ]; then
  [ -f "$BRIDGE_ENV" ] || { echo "❌ $BRIDGE_ENV não encontrado"; exit 1; }
  ( umask 077; grep -E '^(export )?CLAUDE_CODE_OAUTH_TOKEN=' "$BRIDGE_ENV" | tail -1 | sed 's/^export //' > "$TOKEN_FILE" )
  [ -s "$TOKEN_FILE" ] || { rm -f "$TOKEN_FILE"; echo "❌ CLAUDE_CODE_OAUTH_TOKEN não está em $BRIDGE_ENV"; exit 1; }
fi
chmod 600 "$TOKEN_FILE"

echo "🧩 Provider claude-code no brain…"
cp "$HERE/claude_code.py" "$FF/src/freefall/providers/claude_code.py"
"$FF/.venv/bin/python" -I - "$FF" <<'PY'
import re, sys
from pathlib import Path
ff = Path(sys.argv[1])

def patch(rel, anchor, insert, marker):
    p = ff / rel
    s = p.read_text()
    if marker in s:
        return
    if anchor not in s:
        sys.exit(f"❌ âncora não encontrada em {rel}: {anchor!r}")
    p.write_text(s.replace(anchor, anchor + insert, 1))
    print(f"   patch: {rel}")

patch("src/freefall/providers/__init__.py",
      '    "codex": "chatgpt",\n',
      '    "claude-code": "claude_code",  # Thribus: Claude via CLI, sem API key\n',
      '"claude-code"')
patch("src/freefall/cli.py",
      '        "codex",\n        "parakeet",\n',
      '        "claude-code",  # Thribus: token OAuth do CLI, não API key\n',
      '"claude-code",  # Thribus')
patch("app/Sources/FreefallCore/BrainLaunch.swift",
      '                 defaultModel: "deepseek-flash", keyHint: "platform.deepseek.com/api_keys"),\n',
      '        Provider(name: "Claude (Thribus)", vendor: "claude-code", keyAccount: nil,\n'
      '                 defaultModel: "haiku", keyHint: "Claude da Thribus pelo CLI (token do Bukowiski), sem chave de API"),\n',
      'vendor: "claude-code"')

# Monitor ultrawide (5120x1440): 1280 px vira 1280x358 e o clique erra. 1568 é o
# maior lado que o Claude aproveita; os 3 defaults têm que bater (captura x clique).
for rel, old, new in [
    ("app/Sources/FreefallCore/Mapping.swift", "scale: Double, maxEdge: Int = 1280)", "scale: Double, maxEdge: Int = 1568)"),
    ("app/Sources/FreefallClient/Capture.swift", "public var maxEdge: Int = 1280", "public var maxEdge: Int = 1568"),
    ("app/Sources/FreefallClient/Displays.swift", "DisplayGeometry, maxEdge: Int = 1280)", "DisplayGeometry, maxEdge: Int = 1568)"),
]:
    p = ff / rel
    s = p.read_text()
    if new not in s:
        if old not in s:
            sys.exit(f"❌ âncora não encontrada em {rel}: {old!r}")
        p.write_text(s.replace(old, new, 1))
        print(f"   patch: {rel} (maxEdge 1568)")
PY

echo "🏗️  Recompilando o Freefall.app…"
(cd "$FF" && make app > "$HOME/.thribus/freefall-build.log" 2>&1) || { echo "❌ build falhou — veja ~/.thribus/freefall-build.log"; exit 1; }

echo "📦 Instalando em /Applications…"
osascript -e 'tell application id "ai.freefall.app" to quit' >/dev/null 2>&1 || true
sleep 2
rm -rf /Applications/Freefall.app
cp -R "$FF/app/build/Freefall.app" /Applications/

echo "⚙️  Selecionando Claude (Thribus) · $MODEL no app…"
defaults write ai.freefall.app provider -string "Claude (Thribus)"
defaults write ai.freefall.app model -string "$MODEL"

open /Applications/Freefall.app
echo "✅ Pronto. Freefall usa claude-code:$MODEL (sem chave de API)."
