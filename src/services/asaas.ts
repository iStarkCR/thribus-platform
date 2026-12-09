/**
 * Asaas client — proxy via Supabase Edge Function `asaas-proxy`.
 *
 * Asaas é gateway BR — PIX, boleto, cartão. Chave fica no Supabase secrets.
 * Edge function recebe action + params, autentica com ASAAS_API_KEY e
 * devolve resultado.
 *
 * Sem edge function → cai pro mock.
 */

import { supabase } from '@/lib/supabase';

export interface AsaasCustomer {
  id: string;
  name: string;
  cpfCnpj: string;
  email?: string;
  phone?: string;
  city?: string;
  createdAt: string;
  totalPaid: number;
  pendingAmount: number;
}

export type AsaasBillingType = 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED';
export type AsaasChargeStatus =
  | 'PENDING' | 'RECEIVED' | 'CONFIRMED'
  | 'OVERDUE' | 'REFUNDED' | 'CHARGEBACK';

export interface AsaasCharge {
  id: string;
  customerId: string;
  customerName: string;
  value: number;
  netValue: number;
  billingType: AsaasBillingType;
  status: AsaasChargeStatus;
  dueDate: string;
  paymentDate?: string;
  pixQrCode?: string;
  pixCopyPaste?: string;
  boletoUrl?: string;
  invoiceUrl?: string;
  description: string;
}

export interface AsaasSubscription {
  id: string;
  customerId: string;
  customerName: string;
  value: number;
  cycle: 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
  nextDueDate: string;
  billingType: AsaasBillingType;
  status: 'ACTIVE' | 'INACTIVE' | 'EXPIRED';
  description: string;
}

/** Cobrança pública — só dados de exibição da página de pagamento (/pay/:id). */
export interface AsaasPublicCharge {
  id: string;
  value: number;
  status: AsaasChargeStatus;
  billingType: AsaasBillingType;
  dueDate: string;
  paymentDate?: string;
  description: string;
  invoiceNumber?: string;
  invoiceUrl?: string;
  boletoUrl?: string;
  boletoLine?: string;
  fine: number;
  interest: number;
  discount: number;
  pixQrCode?: string;
  pixCopyPaste?: string;
  /** Cartão habilitado para ESTA cobrança (opt-in na criação). Sem isso, só PIX. */
  cardEnabled?: boolean;
  buyerName: string;
  buyerEmail?: string;
  nf?: { status: string; number?: string; pdfUrl?: string; xmlUrl?: string };
}

async function call<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error('Supabase não configurado — Asaas proxy indisponível');
  const { data, error } = await supabase.functions.invoke('asaas-proxy', { body: { action, params } });
  if (error) throw await edgeError(error);
  return data as T;
}

// supabase-js entrega FunctionsHttpError em status 4xx/5xx com o corpo real
// (o nosso `{ error }`) dentro de error.context. Sem desembrulhar isto, um
// bad(...) da edge vira "Edge Function returned a non-2xx status code" e a
// mensagem útil (ex.: campo de endereço faltando) se perde.
async function edgeError(error: unknown): Promise<Error> {
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === 'function') {
    try {
      const body = await ctx.json();
      if (body?.error) return new Error(body.error);
    } catch { /* corpo não-JSON — cai na mensagem padrão */ }
  }
  return error instanceof Error ? error : new Error(String(error));
}

export const asaasConfigured = Boolean(import.meta.env.VITE_SUPABASE_URL);

export async function listCustomers(limit = 50): Promise<AsaasCustomer[]> {
  return call('customers.list', { limit });
}
export async function listCharges(status?: AsaasChargeStatus): Promise<AsaasCharge[]> {
  return call('charges.list', { status });
}
export async function listSubscriptions(): Promise<AsaasSubscription[]> {
  return call('subscriptions.list');
}
export async function createPixCharge(customerId: string, value: number, description: string, dueDate: string): Promise<AsaasCharge> {
  return call('charges.create', { customer: customerId, value, description, dueDate, billingType: 'PIX' });
}
export async function createBoleto(customerId: string, value: number, description: string, dueDate: string): Promise<AsaasCharge> {
  return call('charges.create', { customer: customerId, value, description, dueDate, billingType: 'BOLETO' });
}
export async function refundCharge(chargeId: string, value?: number): Promise<AsaasCharge> {
  return call('charges.refund', { id: chargeId, value });
}
export async function getPublicCharge(id: string): Promise<AsaasPublicCharge> {
  return call('charges.get', { id });
}

/**
 * Pagamento inline com cartão — paga a cobrança existente direto na PayPage,
 * sem redirect. ⚠️ `card.number`/`ccv` são sensíveis: não logar, não persistir,
 * não jogar em analytics. Só trafegam até o asaas-proxy (HTTPS) → Asaas.
 */
export type CardPaymentInput = {
  chargeId: string;
  /** 1 = à vista (paga a cobrança existente); >1 = parcelado (cria payment novo). */
  installmentCount: number;
  card: {
    holderName: string;
    number: string;
    expiryMonth: string;
    expiryYear: string;
    ccv: string;
  };
  holder: {
    email: string;
    phone: string;
    postalCode: string;
    addressNumber: string;
    addressComplement?: string;
  };
};

/** Resultado do pagamento com cartão — só dados não-sensíveis (últimos 4 + bandeira). */
export interface CardPaymentResult {
  status: AsaasChargeStatus | string;
  value: number;
  card: { last4?: string; brand?: string };
  /** Nº de parcelas efetivado (1 = à vista). */
  installmentCount?: number;
  /** No parcelado: id do payment novo criado. */
  newPaymentId?: string;
  /** No parcelado: se a cobrança PIX original foi cancelada com sucesso. */
  originalCanceled?: boolean;
  /** Aviso de reconciliação (ex.: original não pôde ser cancelada). */
  warning?: string;
}

/**
 * Paga a cobrança `chargeId` com cartão via asaas-proxy, à vista ou parcelado
 * (`installmentCount`). 1x paga a própria cobrança
 * (POST /payments/{id}/payWithCreditCard); >1x cria um payment parcelado novo e
 * cancela a cobrança PIX original. Nome/CPF/telefone do pagador são resolvidos
 * no servidor pelo chargeId — o cliente só informa e-mail, CEP, número e cartão.
 */
export async function payWithCard(input: CardPaymentInput): Promise<CardPaymentResult> {
  return call('charges.payWithCardInstallments', input);
}

/**
 * Juros de parcelamento — repassados 100% ao comprador (requisito do Charles:
 * a Thribus não absorve a taxa). Percentuais padrão de mercado, aplicados
 * sobre o total; ajustáveis aqui.
 *
 * ⚠️ Precisa ficar EM SINCRONIA com a mesma tabela na edge function
 * `asaas-proxy` (action charges.payWithCardInstallments) — a edge é Deno
 * standalone e não importa deste módulo. Alterou aqui, altere lá.
 */
export const INSTALLMENT_INTEREST_TABLE = {
  upTo6: 0.0299, // 2x–6x: +2,99%
  upTo12: 0.0399, // 7x–12x: +3,99%
} as const;

/** Total a cobrar (com juros de parcelamento) para `installmentCount` parcelas. */
export function installmentTotal(value: number, installmentCount: number): number {
  if (installmentCount <= 1) return value;
  const rate = installmentCount <= 6 ? INSTALLMENT_INTEREST_TABLE.upTo6 : INSTALLMENT_INTEREST_TABLE.upTo12;
  return Math.round(value * (1 + rate) * 100) / 100;
}
