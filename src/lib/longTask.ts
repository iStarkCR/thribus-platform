/**
 * Detecta pedido de chat que provavelmente vira um processo LONGO (análise,
 * levantamento, relatório, implementação multi-etapa) — o chat pergunta se o
 * Charles quer mandar pro quadro de demandas em vez de ocupar a conversa.
 *
 * Reusa o classificador do Cortex Router (perfil painel) + verbos de trabalho
 * extenso. Falso positivo custa 1 clique ("Processar aqui"); falso negativo cai
 * no fluxo normal — por isso o viés é conservador.
 */
import { classifyPainel } from '@/services/cortex-router.config';

const LONG_WORK =
  /\b(analis[ae]r?|an[áa]lise (completa|detalhada|profunda)|levantament|levanta(r)?\b|relat[óo]rio|auditori|audita|diagn[óo]stic|pesquis|mape(ar|ia|amento)|estud(o|ar)|compar(ar|ativo)|planilha|dossi[êe]|proposta|varre(r|dura)|investig|implementa|refatora|migra(r|[çc][ãa]o)|consolid|cruza(r|mento)|avalia[çc][ãa]o completa|avali(e|ar) (todo|tudo|completo))/i;

/** 2+ itens de lista/enumeração = pedido multi-parte. */
const MULTI_ITEMS = /(^|\n)\s*(\d+[.)]|[-*•])\s[^\n]+\n\s*(\d+[.)]|[-*•])\s/;

export function looksLongTask(text: string): boolean {
  const t = (text || '').trim();
  if (t.length < 40) return false;
  const tier = classifyPainel(t).tier;
  const heavy = tier === 'crítico' || tier === 'máximo';
  const longWork = LONG_WORK.test(t);
  const multi = MULTI_ITEMS.test(t);
  return (heavy && (longWork || multi)) || (longWork && t.length > 280) || (multi && t.length > 400);
}
