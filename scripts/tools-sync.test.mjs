import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { claudeDeny, gptOff, openConnectors, withGptApps } from './tools-catalog.mjs';
import { makeToolSync, scanTools } from './tools-sync.mjs';

const tool = (key, over = {}) => ({ key, controllable: true, enabled: true, access_restricted: false, access_agent_ids: [], access_sector_ids: [], ...over });
const turing = { id: 'turing', sector_id: 'dev' };

function fakeDb(tables) {
  const from = (name) => {
    const rows = (tables[name] ??= []);
    const filters = [];
    let act = () => rows.filter((r) => filters.every(([k, v]) => r[k] === v)).map((r) => ({ ...r }));
    const q = {
      select: () => q, limit: () => q, eq: (k, v) => { filters.push([k, v]); return q; },
      update: (p) => { act = () => { rows.filter((r) => filters.every(([k, v]) => r[k] === v)).forEach((r) => Object.assign(r, p)); return null; }; return q; },
      upsert: (list) => { act = () => { for (const p of list) rows.push({ ...tool(p.key), id: p.key, missing_since: null, ...p }); return null; }; return q; },
      then: (ok, no) => Promise.resolve({ data: act(), error: null }).then(ok, no),
    };
    return q;
  };
  return { from };
}

let home; let bukowiskiDir;
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'tools-'));
  bukowiskiDir = join(home, 'buko');
  put(join(home, '.claude.json'), JSON.stringify({ mcpServers: { rea: {} }, projects: { [bukowiskiDir]: { mcpServers: { 'banco-mcp': {} } } }, claudeAiMcpEverConnected: ['claude.ai Figma'] }));
  put(join(home, '.claude/agents/revisor.md'), '---\nname: revisor\ndescription: Revisa código.\n---\ncorpo');
  put(join(home, '.claude/agents/turing.md'), '---\nname: turing\ndescription: Dev do time (organograma do Bukowiski COO).\n---\ncorpo');
  put(join(bukowiskiDir, 'scripts/relatorio.sh'), '#!/bin/bash\n# relatorio.sh — Gera o relatório\n');
  put(join(bukowiskiDir, 'scripts/deploy-x-19h.sh'), '#!/bin/bash\n# Deploy agendado\n');
});
const scan = (seen) => scanTools({ home, bukowiskiDir, freefall: join(home, 'nada.json'), seen });

describe('bloqueio', () => {
  it('Claude: nativa, conector e especialista viram regra; o que só mostra não', () => {
    const off = { enabled: false };
    expect(claudeDeny([tool('claude:WebSearch', off), tool('mcp:claude.ai Figma', off), tool('agent:revisor', off), tool('script:x.sh', { ...off, controllable: false }), tool('gpt:web', off), tool('claude:Read')], turing))
      .toEqual(['Agent(revisor)', 'WebSearch', 'mcp__claude_ai_Figma']);
  });
  it('chamar especialista bloqueia os dois nomes que o CLI usa', () => {
    expect(claudeDeny([tool('claude:Task', { enabled: false })], turing)).toEqual(['Agent', 'Task']);
  });
  it('respeita pessoa e setor; sem colaborador só vale o desligado', () => {
    const only = tool('claude:Bash', { access_restricted: true, access_agent_ids: ['argos'] });
    expect(claudeDeny([only], turing)).toEqual(['Bash']);
    expect(claudeDeny([only], { id: 'argos' })).toEqual([]);
    expect(claudeDeny([{ ...only, access_sector_ids: ['dev'] }], turing)).toEqual([]);
    expect(claudeDeny([only], null)).toEqual([]);
  });
  it('GPT: junta as features sem uma apagar a outra', () => {
    expect(gptOff(['gpt:web', 'gpt:imagem', 'gpt:ver-imagem'].map((k) => tool(k, { enabled: false })), turing))
      .toMatchObject({ web_search: 'disabled', features: { image_generation: false, view_image: false } });
    expect(Object.keys(gptOff([tool('gpt:web')], turing))).toEqual(['apps']);
  });
  it('app do ChatGPT só abre pra quem pode, e o que ainda não está no catálogo fica fechado', () => {
    const gmail = tool('gptapp:c1', { access_restricted: true, access_agent_ids: ['argos'] });
    expect(gptOff([gmail], { id: 'argos' }).apps).toMatchObject({ _default: { enabled: false }, c1: { enabled: true } });
    expect(gptOff([gmail], turing).apps).not.toHaveProperty('c1');
  });
  it('GPT em só leitura fica sem nenhum app, nem os que a conta já traz; fora dela recebe os conectados', () => {
    const base = gptOff([tool('gpt:imagem', { enabled: false }), tool('gptapp:c1')], turing);
    const apps = { codex: { gmail: { url: 'http://x', default_tools_approval_mode: 'approve' } } };
    expect(withGptApps(base, { noApps: true, apps })).toEqual({ features: { image_generation: false }, apps: { _default: { enabled: false } } });
    expect(withGptApps(base, { apps })).toEqual({ ...base, mcp_servers: apps.codex });
    expect(withGptApps(base, { apps: null })).toEqual(base);
  });
  it('conexão da plataforma só chega a quem pode', () => {
    const notion = tool('mcp:notion', { access_restricted: true, access_agent_ids: ['argos'] });
    expect([...openConnectors([notion, tool('claude:Bash')], { id: 'argos' })]).toEqual(['notion']);
    expect([...openConnectors([notion], turing)]).toEqual([]);
  });
});

describe('varredura', () => {
  it('traz conector, especialista e script, e deixa de fora colaborador e script de uma vez só', () => {
    const t = scan();
    expect(t.get('agent:revisor')).toMatchObject({ kind: 'especialista', origin: 'bukowiski' });
    expect(t.has('agent:turing')).toBe(false);
    expect(t.get('script:relatorio.sh')).toMatchObject({ description: 'Gera o relatório', controllable: false });
    expect(t.has('script:deploy-x-19h.sh')).toBe(false);
    expect(t.get('mcp:claude.ai Figma')).toMatchObject({ name: 'Figma', kind: 'app', controllable: false });
    expect(t.get('mcp:banco-mcp')).toMatchObject({ access_restricted: true, access_agent_ids: ['bukowiski-thribus'] });
  });
  it('descrição vem da docstring e do comentário que passa de uma linha', () => {
    put(join(bukowiskiDir, 'scripts/cad.py'), '#!/usr/bin/env python3\n"""\nExtrai dados de um DXF.\n\nUso: x\n"""\nimport sys\n');
    put(join(bukowiskiDir, 'scripts/uma.py'), '"""Cadastra contas."""\nimport sys\n');
    put(join(bukowiskiDir, 'scripts/dois.sh'), '#!/bin/bash\nset -e\n# Conecta na\n# rede do cliente.\n# Uso: y\n');
    put(join(bukowiskiDir, 'scripts/mudo.py'), 'import sys\nprint(1)\n');
    const t = scan();
    expect(['cad.py', 'uma.py', 'dois.sh', 'mudo.py'].map((n) => t.get(`script:${n}`).description))
      .toEqual(['Extrai dados de um DXF.', 'Cadastra contas.', 'Conecta na rede do cliente.', 'Script do Bukowiski.']);
  });
  it('ferramenta nova do CLI entra, a de conector não vira nativa', () => {
    const t = scan(['Novidade', 'mcp__rea__abrir', 'Agent']);
    expect(t.has('claude:Novidade')).toBe(true);
    expect(t.has('claude:mcp__rea__abrir')).toBe(false);
    expect(t.has('claude:Agent')).toBe(false);
  });
});

describe('sincronização', () => {
  it('não mexe no que é do painel e marca o que saiu do Mac', async () => {
    const db = {};
    const s = makeToolSync({ sb: fakeDb(db), home, bukowiskiDir, freefall: join(home, 'nada.json'), log: { log() {} } });
    await s.sync();
    const row = db.cortex_tools.find((r) => r.key === 'agent:revisor');
    Object.assign(row, { category: 'Minha', enabled: false, description: 'velha' });
    await s.sync();
    expect(row).toMatchObject({ category: 'Minha', enabled: false, description: 'Revisa código.', missing_since: null });
    rmSync(join(home, '.claude/agents/revisor.md'));
    await s.sync();
    expect(row.missing_since).toBeTruthy();
    expect(await s.deniedFor('turing')).toEqual(['Agent(revisor)', 'mcp__banco-mcp']);
  });
});
