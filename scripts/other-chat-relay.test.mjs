import { describe, expect, it, vi } from 'vitest';
import { routerCode, OTHER_CHAT_SRC } from './build-router.mjs';
import { makeOtherChatRelay, OTHER_CHAT_TOOL_NAME } from './other-chat-relay.mjs';

const call = async (relay, ctx, method, params) => {
  const { url, headers } = Object.values(JSON.parse((await relay.open(ctx)).mcpConfig).mcpServers)[0];
  const body = await fetch(url, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }).then((r) => r.text());
  return JSON.parse(/^data: (.*)$/m.exec(body)?.[1] ?? body).result;
};

describe('other-chat-relay', () => {
  it('o módulo compilado no deploy roda sem o painel e vira a ferramenta', async () => {
    const mod = await import('data:text/javascript;base64,' + Buffer.from(await routerCode(OTHER_CHAT_SRC)).toString('base64'));
    const { tools } = await call(makeOtherChatRelay({ sb: {}, mod }), {}, 'tools/list');
    expect(`mcp__conversas__${tools[0].name}`).toBe(OTHER_CHAT_TOOL_NAME);
    expect(tools[0].inputSchema.required).toEqual(['acao', 'assunto']);
  });
  it('usa o dono da execução, não o que o agente disser', async () => {
    const otherChat = vi.fn(async () => ({ text: 'ok' }));
    const ctx = { userId: 'u', currentId: 's', canSend: false };
    const relay = makeOtherChatRelay({ sb: 'banco', mod: { OTHER_CHAT_TOOL: { name: 'outra_conversa' }, otherChat } });
    const r = await call(relay, ctx, 'tools/call', { name: 'outra_conversa', arguments: { acao: 'andamento', assunto: 'x', userId: 'outro' } });
    expect(r.content[0].text).toBe('ok');
    expect(otherChat).toHaveBeenCalledWith('banco', ctx, { acao: 'andamento', assunto: 'x', userId: 'outro' });
  });
});
