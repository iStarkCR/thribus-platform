import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toolBrand } from './toolBrand';
import type { ToolKind, ToolOrigin } from './toolCatalog';

const tool = (key: string, name: string, origin: ToolOrigin, kind: ToolKind) => ({ key, name, origin, kind });

describe('toolBrand', () => {
  it('serviço com marca leva o logo dele, e o resto a do dono ou nada', () => {
    expect(toolBrand(tool('mcp:claude.ai Figma', 'Figma', 'claude', 'app'))).toBe('figma');
    expect(toolBrand(tool('mcp:claude.ai Google Drive', 'Google Drive', 'claude', 'app'))).toBe('google-drive');
    expect(toolBrand(tool('claude:Bash', 'Terminal', 'claude', 'nativa'))).toBe('claude');
    expect(toolBrand(tool('app:browser', 'Navegador do ChatGPT', 'chatgpt', 'app'))).toBe('openai');
    expect(toolBrand(tool('mcp:rea', 'Engenharia reversa (REA)', 'claude', 'conector'))).toBeNull();
    expect(toolBrand(tool('script:resume.sh', 'resume.sh', 'bukowiski', 'script'))).toBeNull();
  });
  it('nome livre de API não vira marca por coincidência', () => {
    expect(toolBrand(tool('http:agendar_test_drive', 'agendar_test_drive', 'cliente', 'http'))).toBeNull();
  });
  it('toda marca citada tem arquivo', async () => {
    const source = await import('node:fs').then((fs) => fs.readFileSync('src/lib/toolBrand.ts', 'utf8'));
    const cited = new Set([...source.matchAll(/(?:: |, )'([a-z0-9-]+)'(?:,|\])/g)].map((m) => m[1]));
    const files = new Set(readdirSync('src/assets/brands').map((f) => f.replace('.svg', '')));
    expect([...cited].filter((b) => !files.has(b))).toEqual([]);
    expect([...files].filter((f) => !cited.has(f) )).toEqual([]);
  });
});
