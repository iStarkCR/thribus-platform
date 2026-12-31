#!/usr/bin/env bash
# ============================================================================
# Deploy do bridge do Bukowiski — repo → ~/.thribus/bridge (SEGURO)
# ============================================================================
# A cópia que RODA (via launchd) é ~/.thribus/bridge/bukowiski-bridge.mjs.
# Este script mantém repo e produção em sincronia sem risco de apagar lógica:
#   1. valida a sintaxe do repo ANTES de tocar em qualquer coisa
#   2. faz backup datado da cópia de produção
#   3. copia repo → produção e revalida
#   4. só então reinicia o serviço (launchctl)
#
# Regra de ouro: o repo (scripts/bukowiski-bridge.mjs) é a FONTE DA VERDADE.
# Editou a lógica do bridge? Edite no repo e rode este script. Nunca edite só a
# cópia de produção (foi assim que repo e prod divergiram).
# ============================================================================
set -euo pipefail

REPO_DIR="$(cd "$(dirname "$0")/.." && pwd)/scripts"
PROD_DIR="$HOME/.thribus/bridge"
LABEL="com.thribus.bukowiski-bridge"
# A ponte importa os módulos de memória por caminho relativo — os três sobem juntos
# (antes só a ponte era copiada e o memory.mjs de produção divergia do repo).
# Idem o motor GPT (codex-engine) e a trava por pasta (key-lock).
FILES=(bukowiski-bridge.mjs memory.mjs cortex-memory.mjs compaction.mjs codex-engine.mjs key-lock.mjs engine-swap.mjs steering.mjs claude-run.mjs session-cost.mjs run-progress.mjs artifacts.mjs local-files.mjs to-team.mjs chat-images.mjs gpt-relay.mjs mcp-relay.mjs ask-relay.mjs other-chat-relay.mjs plan-gate.mjs turn-extras.mjs work-files.mjs transcript-folder.mjs code-work.mjs code-pr.mjs code-preview.mjs code-requests.mjs prospect-search.mjs skills-catalog.mjs skills-sync.mjs gpt-skills.mjs tools-catalog.mjs tools-sync.mjs connections.mjs mcp-oauth.mjs apps-catalog.mjs internal-access.mjs delegated.mjs room.mjs autonomia.md)

# Roteador do modo Auto: TS compilado num .mjs. Ficou cinco meses parado numa cópia velha
# porque nada o recompilava; agora sobe junto.
ROUTER=cortex-router.built.mjs
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT
node "$REPO_DIR/build-router.mjs" "$BUILD_DIR/$ROUTER" || { echo "❌ não compilei o roteador (rode npm install no repo). Produção intacta."; exit 1; }
# Falar de outra conversa: a mesma regra que a chamada de voz usa no painel.
OTHER_CHAT=other-chat.built.mjs
node "$REPO_DIR/build-router.mjs" "$BUILD_DIR/$OTHER_CHAT" lib/otherChat.ts || { echo "❌ não compilei o other-chat (rode npm install no repo). Produção intacta."; exit 1; }
src_of() { if [ "$1" = "$ROUTER" ] || [ "$1" = "$OTHER_CHAT" ]; then echo "$BUILD_DIR/$1"; else echo "$REPO_DIR/$1"; fi; }
FILES+=("$ROUTER" "$OTHER_CHAT")

check() { [[ "$1" == *.md ]] && { [ -s "$1" ]; return; }; node --check "$1"; }

echo "🔎 Validando sintaxe do repo…"
for f in "${FILES[@]}"; do
  [ -f "$(src_of "$f")" ] || { echo "❌ não encontrado no repo: $f"; exit 1; }
  check "$(src_of "$f")" || { echo "❌ sintaxe inválida em $f — abortado (produção intacta)"; exit 1; }
done

# A ponte depende das colunas da migration 20261210_demands_schedule_callback_timing
# (scheduled_at, started_at, meta…). Subir a ponte ANTES da migration derruba o
# chat (o claim da mensagem falha). Confere no banco antes de tocar em produção.
echo "🔎 Conferindo schema no Supabase…"
ENV_FILE="$HOME/.thribus/bukowiski-bridge.env"
[ -f "$ENV_FILE" ] || { echo "❌ $ENV_FILE não encontrado"; exit 1; }
# shellcheck disable=SC1090
SUPA_URL=$(bash -c "source '$ENV_FILE' >/dev/null 2>&1; echo \$SUPABASE_URL")
SUPA_KEY=$(bash -c "source '$ENV_FILE' >/dev/null 2>&1; echo \$SUPABASE_SERVICE_ROLE_KEY")
for probe in "team_demands?select=scheduled_at,callback_session_id,callback_sent_at&limit=1" "collaborator_messages?select=started_at,meta&limit=1" "run_events?select=finished_at&limit=1" "demand_messages?select=started_at,interrupts&limit=1"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/$probe" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
  [ "$code" = "200" ] || { echo "❌ schema desatualizado ($probe → HTTP $code). Aplique supabase/migrations/20261210_demands_schedule_callback_timing.sql antes. Produção intacta."; exit 1; }
done
# Teto de contexto por conversa: a ponte lê chat_sessions.context_limit_override.
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/chat_sessions?select=context_limit_override&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ chat_sessions sem context_limit_override (HTTP $code). Aplique supabase/migrations/20261220_chat_session_context_limit.sql antes. Produção intacta."; exit 1; }
# Motor GPT: a ponte lê chat_sessions.codex_thread_id em toda mensagem.
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/chat_sessions?select=codex_thread_id&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ chat_sessions sem codex_thread_id (HTTP $code). Aplique supabase/migrations/20261222_gpt_engine.sql antes. Produção intacta."; exit 1; }
# Captação: a ponte consulta prospect_searches a cada 3s.
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/prospect_searches?select=id&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ sem a tabela prospect_searches (HTTP $code). Aplique supabase/migrations/20261223_prospects.sql antes. Produção intacta."; exit 1; }
# Skills: sem as colunas do catálogo a ponte não sabe quem pode usar cada uma e a conversa falha.
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/cortex_skills?select=access_restricted,file_hash,engines&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ cortex_skills sem o catálogo (HTTP $code). Aplique supabase/migrations/20261226_cortex_skills_catalog.sql antes. Produção intacta."; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/cortex_tools?select=access_restricted&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ sem a tabela cortex_tools (HTTP $code). Aplique supabase/migrations/20261226_cortex_tools_catalog.sql antes. Produção intacta."; exit 1; }
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/cortex_connections?select=key&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ sem a tabela cortex_connections (HTTP $code). Aplique supabase/migrations/20261227_cortex_connections.sql antes. Produção intacta."; exit 1; }
# Interação no chat: a ponte lê chat_sessions.side_of em toda mensagem.
for probe in "chat_sessions?select=side_of&limit=1" "chat_questions?select=id&limit=1" "work_file_requests?select=id&limit=1"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/$probe" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
  [ "$code" = "200" ] || { echo "❌ schema desatualizado ($probe → HTTP $code). Aplique supabase/migrations/20261226_chat_interaction.sql antes. Produção intacta."; exit 1; }
done
# Código no chat: a ponte lê chat_sessions.isolate em toda mensagem.
for probe in "chat_sessions?select=isolate,pr_watch&limit=1" "code_requests?select=id&limit=1"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/$probe" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
  [ "$code" = "200" ] || { echo "❌ schema desatualizado ($probe → HTTP $code). Aplique supabase/migrations/20261226_code_work.sql antes. Produção intacta."; exit 1; }
done
# Subagentes, lista de tarefas e versões dos artifacts.
for probe in "run_events?select=parent_tool_use_id,data&limit=1" "artifact_versions?select=id&limit=1"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/$probe" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
  [ "$code" = "200" ] || { echo "❌ schema desatualizado ($probe → HTTP $code). Aplique supabase/migrations/20261227_chat_workspace.sql antes. Produção intacta."; exit 1; }
done
# Sala: a ponte lê os convidados da conversa em toda mensagem.
code=$(curl -s -o /dev/null -w '%{http_code}' "$SUPA_URL/rest/v1/chat_session_guests?select=session_id&limit=1" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
[ "$code" = "200" ] || { echo "❌ sem a tabela chat_session_guests (HTTP $code). Aplique supabase/migrations/20261228_chat_room.sql antes. Produção intacta."; exit 1; }
echo "✅ schema ok"
[ -f "${BRIDGE_CODEX_HOME:-$HOME/.thribus/codex}/auth.json" ] || echo "⚠️  GPT sem login na ponte — o chat do Claude segue normal; o GPT avisa até o login ser feito."

# Reiniciar com execução em voo interrompe o trabalho (e a ponte antiga não grava
# started_at, então a nova não sabe se a msg chegou a começar). Espera a fila
# esvaziar; FORCE=1 pula a checagem.
if [ "${FORCE:-0}" != "1" ]; then
  busy=""
  for q in "collaborator_messages?select=id&status=eq.processing&limit=1" "team_demands?select=id&status=eq.doing&limit=1" "demand_messages?select=id&status=eq.processing&limit=1"; do
    body=$(curl -s "$SUPA_URL/rest/v1/$q" -H "apikey: $SUPA_KEY" -H "Authorization: Bearer $SUPA_KEY")
    [ "$body" = "[]" ] || busy="$busy ${q%%\?*}"
  done
  [ -z "$busy" ] || { echo "⏸️  Há execução em andamento ($busy ). Rode de novo quando terminar, ou FORCE=1 $0. Produção intacta."; exit 1; }
  echo "✅ nada em execução"
fi

mkdir -p "$PROD_DIR"
TS=$(date +%Y%m%d-%H%M%S)
changed=0
for f in "${FILES[@]}"; do
  if [ -f "$PROD_DIR/$f" ] && diff -q "$(src_of "$f")" "$PROD_DIR/$f" >/dev/null; then continue; fi
  changed=1
  if [ -f "$PROD_DIR/$f" ]; then
    cp "$PROD_DIR/$f" "$PROD_DIR/$f.bak-$TS"
    echo "💾 Backup: $f.bak-$TS"
  fi
done
[ "$changed" = "1" ] || { echo "✅ Já idênticos — nada a deployar."; exit 0; }

for f in "${FILES[@]}"; do cp "$(src_of "$f")" "$PROD_DIR/$f"; done
for f in "${FILES[@]}"; do
  check "$PROD_DIR/$f" || { echo "❌ check pós-cópia falhou em $f — restaure os backups .bak-$TS!"; exit 1; }
done

echo "♻️  Reiniciando $LABEL…"
launchctl kickstart -k "gui/$(id -u)/$LABEL"
sleep 3
echo "✅ Bridge deployado e reiniciado. PID: $(launchctl list | awk -v l="$LABEL" '$3==l{print $1}')"
