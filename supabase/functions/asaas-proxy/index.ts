/**
 * Edge Function: asaas-proxy
 *
 * Proxy seguro pra Asaas API (gateway BR — PIX/boleto/cartão).
 * Chave secreta NUNCA vai pro browser.
 *
 * Setup:
 *   supabase secrets set ASAAS_API_KEY=$aact_prod_xxx
 *   supabase secrets set ASAAS_BASE_URL=https://api.asaas.com/v3
 *     (ou https://sandbox.asaas.com/api/v3 em homologação)
 *   supabase functions deploy asaas-proxy
 *
 * Actions:
 *   customers.list
 *   charges.list, charges.create, charges.refund
 *   charges.get        — público, read-only (página de pagamento Thribus)
 *   checkouts.create   — público: cria checkout restrito (billingTypes[]) p/ uma
 *                        cobrança existente; valor/nome/CPF resolvidos no servidor
 *   subscriptions.list
 */

// @ts-expect-error — Deno runtime
import { serve } from 'https://deno.land/std@0.220.0/http/server.ts';

// @ts-expect-error — Deno global
const ASAAS_KEY = Deno.env.get('ASAAS_API_KEY')!;
// @ts-expect-error — Deno global
const ASAAS_BASE = Deno.env.get('ASAAS_BASE_URL') ?? 'https://api.asaas.com/v3';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function asaasCall<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${ASAAS_BASE}${path}`, {
    ...init,
    headers: {
      access_token: ASAAS_KEY,
      'Content-Type': 'application/json',
      'User-Agent': 'Thribus-Platform/1.0',
      ...init.headers,
    },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.errors?.[0]?.description ?? `Asaas ${res.status}`);
  return body as T;
}

interface AsaasListResp<T> { data: T[]; hasMore: boolean; totalCount: number }
interface AsaasCustomerRaw {
  id: string; name: string; cpfCnpj: string; email?: string; mobilePhone?: string; phone?: string;
  city?: string; dateCreated: string;
}
interface AsaasFee { value?: number; type?: string }
interface AsaasDiscount { value?: number; dueDateLimitDays?: number; type?: string }
interface AsaasChargeRaw {
  id: string; customer: string; value: number; netValue: number;
  billingType: 'PIX' | 'BOLETO' | 'CREDIT_CARD' | 'UNDEFINED';
  status: string; dueDate: string; paymentDate?: string;
  invoiceUrl?: string; bankSlipUrl?: string; invoiceNumber?: string;
  identificationField?: string; description: string; externalReference?: string;
  fine?: AsaasFee; interest?: AsaasFee; discount?: AsaasDiscount;
}
interface AsaasSubscriptionRaw {
  id: string; customer: string; value: number; cycle: string;
  nextDueDate: string; billingType: string; status: string; description: string;
}

// Opt-in de cartão por cobrança. Asaas /payments não tem campo de metadata
// livre, então gravamos a flag no `externalReference` (campo nativo, string):
// quem cria a cobrança decide se ela oferece cartão. Sem esta tag, a PayPage
// mostra só PIX (comportamento default/pré-opt-in). O marcador é delimitado
// pra conviver com um externalReference "de verdade" que o chamador já use.
const CARD_TAG = '::card';
const cardEnabledFrom = (ref?: string) => (ref ?? '').includes(CARD_TAG);

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: CORS });

  try {
    const { action, params = {} } = await req.json();

    switch (action) {
      case 'customers.list': {
        const list = await asaasCall<AsaasListResp<AsaasCustomerRaw>>(`/customers?limit=${params.limit ?? 50}`);
        return ok(list.data.map((c) => ({
          id: c.id, name: c.name, cpfCnpj: c.cpfCnpj, email: c.email,
          phone: c.mobilePhone ?? c.phone, city: c.city,
          createdAt: c.dateCreated, totalPaid: 0, pendingAmount: 0,
        })));
      }

      case 'charges.list': {
        const qs = new URLSearchParams({ limit: '50' });
        if (params.status) qs.set('status', params.status);
        const list = await asaasCall<AsaasListResp<AsaasChargeRaw>>(`/payments?${qs}`);
        return ok(list.data.map((c) => ({
          id: c.id, customerId: c.customer, customerName: '',
          value: c.value, netValue: c.netValue,
          billingType: c.billingType, status: c.status,
          dueDate: c.dueDate, paymentDate: c.paymentDate,
          invoiceUrl: c.invoiceUrl, boletoUrl: c.bankSlipUrl,
          description: c.description,
        })));
      }

      case 'charges.create': {
        // Opt-in de cartão: `allowCard: true` liga o CardCheckoutCard na
        // PayPage pra esta cobrança (grava a tag ::card no externalReference).
        // Sem isso, a cobrança nasce só-PIX. Preserva um externalReference que
        // o chamador já passe (a tag é só anexada).
        let externalReference: string | undefined =
          typeof params.externalReference === 'string' ? params.externalReference : undefined;
        if (params.allowCard) {
          externalReference = externalReference ? `${externalReference} ${CARD_TAG}` : CARD_TAG;
        }

        const data = await asaasCall<AsaasChargeRaw>('/payments', {
          method: 'POST',
          body: JSON.stringify({
            customer: params.customer,
            billingType: params.billingType ?? 'PIX',
            value: params.value,
            dueDate: params.dueDate,
            description: params.description,
            ...(externalReference ? { externalReference } : {}),
          }),
        });

        // Se for PIX, busca QR Code
        let pixQrCode: string | undefined;
        let pixCopyPaste: string | undefined;
        if (data.billingType === 'PIX') {
          try {
            const pix = await asaasCall<{ encodedImage: string; payload: string }>(`/payments/${data.id}/pixQrCode`);
            pixQrCode = pix.encodedImage;
            pixCopyPaste = pix.payload;
          } catch (e) {
            console.warn('Falha buscando PIX QR Code:', e);
          }
        }

        return ok({
          id: data.id, customerId: data.customer, customerName: '',
          value: data.value, netValue: data.netValue, billingType: data.billingType,
          status: data.status, dueDate: data.dueDate,
          invoiceUrl: data.invoiceUrl, boletoUrl: data.bankSlipUrl,
          description: data.description, pixQrCode, pixCopyPaste,
        });
      }

      // Público, read-only: alimenta a página de pagamento Thribus (/pay/:id).
      // Devolve só dados de exibição da cobrança + o pagador. Sem token, sem ações.
      case 'charges.get': {
        const id = String(params.id ?? '').trim();
        if (!id) return bad('missing charge id');

        const c = await asaasCall<AsaasChargeRaw>(`/payments/${id}`);

        // Linha digitável do boleto (quando houver)
        let boletoLine: string | undefined = c.identificationField;
        if (!boletoLine && c.billingType === 'BOLETO') {
          try {
            const idf = await asaasCall<{ identificationField: string }>(`/payments/${id}/identificationField`);
            boletoLine = idf.identificationField;
          } catch (_) { /* sem linha digitável — segue */ }
        }

        // QR Code PIX (qualquer cobrança PIX-elegível tem QR via Asaas)
        let pixQrCode: string | undefined;
        let pixCopyPaste: string | undefined;
        try {
          const pix = await asaasCall<{ encodedImage: string; payload: string; success?: boolean }>(`/payments/${id}/pixQrCode`);
          if (pix.payload) { pixQrCode = pix.encodedImage; pixCopyPaste = pix.payload; }
        } catch (_) { /* nem toda cobrança tem PIX — segue */ }

        // Pagador (nome/email) — dado do próprio comprador, seguro exibir
        let buyerName = '';
        let buyerEmail: string | undefined;
        try {
          const cust = await asaasCall<AsaasCustomerRaw>(`/customers/${c.customer}`);
          buyerName = cust.name;
          buyerEmail = cust.email;
        } catch (_) { /* segue sem dados do pagador */ }

        // Nota fiscal (NFS-e) vinculada à cobrança — quando emitida
        let nf: { status: string; number?: string; pdfUrl?: string; xmlUrl?: string } | undefined;
        try {
          const inv = await asaasCall<AsaasListResp<{ status: string; number?: string; pdfUrl?: string; xmlUrl?: string }>>(`/invoices?payment=${id}&limit=1`);
          const first = inv.data?.[0];
          if (first) nf = { status: first.status, number: first.number, pdfUrl: first.pdfUrl, xmlUrl: first.xmlUrl };
        } catch (_) { /* sem NF — segue */ }

        return ok({
          id: c.id,
          value: c.value,
          status: c.status,
          billingType: c.billingType,
          dueDate: c.dueDate,
          paymentDate: c.paymentDate,
          description: c.description,
          invoiceNumber: c.invoiceNumber,
          invoiceUrl: c.invoiceUrl,
          boletoUrl: c.bankSlipUrl,
          boletoLine,
          fine: c.fine?.value ?? 0,
          interest: c.interest?.value ?? 0,
          discount: c.discount?.value ?? 0,
          pixQrCode,
          pixCopyPaste,
          // Cartão só quando a cobrança foi criada com opt-in (tag ::card no
          // externalReference). Sem isso, PayPage mostra apenas PIX.
          cardEnabled: cardEnabledFrom(c.externalReference),
          buyerName,
          buyerEmail,
          nf,
        });
      }

      // Checkout restrito por método (POST /v3/checkouts). Diferente de
      // charges.create (/v3/payments), permite limitar as formas via
      // billingTypes[] (ex.: ['PIX','CREDIT_CARD'] exclui boleto) e devolve o
      // link do checkout hospedado pelo Asaas — é lá, no ambiente PCI, que o
      // cartão é tokenizado. Nunca capturamos número de cartão aqui.
      //
      // SEGURANÇA: a página /pay é pública e sem auth. Por isso NÃO confiamos
      // no browser pra valor/nome/CPF — tudo é resolvido no servidor a partir
      // do chargeId (valor/vencimento/descrição da própria cobrança + nome/
      // CPF/telefone do pagador já cadastrado). O cliente só informa o que o
      // servidor não tem: e-mail e endereço (CEP/rua/número/bairro) exigidos
      // pelo checkout. Asaas /v3/checkouts só aceita PIX e CREDIT_CARD em
      // billingTypes — débito é absorvido no fluxo de cartão; não há
      // DEBIT_CARD/GOOGLE_PAY/APPLE_PAY neste endpoint.
      case 'checkouts.create': {
        const chargeId = String(params.chargeId ?? '').trim();
        if (!chargeId) return bad('checkout: chargeId obrigatório');

        const billingTypes = Array.isArray(params.billingTypes) ? params.billingTypes : [];
        if (!billingTypes.length) return bad('checkout: billingTypes[] obrigatório');

        // Fonte da verdade no servidor: cobrança + pagador cadastrado.
        const charge = await asaasCall<AsaasChargeRaw>(`/payments/${chargeId}`);
        let payer: AsaasCustomerRaw | null = null;
        try {
          payer = await asaasCall<AsaasCustomerRaw>(`/customers/${charge.customer}`);
        } catch (_) { /* segue — a validação abaixo barra se faltar nome/CPF */ }

        const addr = params.address ?? {};

        // Telefone é OBRIGATÓRIO no /v3/checkouts. Preferimos o informado no
        // form; caímos pro cadastro. Normalizamos pra DDD+número (10–11
        // dígitos), removendo DDI 55 quando vier (o cadastro às vezes tem
        // +55... que o checkout rejeita).
        let digitsPhone = String(addr.phone ?? payer?.mobilePhone ?? payer?.phone ?? '').replace(/\D/g, '');
        if (digitsPhone.length > 11 && digitsPhone.startsWith('55')) digitsPhone = digitsPhone.slice(2);
        const phone = digitsPhone.length === 10 || digitsPhone.length === 11 ? digitsPhone : undefined;

        const customerData = {
          name: payer?.name,
          cpfCnpj: payer?.cpfCnpj,
          email: (String(addr.email ?? '').trim() || payer?.email) || undefined,
          phone,
          address: String(addr.address ?? '').trim() || undefined,
          addressNumber: String(addr.addressNumber ?? '').trim() || undefined,
          province: String(addr.province ?? '').trim() || undefined,
          postalCode: String(addr.postalCode ?? '').replace(/\D/g, '') || undefined,
        };

        const missing = (['name', 'cpfCnpj', 'email', 'phone', 'address', 'addressNumber', 'province', 'postalCode'] as const)
          .filter((k) => !customerData[k]);
        if (missing.length) {
          const human: Record<string, string> = {
            name: 'nome', cpfCnpj: 'CPF/CNPJ', email: 'e-mail', phone: 'telefone (com DDD)',
            address: 'endereço (rua)', addressNumber: 'número', province: 'bairro', postalCode: 'CEP',
          };
          return bad(`Faltam dados: ${missing.map((k) => human[k]).join(', ')}.`);
        }

        // Asaas /v3/checkouts exige `name` em cada item (máx. 30 chars; a
        // description, opcional, leva o texto completo da cobrança).
        const itemName = (charge.description || 'Pagamento Thribus Tech').slice(0, 30).trim();
        const data = await asaasCall<{ id: string; link: string; status: string }>('/checkouts', {
          method: 'POST',
          body: JSON.stringify({
            billingTypes,
            chargeTypes: ['DETACHED'],
            minutesToExpire: 60,
            // Asaas exige callback (success/cancel/expired). Todos voltam pra
            // própria PayPage, que já reflete o status atualizado da cobrança.
            callback: {
              successUrl: `https://pagamento.thribustech.com/pay/${chargeId}`,
              cancelUrl: `https://pagamento.thribustech.com/pay/${chargeId}`,
              expiredUrl: `https://pagamento.thribustech.com/pay/${chargeId}`,
              autoRedirect: true,
            },
            value: charge.value,
            dueDate: charge.dueDate,
            items: [{ name: itemName, description: charge.description || undefined, value: charge.value, quantity: 1 }],
            customerData,
          }),
        });
        return ok({ id: data.id, link: data.link, status: data.status });
      }

      case 'charges.refund': {
        const data = await asaasCall<AsaasChargeRaw>(`/payments/${params.id}/refund`, {
          method: 'POST',
          body: JSON.stringify(params.value ? { value: params.value } : {}),
        });
        return ok(data);
      }

      case 'subscriptions.list': {
        const list = await asaasCall<AsaasListResp<AsaasSubscriptionRaw>>('/subscriptions?limit=50');
        return ok(list.data.map((s) => ({
          id: s.id, customerId: s.customer, customerName: '',
          value: s.value, cycle: s.cycle, nextDueDate: s.nextDueDate,
          billingType: s.billingType, status: s.status, description: s.description,
        })));
      }

      default:
        return new Response(JSON.stringify({ error: `unknown action: ${action}` }), {
          status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
        });
    }
  } catch (err) {
    console.error('[asaas-proxy] error:', err);
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500, headers: { ...CORS, 'Content-Type': 'application/json' },
    });
  }
});

function ok<T>(data: T) {
  return new Response(JSON.stringify(data), {
    status: 200, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function bad(message: string) {
  return new Response(JSON.stringify({ error: message }), {
    status: 400, headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}
