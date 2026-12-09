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
 *   charges.get          — público, read-only (página de pagamento Thribus)
 *   charges.payWithCard  — público: paga a cobrança existente com cartão inline
 *                          (POST /payments/{id}/payWithCreditCard). PAN/CVV nunca
 *                          logados nem persistidos (escopo PCI-DSS ampliado).
 *   charges.payWithCardInstallments — como acima + parcelamento: 1x paga a
 *                          cobrança existente; >1x cria payment novo
 *                          (installmentCount) e cancela a cobrança PIX original.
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

// Taxas REAIS de cartão da conta Asaas da Thribus (GET /myAccount/fees),
// repassadas ao comprador no parcelamento. ⚠️ DEVE espelhar ASAAS_CARD_FEES em
// src/services/asaas.ts (o front exibe o mesmo total cobrado ao cliente).
// Grossing-up: a Asaas desconta percent% do valor final + taxa fixa, então
// X = (value + fixo) / (1 - percent/100) faz a Thribus receber `value` líquido.
// 1x não repassa (taxa de processamento à vista fica com a Thribus).
const ASAAS_CARD_FEES = { operationValue: 0.49, upToSixPercent: 3.49, upToTwelvePercent: 3.99 };
function installmentTotal(value: number, n: number): number {
  if (n <= 1) return value;
  const percent = n <= 6 ? ASAAS_CARD_FEES.upToSixPercent : ASAAS_CARD_FEES.upToTwelvePercent;
  const gross = (value + ASAAS_CARD_FEES.operationValue) / (1 - percent / 100);
  return Math.round(gross * 100) / 100;
}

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

      // Pagamento INLINE com cartão (POST /payments/{id}/payWithCreditCard).
      // Paga a PRÓPRIA cobrança existente — não cria pagamento novo, sem
      // redirect. Substitui o antigo checkout hospedado.
      //
      // 🔒 SEGURANÇA (crítico): number/ccv/expiry do cartão são PAN sensível.
      //   - NUNCA logar o payload (sem console.log/console.error do body).
      //   - NÃO persistir em tabela/cache.
      //   - A resposta de erro do Asaas (asaasCall) carrega só a `description`
      //     textual (ex.: "Transação não autorizada"), nunca o PAN — seguro
      //     devolver pro client. O catch global loga apenas err.message.
      //   - Coloca a app em escopo PCI-DSS ampliado: o dado cru do cartão passa
      //     por este backend antes de ir pro Asaas. Decisão explícita do CEO.
      //
      // Nome/CPF/telefone do pagador vêm do servidor (chargeId); o cliente só
      // informa e-mail, CEP, número do endereço e os dados do cartão.
      case 'charges.payWithCard': {
        const built = await buildCardPayload(params, req);
        if ('error' in built) return bad(built.error);
        // ⚠️ body contém PAN/CVV — jamais logar.
        const paid = await payExistingWithCard(built);
        return ok({
          status: paid.status,
          value: paid.value,
          card: { last4: paid.creditCard?.creditCardNumber, brand: paid.creditCard?.creditCardBrand },
        });
      }

      // Pagamento com cartão + parcelamento.
      //   1x  → paga a PRÓPRIA cobrança existente (igual charges.payWithCard).
      //   >1x → o Asaas não parcela via payWithCreditCard, então criamos um
      //         payment NOVO (billingType CREDIT_CARD + installmentCount, cobra
      //         o cartão na hora) e, SÓ se der certo, cancelamos a cobrança PIX
      //         original pra não cobrar duas vezes.
      // 🔒 mesmo cuidado de segurança: dados do cartão nunca logados.
      case 'charges.payWithCardInstallments': {
        const built = await buildCardPayload(params, req);
        if ('error' in built) return bad(built.error);
        const { charge, creditCard, holderInfo, remoteIp } = built;

        const raw = Math.floor(Number(params.installmentCount ?? 1));
        const installmentCount = Number.isFinite(raw) && raw > 1 ? Math.min(raw, 12) : 1;

        // 1x: paga a cobrança existente, sem duplicar.
        if (installmentCount <= 1) {
          const paid = await payExistingWithCard(built);
          return ok({
            status: paid.status, value: paid.value, installmentCount: 1,
            card: { last4: paid.creditCard?.creditCardNumber, brand: paid.creditCard?.creditCardBrand },
          });
        }

        // >1x: a original NÃO pode já estar paga — senão cobraríamos o cartão
        // por cima de um PIX já quitado. Checa ANTES de cobrar.
        const PAID = ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'];
        if (PAID.includes(charge.status)) {
          return bad('Esta cobrança já foi paga por outro meio. O parcelamento não foi criado.');
        }

        // Total COM juros de parcelamento (repassado ao comprador) — precisa
        // bater com o valor exibido no select da PayPage.
        const total = installmentTotal(charge.value, installmentCount);
        const today = new Date().toISOString().slice(0, 10);
        const paid = await asaasCall<AsaasChargeRaw & {
          creditCard?: { creditCardNumber?: string; creditCardBrand?: string };
          installmentCount?: number;
        }>('/payments', {
          method: 'POST',
          body: JSON.stringify({
            customer: charge.customer,
            billingType: 'CREDIT_CARD',
            dueDate: today,
            installmentCount,
            totalValue: total,
            description: charge.description || undefined,
            creditCard,
            creditCardHolderInfo: holderInfo,
            ...(remoteIp ? { remoteIp } : {}),
          }),
        });

        // Parcelado pago: cancela a cobrança PIX original. Se falhar (ex.: paga
        // em paralelo nesse intervalo), sinaliza pra reconciliação — o cartão
        // já foi cobrado, não há como desfazer automaticamente aqui.
        let originalCanceled = false;
        let warning: string | undefined;
        try {
          await asaasCall(`/payments/${charge.id}`, { method: 'DELETE' });
          originalCanceled = true;
        } catch (e) {
          warning = 'Parcelamento confirmado, mas a cobrança original não pôde ser cancelada (pode ter sido paga em paralelo). Verificar reconciliação.';
          console.error('[asaas-proxy] parcelado: falha ao cancelar cobrança original:', (e as Error).message);
        }

        // value = TOTAL cobrado (com juros). O Asaas pode devolver paid.value
        // como valor por parcela, então usamos o total determinístico.
        return ok({
          status: paid.status,
          value: total,
          installmentCount: paid.installmentCount ?? installmentCount,
          newPaymentId: paid.id,
          originalCanceled,
          ...(warning ? { warning } : {}),
          card: { last4: paid.creditCard?.creditCardNumber, brand: paid.creditCard?.creditCardBrand },
        });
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

// Monta/valida creditCard + creditCardHolderInfo a partir dos params do form,
// resolvendo nome/CPF/telefone do pagador no servidor pelo chargeId. Retorna
// `{ error }` (vira bad()) ou o payload pronto. ⚠️ Nunca loga dado de cartão.
type CardBuild =
  | { error: string }
  | {
      charge: AsaasChargeRaw;
      creditCard: { holderName: string; number: string; expiryMonth: string; expiryYear: string; ccv: string };
      holderInfo: Record<string, string | undefined>;
      remoteIp?: string;
    };

// deno-lint-ignore no-explicit-any
async function buildCardPayload(params: Record<string, any>, req: Request): Promise<CardBuild> {
  const chargeId = String(params.chargeId ?? '').trim();
  if (!chargeId) return { error: 'pagamento: chargeId obrigatório' };

  const card = params.card ?? {};
  const holder = params.holder ?? {};

  const cardMissing = (['holderName', 'number', 'expiryMonth', 'expiryYear', 'ccv'] as const)
    .filter((k) => !String(card[k] ?? '').trim());
  if (cardMissing.length) {
    const h: Record<string, string> = {
      holderName: 'nome impresso', number: 'número do cartão',
      expiryMonth: 'mês', expiryYear: 'ano', ccv: 'CVV',
    };
    return { error: `Dados do cartão incompletos: ${cardMissing.map((k) => h[k]).join(', ')}.` };
  }

  const charge = await asaasCall<AsaasChargeRaw>(`/payments/${chargeId}`);
  let payer: AsaasCustomerRaw | null = null;
  try {
    payer = await asaasCall<AsaasCustomerRaw>(`/customers/${charge.customer}`);
  } catch (_) { /* validação abaixo barra se faltar nome/CPF */ }

  let digitsPhone = String(holder.phone ?? payer?.mobilePhone ?? payer?.phone ?? '').replace(/\D/g, '');
  if (digitsPhone.length > 11 && digitsPhone.startsWith('55')) digitsPhone = digitsPhone.slice(2);
  const phone = digitsPhone.length === 10 || digitsPhone.length === 11 ? digitsPhone : undefined;

  const holderInfo = {
    name: payer?.name,
    cpfCnpj: payer?.cpfCnpj,
    email: (String(holder.email ?? '').trim() || payer?.email) || undefined,
    postalCode: String(holder.postalCode ?? '').replace(/\D/g, '') || undefined,
    addressNumber: String(holder.addressNumber ?? '').trim() || undefined,
    addressComplement: String(holder.addressComplement ?? '').trim() || undefined,
    phone,
    mobilePhone: phone,
  };
  const infoMissing = (['name', 'cpfCnpj', 'email', 'postalCode', 'addressNumber', 'phone'] as const)
    .filter((k) => !holderInfo[k]);
  if (infoMissing.length) {
    const h: Record<string, string> = {
      name: 'nome', cpfCnpj: 'CPF/CNPJ', email: 'e-mail',
      postalCode: 'CEP', addressNumber: 'número', phone: 'telefone (com DDD)',
    };
    return { error: `Faltam dados do titular: ${infoMissing.map((k) => h[k]).join(', ')}.` };
  }

  const remoteIp = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || undefined;

  return {
    charge,
    creditCard: {
      holderName: String(card.holderName).trim(),
      number: String(card.number).replace(/\D/g, ''),
      expiryMonth: String(card.expiryMonth).trim().padStart(2, '0'),
      expiryYear: String(card.expiryYear).trim(),
      ccv: String(card.ccv).replace(/\D/g, ''),
    },
    holderInfo,
    remoteIp,
  };
}

// Paga a cobrança JÁ existente, à vista (POST /payments/{id}/payWithCreditCard).
async function payExistingWithCard(built: Exclude<CardBuild, { error: string }>) {
  const { charge, creditCard, holderInfo, remoteIp } = built;
  return asaasCall<AsaasChargeRaw & { creditCard?: { creditCardNumber?: string; creditCardBrand?: string } }>(
    `/payments/${charge.id}/payWithCreditCard`, {
      method: 'POST',
      body: JSON.stringify({
        creditCard,
        creditCardHolderInfo: holderInfo,
        ...(remoteIp ? { remoteIp } : {}),
      }),
    });
}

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
