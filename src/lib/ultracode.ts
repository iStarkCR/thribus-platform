/** A mensagem pede o Ultracode (vários agentes)? Falar dele não liga: gasta muito, então só quando pede pra usar. */
const NAME = '["\'`*]*ultra[ -]?code\\b["\'`*]*';
const VERB = '(?:us[ae]r?|usando|utili[sz](?:a|e|ar|ando)|lig(?:a|ar|ue)|ativ(?:a|ar|e)|rod(?:a|e|ar)|quero|com)';
const USE = `(?:${VERB}\\s+(?:o\\s+)?(?:modo\\s+)?|(?:no|em)\\s+modo\\s+)${NAME}`;
const WORD = '(?:^|[^\\p{L}])';
const re = (source: string) => new RegExp(source, 'iu');

const OPENS = re(`^\\s*(?:@claude\\b[\\s,:]*)?(?:modo\\s+)?${NAME}\\s*[:,\\n–—-]`);
const ASKS = re(WORD + USE);
/** "refaz isso no ultracode" */
const RUNS_IN = re(`${WORD}(?:(?:re)?fa(?:z|ça|zer)|rod(?:a|e|ar)|revis(?:a|e|ar))(?=[^\\p{L}])[^.!?\\n]{0,40}\\s(?:no|em)\\s+${NAME}`);
/** A negação tem que ser do uso: "não ficou bom, usa o ultracode" é um pedido. */
const REFUSES = re(
  `${WORD}(?:(?:n[ãa]o|nem|sem|nunca)\\s+(?:(?:precisa|quero|é pra|vai|deve|pode)\\s+)*|(?:para|pare|chega|deixa|evit[ae]r?|em vez|ao inv[ée]s)\\s+(?:de\\s+)?)${USE}`
  + `|${WORD}n[ãa]o (?:precisa|é pra)[^.!?,\\n]*${NAME}`,
);
const WONDERS = re(`${WORD}(?:quanto|como|por ?qu[eê]|o que|qual|quando|d[áa] pra|gasta|custa)(?=[^\\p{L}])[^.!?\\n]*${NAME}[^.!\\n]*\\?`);

export function asksUltracode(text: string): boolean {
  // O pedido vem no começo ou no fim; no meio costuma ser texto colado.
  const parts = text.replace(/```[\s\S]*?(?:```|$)/g, '').trim().split(/\n\s*\n/);
  return [...new Set([`${parts[0]}\n`, parts[parts.length - 1]])].some((p, i) =>
    ((i === 0 && OPENS.test(p)) || ASKS.test(p) || RUNS_IN.test(p)) && !REFUSES.test(p) && !WONDERS.test(p));
}
