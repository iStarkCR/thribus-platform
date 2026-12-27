#!/usr/bin/env bash
# ============================================================================
# Motor do chat (Claude Code) numa versão fixa, só da ponte
# ============================================================================
# A ponte usava o `claude` do PATH, o mesmo do Terminal: atualizar um mexia no outro, e o
# motor ficou parado na 2.1.201 (os apelidos opus/sonnet apontavam pra modelos velhos).
#
#   scripts/claude-engine.sh 2.1.358   instala e passa a usar (vale na próxima mensagem)
#   scripts/claude-engine.sh 2.1.201   volta: versão já baixada só troca o atalho
#   scripts/claude-engine.sh off       volta pro `claude` do PATH
#   scripts/claude-engine.sh           mostra o que está em uso
#
# Quem está respondendo termina no motor em que começou.
# ============================================================================
set -euo pipefail

DIR="$HOME/.thribus/engines"
LINK="$DIR/claude"
TEAM_ID="Q6L2SF6YDW" # Anthropic PBC
VERSION="${1:-}"

if [ -z "$VERSION" ]; then
  if [ -x "$LINK" ]; then echo "$("$LINK" --version) · $(readlink "$LINK")"; else echo "$(claude --version) · do PATH"; fi
  exit 0
fi
if [ "$VERSION" = "off" ]; then rm -f "$LINK"; echo "✅ A ponte volta a usar o claude do PATH ($(claude --version))"; exit 0; fi
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "❌ versão inválida: $VERSION"; exit 1; }

BIN="$DIR/claude-$VERSION"
mkdir -p "$DIR"
if [ ! -x "$BIN" ]; then
  NATIVE="$HOME/.local/share/claude/versions/$VERSION"
  TMP="$(mktemp -d)"
  trap 'rm -rf "$TMP"' EXIT
  if [ -x "$NATIVE" ]; then
    cp "$NATIVE" "$TMP/claude"
  else
    echo "⬇️  Baixando o Claude Code $VERSION…"
    PKG="@anthropic-ai/claude-code-darwin-$([ "$(uname -m)" = arm64 ] && echo arm64 || echo x64)"
    # só o binário assinado: nenhum script de instalação do pacote roda
    npm install --prefix "$TMP" --ignore-scripts --no-audit --no-fund --silent "$PKG@$VERSION" ||
      { echo "❌ não consegui baixar a $VERSION, nada foi trocado"; exit 1; }
    mv "$TMP/node_modules/$PKG/claude" "$TMP/claude"
  fi
  codesign --verify --strict "$TMP/claude" || { echo "❌ assinatura inválida, nada foi trocado"; exit 1; }
  [[ "$(codesign -dv "$TMP/claude" 2>&1)" == *"TeamIdentifier=$TEAM_ID"* ]] || { echo "❌ o binário não é da Anthropic, nada foi trocado"; exit 1; }
  [[ "$("$TMP/claude" --version)" == "$VERSION "* ]] || { echo "❌ o binário não é a $VERSION, nada foi trocado"; exit 1; }
  mv "$TMP/claude" "$BIN"
fi
ln -sfn "$BIN" "$LINK"
echo "✅ Motor do chat: $("$LINK" --version)"
