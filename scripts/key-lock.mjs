/**
 * Trava por chave (pasta de trabalho, login do GPT): vários `shared` juntos ou um
 * `exclusive` sozinho. Fila por ordem de chegada — quem espera exclusivo não fica pra
 * trás de quem chega depois.
 */
export function makeKeyLock() {
  const keys = new Map(); // key → { shared, exclusive, queue: [{ mode, go }] }

  const canEnter = (s, mode) => !s.exclusive && (mode === 'shared' || s.shared === 0);
  const enter = (s, mode) => { if (mode === 'shared') s.shared++; else s.exclusive = true; };
  const drain = (key, s) => {
    while (s.queue.length && canEnter(s, s.queue[0].mode)) {
      const next = s.queue.shift();
      enter(s, next.mode);
      next.go();
    }
    if (!s.shared && !s.exclusive && !s.queue.length) keys.delete(key);
  };

  /** Roda `fn` com a chave travada. Precisou esperar → onWait(desistir); desistir() rejeita. */
  async function withKey(key, mode, fn, onWait) {
    if (!key) return fn();
    let s = keys.get(key);
    if (!s) keys.set(key, (s = { shared: 0, exclusive: false, queue: [] }));
    if (!s.queue.length && canEnter(s, mode)) enter(s, mode);
    else {
      await new Promise((go, reject) => {
        const ticket = { mode, go };
        s.queue.push(ticket);
        onWait?.(() => {
          const i = s.queue.indexOf(ticket);
          if (i < 0) return; // já entrou
          s.queue.splice(i, 1);
          drain(key, s); // quem estava atrás pode caber agora
          reject(new Error('cancelado'));
        });
      });
    }
    try { return await fn(); } finally {
      if (mode === 'shared') s.shared--; else s.exclusive = false;
      drain(key, s);
    }
  }
  return { withKey, busy: (key) => keys.has(key) };
}
