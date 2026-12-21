# Freefall na plataforma Thribus

Controle do Mac (tela, mouse, teclado) no estilo Skydive, usando o **Claude da Thribus** — sem chave de API.

## Como funciona

- **Freefall.app** (open source, MIT, `~/.thribus/freefall`, fixado no commit `67d3757`) captura a tela e executa os cliques.
- O planner é o provider `claude-code` ([claude_code.py](claude_code.py)), que roda `claude -p` com o `CLAUDE_CODE_OAUTH_TOKEN` do Bukowiski. Nenhuma ferramenta, MCP ou settings é carregado nessa chamada; ela só lê o print e devolve comandos.
- O token fica em `~/.thribus/freefall-claude.env` (0600). O [apply.sh](apply.sh) copia do `bukowiski-bridge.env`.
- O **Bukowiski** recebe o MCP `freefall` pelo bridge (`--mcp-config ~/.thribus/bridge/freefall.mcp.json`) só quando quem pede está em `BRIDGE_FREEFALL_OWNER_IDS`.

## Uso

- **Direto (Skydive):** segure ⌃Space e fale, ou clique no ícone da barra de menu e digite.
- **Pelo painel:** peça ao Bukowiski ("abre o Safari e pesquisa X"). Ele usa `freefall_observe` / `freefall_run_task` / `freefall_act`.
- Enviar, apagar, pagar ou digitar senha pedem confirmação na tela do Mac. **Esc duas vezes** para tudo.

## Instalar / atualizar

```bash
bash integrations/freefall/apply.sh                  # planner haiku (mais rápido)
FREEFALL_MODEL=sonnet bash integrations/freefall/apply.sh
```

O script aplica o patch no checkout do freefall (provider + registro no app), recompila, instala em `/Applications` e seleciona "Claude (Thribus)". Pode rodar de novo sem duplicar nada.

## Limites

- Cada passo leva ~5 s com haiku (o `claude -p` sobe a cada chamada). É mais lento que a API direta.
- Voz: use "Voice stays on this Mac" (Settings > Voice). A transcrição padrão do Freefall é OpenAI e exige chave.
- O daemon do WhatsApp/Telegram (`projects/Bukowiski/daemon`) ainda não recebe o MCP.
