import { describe, expect, it } from 'vitest';
import { looksLongTask } from './longTask';

describe('looksLongTask', () => {
  it('ignora mensagem curta / conversa', () => {
    expect(looksLongTask('ok, pode seguir')).toBe(false);
    expect(looksLongTask('qual o faturamento de ontem?')).toBe(false);
    expect(looksLongTask('analisa esse print')).toBe(false);
  });

  it('pega pedido de análise extensa', () => {
    expect(
      looksLongTask(
        'Quero que faça uma análise completa da inadimplência do provedor Exemplo nos últimos 6 meses, cruzando contratos, ' +
          'faturas e OS abertas, e monte um relatório com os principais motivos de churn e um plano de ação por região. ' +
          'Compare com o mesmo período do ano passado e destaque os clientes com maior risco.',
      ),
    ).toBe(true);
  });

  it('pega pedido multi-parte longo', () => {
    const t =
      'Preciso que você faça o seguinte no sistema de cobrança:\n' +
      '1. levantar todos os clientes com fatura vencida há mais de 30 dias e separar por plano\n' +
      '2. verificar quais já receberam a segunda via e quais não receberam ainda\n' +
      '3. montar a planilha com contato, valor, dias em atraso e último atendimento registrado\n' +
      '4. sugerir a régua de cobrança ideal pra cada faixa de atraso, com mensagem pronta';
    expect(looksLongTask(t)).toBe(true);
  });
});
