import { expect, it } from 'vitest';
import { liveAuthUrl, type Connection } from './connections';

const row = (authUrl: string, minutesAgo = 0): Connection => ({
  key: 'x', appId: 'x', name: 'X', status: 'autorizar', authUrl, error: null, updatedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
});

it('link de autorização só vale até o pedido vencer, e só https', () => {
  expect(liveAuthUrl(row('https://a.exemplo/'))).toBe('https://a.exemplo/');
  expect(liveAuthUrl(row('https://a.exemplo/', 15))).toBeNull();
  expect(liveAuthUrl({ ...row('https://a.exemplo/'), status: 'codigo' })).toBeNull();
  expect(liveAuthUrl(row('javascript:alert(1)'))).toBeNull();
});
