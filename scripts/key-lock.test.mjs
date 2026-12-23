import { describe, expect, it } from 'vitest';
import { makeKeyLock } from './key-lock.mjs';

const tick = () => new Promise((r) => setTimeout(r, 0));
function job(log, name) {
  let finish;
  const done = new Promise((r) => { finish = r; });
  return { fn: async () => { log.push(`+${name}`); await done; log.push(`-${name}`); return name; }, finish };
}

describe('makeKeyLock', () => {
  it('compartilhados rodam juntos; exclusivo espera todos', async () => {
    const { withKey, busy } = makeKeyLock();
    const log = [];
    const [a, b, g] = ['a', 'b', 'g'].map((n) => job(log, n));
    const pa = withKey('/p', 'shared', a.fn);
    const pb = withKey('/p', 'shared', b.fn);
    const pg = withKey('/p', 'exclusive', g.fn);
    await tick();
    expect(log).toEqual(['+a', '+b']);
    a.finish(); await pa; await tick();
    expect(log).not.toContain('+g');
    b.finish(); await pb; await tick();
    expect(log.at(-1)).toBe('+g');
    g.finish();
    expect(await pg).toBe('g');
    expect(busy('/p')).toBe(false);
  });

  it('quem chega depois não fura a fila do exclusivo', async () => {
    const { withKey } = makeKeyLock();
    const log = [];
    const [a, g, c] = ['a', 'g', 'c'].map((n) => job(log, n));
    const all = [withKey('/p', 'shared', a.fn), withKey('/p', 'exclusive', g.fn), withKey('/p', 'shared', c.fn)];
    a.finish(); g.finish(); c.finish();
    await Promise.all(all);
    expect(log).toEqual(['+a', '-a', '+g', '-g', '+c', '-c']);
  });

  it('desistir sai da fila e libera quem vinha atrás', async () => {
    const { withKey, busy } = makeKeyLock();
    const log = [];
    const [a, g, c] = ['a', 'g', 'c'].map((n) => job(log, n));
    const pa = withKey('/p', 'shared', a.fn);
    let giveUp;
    const pg = withKey('/p', 'exclusive', g.fn, (f) => { giveUp = f; });
    const pc = withKey('/p', 'shared', c.fn);
    giveUp();
    await expect(pg).rejects.toThrow('cancelado');
    await tick();
    expect(log).toEqual(['+a', '+c']);
    giveUp();
    a.finish(); c.finish();
    await Promise.all([pa, pc]);
    expect(busy('/p')).toBe(false);
  });

  it('erro libera a chave; chaves diferentes e sem chave não esperam', async () => {
    const { withKey, busy } = makeKeyLock();
    await expect(withKey('/p', 'exclusive', async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(busy('/p')).toBe(false);
    const held = job([], 'a');
    const p = withKey('/p', 'exclusive', held.fn);
    expect(await withKey('/q', 'exclusive', async () => 1)).toBe(1);
    expect(await withKey(undefined, 'exclusive', async () => 2)).toBe(2);
    held.finish(); await p;
  });
});
