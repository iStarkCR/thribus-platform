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

/** Endereço + contato do pagador coletados no checkout de cartão (/pay/:id). */
export interface AsaasCheckoutAddress {
  email: string;
  phone: string;
  postalCode: string;
  address: string;
  addressNumber: string;
  province: string;
}

export interface AsaasCheckout {
  id: string;
  link: string;
  status: string;
}

/**
 * Cria um checkout restrito (/v3/checkouts) para uma cobrança existente,
 * limitando os métodos via `billingTypes` (ex.: ['PIX','CREDIT_CARD'] exclui
 * boleto). O cartão é tokenizado no ambiente PCI do Asaas (no `link`
 * retornado) — nunca capturamos número de cartão aqui.
 *
 * Valor, vencimento, descrição, nome e CPF/CNPJ do pagador são resolvidos no
 * servidor a partir do `chargeId`: a PayPage é pública (sem login), então não
 * confiamos nesses campos vindos do browser. O cliente só informa o que o
 * servidor não tem — e-mail e endereço.
 */
export async function createCheckout(input: {
  chargeId: string;
  billingTypes: AsaasBillingType[];
  address: AsaasCheckoutAddress;
}): Promise<AsaasCheckout> {
  return call('checkouts.create', input);
}
