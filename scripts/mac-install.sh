#!/usr/bin/env bash
# Compila o app do Mac assinado e instala em /Applications, guardando a versão anterior.
#
#   bash scripts/mac-install.sh               compila e instala (o app precisa estar fechado)
#   bash scripts/mac-install.sh --restart     fecha o app antes de instalar e abre de novo
#   bash scripts/mac-install.sh --build-only  compila e confere a assinatura, sem instalar
#
# Assinado com o mesmo certificado, o macOS mantém as permissões (microfone, Calendário, Lembretes,
# Notas) de uma versão para a outra. Sem assinatura ele volta a perguntar a cada instalação.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="Thribus Platform"
BUILT="$ROOT/src-tauri/target/release/bundle/macos/$NAME.app"
DEST="/Applications/$NAME.app"
BACKUPS="$HOME/Library/Application Support/com.thribustech.platform/backups"

fail() { echo "❌ $1" >&2; exit 1; }
app_pids() { pgrep -f "^$DEST/Contents/MacOS/" || true; }

RESTART=0
INSTALL=1
for arg in "$@"; do
  case "$arg" in
    --restart) RESTART=1 ;;
    --build-only) INSTALL=0 ;;
    *) fail "opção desconhecida: $arg" ;;
  esac
done

refuse_if_open() {
  if [ -n "$(app_pids)" ]; then
    fail "o $NAME está aberto. Feche o app (Sair, no menu da barra) ou rode com --restart."
  fi
}
if [ "$INSTALL" = 1 ] && [ "$RESTART" = 0 ]; then refuse_if_open; fi

cd "$ROOT"

# Sem estas variáveis o app abre em modo demonstração, sem login.
if [ -z "${VITE_SUPABASE_URL:-}" ] && ! grep -qs '^VITE_SUPABASE_URL=.' .env .env.local .env.production .env.production.local; then
  fail "falta o .env com VITE_SUPABASE_URL em $ROOT"
fi

IDENTITY="$(security find-identity -v -p codesigning | sed -n 's/.*"\(Apple Development: [^"]*\)".*/\1/p' | head -n 1)"
[ -n "$IDENTITY" ] || fail "não achei um certificado \"Apple Development\" no Chaveiro. Crie um no Xcode > Settings > Accounts."
echo "🔏 Assinando como $IDENTITY"

CONFIG='{}'
if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ]; then
  echo "ℹ️  Sem a chave do atualizador: não gero os arquivos de atualização automática."
  CONFIG='{"bundle":{"createUpdaterArtifacts":false}}'
fi
APPLE_SIGNING_IDENTITY="$IDENTITY" npx tauri build --bundles app --config "$CONFIG"

check_signature() {
  codesign --verify --deep --strict "$1" || fail "assinatura inválida em $1"
  local info
  info="$(codesign -dv --entitlements - --xml "$1" 2>&1)"
  grep -q 'TeamIdentifier=[A-Z0-9]\{10\}' <<<"$info" || fail "o app saiu sem o time do certificado"
  grep -q 'com.apple.security.device.audio-input' <<<"$info" || fail "o app saiu sem a permissão de microfone"
}
[ -d "$BUILT" ] || fail "o build não gerou $BUILT"
check_signature "$BUILT"
echo "✅ Build assinado: $BUILT"
[ "$INSTALL" = 1 ] || exit 0

if [ "$RESTART" = 1 ] && [ -n "$(app_pids)" ]; then
  echo "⏹  Fechando o app…"
  app_pids | xargs kill
  for _ in $(seq 1 20); do
    [ -z "$(app_pids)" ] && break
    sleep 0.5
  done
fi
refuse_if_open

# Copia primeiro e troca só no fim: se a cópia falhar, o app instalado continua inteiro.
WORK="$(mktemp -d "/Applications/.thribus-install.XXXXXX")"
restore() {
  if [ ! -d "$DEST" ] && [ -d "$WORK/old.app" ]; then mv "$WORK/old.app" "$DEST"; fi
  rm -rf "$WORK"
}
trap restore EXIT
ditto "$BUILT" "$WORK/new.app"
check_signature "$WORK/new.app"

if [ -d "$DEST" ]; then
  mkdir -p "$BACKUPS"
  # Em zip o macOS não enxerga a cópia como um segundo app com o mesmo identificador.
  ZIP="$BACKUPS/$NAME $(date +%Y-%m-%d_%H%M%S).zip"
  ditto -c -k --keepParent "$DEST" "$ZIP"
  echo "🗄  Versão anterior guardada em $ZIP"
  ls -t "$BACKUPS"/*.zip | tail -n +4 | while IFS= read -r old; do rm -f "$old"; done
  mv "$DEST" "$WORK/old.app"
fi
mv "$WORK/new.app" "$DEST"
echo "✅ Instalado em $DEST"

if [ "$RESTART" = 1 ]; then open "$DEST"; fi
