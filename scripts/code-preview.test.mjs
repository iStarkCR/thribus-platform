import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanEnv, isBlank, makePreviews } from './code-preview.mjs';

const dirs = [];
const project = (script) => {
  const d = mkdtempSync(join(tmpdir(), 'prev-'));
  dirs.push(d);
  writeFileSync(join(d, 'package.json'), JSON.stringify({ scripts: script ? { dev: 'node s.js' } : {} }));
  writeFileSync(join(d, 's.js'), script ?? '');
  return d;
};
const previews = makePreviews({ kill: (c) => c.kill('SIGKILL'), startMs: 8000 });
afterEach(() => { previews.stopAll(); dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })); });

describe('preview', () => {
  it('sobe, acha a porta, reaproveita e para', async () => {
    const d = project("require('http').createServer((q,r)=>r.end(process.env.SEGREDO||'limpo')).listen(0,function(){console.log('Local: http://localhost:'+this.address().port+'/')})");
    process.env.SEGREDO = 'chave';
    const { url } = await previews.start('s', d);
    delete process.env.SEGREDO;
    expect(await (await fetch(url)).text()).toBe('limpo');
    expect(await previews.start('s', d)).toEqual({ url });
    await expect(previews.shot('s', '//fora.com')).rejects.toThrow(/inválido/);
    expect(previews.stop('s')).toBe(true);
    expect(previews.status('s')).toEqual({ url: null });
  });
  it('explica quando não sobe', async () => {
    await expect(previews.start('s', project("console.error('faltou X');process.exit(1)"))).rejects.toThrow(/parou ao iniciar[\s\S]*faltou X/);
    await expect(previews.start('s', project(null))).rejects.toThrow(/não achei/);
    expect(cleanEnv({ PATH: 'p', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toEqual({ PATH: 'p', BROWSER: 'none', NO_COLOR: '1' });
  });
  it('reconhece captura de uma cor só', () => {
    const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]); };
    const png = (raw) => Buffer.concat([Buffer.alloc(8), chunk('IHDR', Buffer.alloc(13)), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
    expect(isBlank(png(Buffer.alloc(4000, 18)))).toBe(true);
    expect(isBlank(png(Buffer.from(Array.from({ length: 4000 }, (_, i) => i % 97))))).toBe(false);
  });
});
