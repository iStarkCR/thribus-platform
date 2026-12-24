/**
 * Captação — modelo puro: identidade da empresa (deduplicação), classes,
 * filtros e a leitura das colunas de uma planilha.
 *
 * `prospectKey` e `mergeProspect` espelham `prospect_key` e `prospects_merge` da
 * migration 20261224_prospects_offers.sql: mudou aqui, muda lá.
 */

export const STATUSES = [
  { key: 'novo', label: 'Novo', chip: 'chip-muted' },
  { key: 'contatado', label: 'Contatado', chip: 'chip-blue' },
  { key: 'respondeu', label: 'Respondeu', chip: 'chip-amber' },
  { key: 'reuniao', label: 'Reunião', chip: 'chip-amber' },
  { key: 'cliente', label: 'Cliente', chip: 'chip-green' },
  { key: 'descartado', label: 'Descartado', chip: 'chip-red' },
] as const;
export type ProspectStatus = (typeof STATUSES)[number]['key'];

/** Porte da empresa na Receita. MEI até R$ 81 mil/ano, ME até R$ 360 mil, EPP até R$ 4,8 milhões. */
export const COMPANY_SIZES = [
  { key: 'MEI', label: 'MEI' },
  { key: 'ME', label: 'Microempresa (ME)' },
  { key: 'EPP', label: 'Pequeno porte (EPP)' },
  { key: 'DEMAIS', label: 'Média ou grande' },
] as const;
export type CompanySize = (typeof COMPANY_SIZES)[number]['key'] | '';

/** Serviços da Thribus que dá para ofertar. Serviço novo entra só aqui: o banco aceita qualquer chave. */
export const OFFERS = [
  { key: 'colaboradores', label: 'Colaboradores', match: /colaborador/ },
  { key: 'platform', label: 'Platform', match: /platform|plataforma/ },
  { key: 'bi', label: 'BI', match: /\bbi\b|business intelligence|dashboard/ },
  { key: 'credito', label: 'Crédito', match: /credito|emprestimo/ },
  { key: 'talki', label: 'Talki', match: /talki/ },
  { key: 'barberai', label: 'BarberAI', match: /barber ?ai/ },
  { key: 'automacao', label: 'Automação', match: /automac/ },
  { key: 'site', label: 'Site', match: /\bsites?\b|landing/ },
  { key: 'outros', label: 'Outros', match: /\boutros?\b/ },
] as const;
export type Offer = (typeof OFFERS)[number]['key'];

export interface ProspectInput {
  name: string;
  segment: string;
  category: string;
  phone: string;
  whatsapp: string;
  email: string;
  instagram: string;
  website: string;
  mapsUrl: string;
  city: string;
  district: string;
  state: string;
  address: string;
  cnpj: string;
  rating: number | null;
  reviews: number | null;
  status: ProspectStatus;
  /** Alguém já abordou esse lead. Independe do status, que diz em que pé está. */
  worked: boolean;
  /** Vazio quando a planilha não informa: CNPJ sozinho não diz o porte. */
  companySize: CompanySize;
  /** Serviços da Thribus que fazem sentido para o lead; vazio = a definir. */
  offers: Offer[];
  notes: string;
  /** Colunas da planilha que não têm campo próprio, com o nome original. */
  extra: Record<string, string>;
}

export interface Prospect extends ProspectInput {
  id: string;
  baseId: string;
  createdAt: string;
}

export interface ProspectBase {
  id: string;
  name: string;
  source: 'planilha' | 'google';
  count: number;
  createdAt: string;
}

export const CONTACTS = ['phone', 'email', 'instagram'] as const;
export type Contact = (typeof CONTACTS)[number];
export type ProspectSort = 'recent' | 'name' | 'rating' | 'reviews';

export interface ProspectFilter {
  baseId: string | null;
  text: string;
  segment: string | null;
  status: ProspectStatus | null;
  worked: boolean | null;
  companySize: CompanySize | null;
  /** 'none' = ainda sem serviço definido. */
  offer: Offer | 'none' | null;
  city: string | null;
  has: Contact[];
}

export interface ProspectFacets {
  total: number;
  phone: number;
  email: number;
  instagram: number;
  worked: number;
  sizes: Record<string, number>;
  offers: Record<string, number>;
  /** Leads com pelo menos um serviço. */
  offered: number;
  segments: Record<string, number>;
  statuses: Record<string, number>;
  cities: Record<string, number>;
}

export interface SearchTerm { segment: string; query: string }

export interface ProspectSearch {
  id: string;
  baseId: string;
  terms: SearchTerm[];
  place: string;
  depth: number;
  status: 'pending' | 'running' | 'done' | 'error' | 'canceled';
  /** Posição do termo atual em `terms`. */
  term: number;
  stage: 'fila' | 'maps' | 'sites';
  percent: number;
  found: number;
  error: string | null;
  createdAt: string;
}

export const isActive = (s: ProspectSearch) => s.status === 'pending' || s.status === 'running';

// ─── Texto e contatos ──────────────────────────────────────────────────────

export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const digits = (s: string) => s.replace(/\D/g, '');

export function prospectKey(p: Pick<ProspectInput, 'name' | 'phone' | 'city' | 'address'>): string {
  return `${fold(p.name)}|${digits(p.phone).slice(-8) || fold(`${p.city} ${p.address}`)}`;
}

export function formatPhone(raw: string): string {
  let d = digits(raw);
  if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
  if (/^0[38]00\d{7}$/.test(d)) return `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}`;
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return raw.trim();
}

/** Link do WhatsApp: o número próprio dele ou o telefone, quando é celular. */
export function whatsappLink(p: Pick<ProspectInput, 'phone' | 'whatsapp'>): string | null {
  for (const [raw, known] of [[p.whatsapp, true], [p.phone, false]] as const) {
    let d = digits(raw);
    if (d.length > 11 && d.startsWith('55')) d = d.slice(2);
    if (d.length === 11 && d[2] === '9') return `https://wa.me/55${d}`;
    if (known && d.length === 10) return `https://wa.me/55${d}`;
  }
  return null;
}

/** E-mail de enfeite que o robô de busca pega no formulário do site ("nome@gmail.com"). */
const PLACEHOLDER_EMAIL = /^(nome|seunome|seu|seuemail|exemplo|example|email|usuario|user|name|yourname|youremail|yourmailaddress)@(gmail|hotmail|outlook|yahoo|mail|email|melhoremail)\.|@(example|exemplo|domain|dominio|seudominio)\./;

export function cleanEmail(raw: string): string {
  const email = raw.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0].toLowerCase() ?? '';
  return PLACEHOLDER_EMAIL.test(email) ? '' : email;
}

const NOT_A_PROFILE = /^(p|reel|reels|explore|stories|tv|accounts|share)$/i;

export function instagramHandle(raw: string): string {
  const v = raw.trim();
  const url = v.match(/instagram\.com\/([A-Za-z0-9_.]+)/i);
  const handle = url ? url[1] : v.match(/^@?([A-Za-z0-9_.]{2,30})$/)?.[1];
  if (!handle || NOT_A_PROFILE.test(handle) || (!url && !v.startsWith('@') && /\.(com|br|net)$/i.test(handle))) return '';
  return `@${handle.toLowerCase().replace(/\.$/, '')}`;
}

export function httpUrl(raw: string): string {
  const v = raw.trim();
  if (/^https?:\/\//i.test(v)) return v;
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v) ? `https://${v}` : '';
}

/** "Rua X, 10 - Bairro, Cidade - UF, CEP" → bairro, cidade e UF. */
export function parseAddress(address: string): { district: string; city: string; state: string } {
  const m = address.match(/(?:-\s*([^,-]+),\s*)?([^,-]+?)\s*-\s*([A-Z]{2})(?=,|\s|$)/);
  return { district: m?.[1]?.trim() ?? '', city: m?.[2]?.trim() ?? '', state: m?.[3] ?? '' };
}

// ─── Classes ───────────────────────────────────────────────────────────────

/** Classe → termo que vai pro Google. A ordem é a dos botões da pesquisa. */
export const SEARCH_CLASSES: SearchTerm[] = [
  { segment: 'Saúde', query: 'clínicas' },
  { segment: 'Indústria', query: 'indústrias' },
  { segment: 'Tecnologia', query: 'empresas de tecnologia' },
  { segment: 'Hotelaria', query: 'hotéis' },
  { segment: 'Alimentação', query: 'restaurantes' },
  { segment: 'Imobiliário', query: 'imobiliárias' },
  { segment: 'Educação', query: 'escolas particulares' },
  { segment: 'Automotivo', query: 'oficinas mecânicas' },
  { segment: 'Beleza', query: 'salões de beleza' },
  { segment: 'Fitness', query: 'academias' },
  { segment: 'Construção', query: 'construtoras' },
  { segment: 'Serviços corporativos', query: 'escritórios de contabilidade' },
];

const CLASS_RULES: [string, RegExp][] = [
  ['Saúde', /clinic|medic|dentist|odonto|laborator|hospital|saude|health|fisioterap|psicolog|farmac|pharmac|veterinar/],
  ['Hotelaria', /hotel|pousada|resort|hostel|inn\b/],
  ['Educação', /escola|colegio|faculdade|universidade|curso|school|college|educa/],
  ['Fitness', /academia|crossfit|pilates|gym|fitness/],
  ['Beleza', /salao|barbearia|beleza|estetic|cabeleireir|barber|beauty|hair|nail/],
  ['Alimentação', /restaurante|padaria|lanchonete|pizzaria|cafe\b|cafeteria|bakery|restaurant|coffee|hamburg|churrascaria|bar\b/],
  ['Automotivo', /oficina|automot|autopec|auto pec|concessionaria|pneu|mecanica|car dealer|car repair|veiculo/],
  ['Imobiliário', /imobiliari|real estate|corretor de imoveis/],
  ['Construção', /construtora|construcao|engenharia|arquitet|construction/],
  ['Tecnologia', /software|informatica|tecnologia|computa|\bti\b|internet|telecom|computer/],
  ['Indústria', /industri|fabrica|metalurg|manufactur|factory|textil|confeccao/],
  ['Transporte e logística', /transport|logistic|frete|mudanca/],
  ['Serviços corporativos', /contabil|advoca|advogad|consultor|law|account|marketing|publicidade|escritorio/],
  ['Varejo', /loja|mercad|supermerc|store|shop|varejo|comercio|boutique/],
];

export const UNCLASSIFIED = 'Sem classe';

export function classify(...texts: string[]): string {
  const t = fold(texts.join(' '));
  return CLASS_RULES.find(([, re]) => re.test(t))?.[0] ?? UNCLASSIFIED;
}

// ─── Mescla ────────────────────────────────────────────────────────────────

const TEXT_FIELDS = [
  'category', 'phone', 'whatsapp', 'email', 'instagram', 'website', 'mapsUrl',
  'city', 'district', 'state', 'address', 'cnpj', 'notes',
] as const;

/** Mesma empresa de novo: só preenche o que faltava. Nota e avaliações ficam com as mais novas. */
export function mergeProspect<T extends ProspectInput>(old: T, next: ProspectInput): T {
  const out = { ...old, extra: { ...next.extra, ...old.extra } };
  for (const f of TEXT_FIELDS) if (!out[f]) out[f] = next[f];
  if (out.segment === UNCLASSIFIED) out.segment = next.segment;
  out.worked = old.worked || next.worked;
  out.companySize ||= next.companySize;
  if (!out.offers.length) out.offers = next.offers;
  out.rating = next.rating ?? old.rating;
  out.reviews = next.reviews ?? old.reviews;
  return out;
}

export function dedupe(rows: ProspectInput[]): ProspectInput[] {
  const byKey = new Map<string, ProspectInput>();
  for (const r of rows) {
    const k = prospectKey(r);
    const seen = byKey.get(k);
    byKey.set(k, seen ? mergeProspect(seen, r) : r);
  }
  return [...byKey.values()];
}

// ─── Filtro e contagem (modo local) ────────────────────────────────────────

const searchText = (p: ProspectInput) =>
  `${fold([p.name, p.category, p.city, p.district, p.email, p.instagram, p.phone].join(' '))} ${digits(p.phone)}`;

export function matches(p: Prospect, f: ProspectFilter): boolean {
  if (f.segment && p.segment !== f.segment) return false;
  if (f.status && p.status !== f.status) return false;
  if (f.worked !== null && p.worked !== f.worked) return false;
  if (f.companySize && p.companySize !== f.companySize) return false;
  if (f.offer === 'none' ? p.offers.length : f.offer && !p.offers.includes(f.offer)) return false;
  if (f.city && p.city !== f.city) return false;
  if (f.has.some((c) => !p[c])) return false;
  return !f.text || searchText(p).includes(fold(f.text));
}

export function sortProspects(rows: Prospect[], sort: ProspectSort): Prospect[] {
  if (sort === 'name') return [...rows].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  if (sort === 'recent') return [...rows].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return [...rows].sort((a, b) => (b[sort] ?? -1) - (a[sort] ?? -1));
}

export function countFacets(rows: Prospect[]): ProspectFacets {
  const out: ProspectFacets = { total: rows.length, phone: 0, email: 0, instagram: 0, worked: 0, sizes: {}, offers: {}, offered: 0, segments: {}, statuses: {}, cities: {} };
  const add = (into: Record<string, number>, k: string) => { if (k) into[k] = (into[k] ?? 0) + 1; };
  for (const p of rows) {
    for (const c of CONTACTS) if (p[c]) out[c]++;
    if (p.worked) out.worked++;
    add(out.sizes, p.companySize);
    if (p.offers.length) out.offered++;
    for (const o of p.offers) add(out.offers, o);
    add(out.segments, p.segment);
    add(out.statuses, p.status);
    add(out.cities, p.city);
  }
  return out;
}

// ─── Colunas da planilha ───────────────────────────────────────────────────

export type ColumnTarget = Exclude<keyof ProspectInput, 'extra'> | 'extra' | 'skip';

export const COLUMN_FIELDS: { key: Exclude<ColumnTarget, 'extra' | 'skip'>; label: string; names: string[] }[] = [
  { key: 'name', label: 'Empresa', names: ['empresa', 'negocio', 'nome fantasia', 'nome da empresa', 'estabelecimento', 'nome', 'title', 'name', 'razao social', 'cliente'] },
  { key: 'segment', label: 'Classe', names: ['classe', 'segmento', 'setor', 'ramo'] },
  { key: 'category', label: 'Categoria', names: ['categoria no google', 'categoria', 'category', 'atividade'] },
  { key: 'phone', label: 'Telefone', names: ['telefone', 'telefone whatsapp', 'telefone 1', 'celular', 'fone', 'tel', 'phone', 'numero'] },
  { key: 'whatsapp', label: 'WhatsApp', names: ['whatsapp', 'whats', 'zap'] },
  { key: 'email', label: 'E-mail', names: ['e mail', 'email', 'emails'] },
  { key: 'instagram', label: 'Instagram', names: ['instagram', 'insta', 'rede social', 'redes sociais'] },
  { key: 'website', label: 'Site', names: ['site', 'website', 'site ou rede social', 'url'] },
  { key: 'mapsUrl', label: 'Google Maps', names: ['google maps', 'maps', 'link'] },
  { key: 'city', label: 'Cidade', names: ['cidade', 'municipio', 'city'] },
  { key: 'district', label: 'Bairro', names: ['bairro', 'regiao', 'district'] },
  { key: 'state', label: 'UF', names: ['uf', 'estado', 'state'] },
  { key: 'address', label: 'Endereço', names: ['endereco', 'logradouro', 'address'] },
  { key: 'cnpj', label: 'CNPJ', names: ['cnpj', 'cpf cnpj'] },
  { key: 'rating', label: 'Nota no Google', names: ['nota google', 'avaliacao google', 'nota', 'rating', 'review rating'] },
  { key: 'reviews', label: 'Avaliações', names: ['avaliacoes', 'n avaliacoes', 'n de avaliacoes', 'review count', 'reviews'] },
  { key: 'status', label: 'Status', names: ['status do contato', 'status contato'] },
  { key: 'worked', label: 'Já trabalhado', names: ['ja trabalhado', 'trabalhado', 'lead trabalhado', 'ja contatado', 'ja abordado'] },
  { key: 'companySize', label: 'Porte', names: ['porte na receita', 'porte', 'porte da empresa'] },
  { key: 'offers', label: 'Serviço', names: ['servico', 'servicos', 'servico a ofertar', 'produto de entrada', 'produto sugerido', 'uso sugerido', 'oferta'] },
  { key: 'notes', label: 'Observações', names: ['observacoes', 'observacao', 'notas', 'obs'] },
];

export interface SheetTable {
  header: string[];
  rows: string[][];
  /** Endereço por trás da célula ("Abrir" com link), por linha e coluna. */
  link: (row: number, col: number) => string;
}

/** A tabela raramente começa na linha 1: relatórios trazem título e capa antes. */
export function findHeaderRow(rows: string[][]): number {
  const known = new Set(COLUMN_FIELDS.flatMap((f) => f.names));
  let best = 0;
  let bestScore = 1;
  rows.slice(0, 25).forEach((r, i) => {
    const score = r.filter((c) => known.has(fold(c))).length;
    if (score > bestScore) { best = i; bestScore = score; }
  });
  return best;
}

export function guessColumns(table: SheetTable): ColumnTarget[] {
  const heads = table.header.map(fold);
  const sample = table.rows.slice(0, 200);
  const out = heads.map((h, c): ColumnTarget => {
    const values = sample.map((r) => r[c] ?? '').filter(Boolean);
    return !h || !values.length || values.some((v) => /^[[{]/.test(v)) ? 'skip' : 'extra';
  });
  const free = (c: number) => c >= 0 && out[c] === 'extra';
  for (const f of COLUMN_FIELDS) {
    const exact = f.names.map((n) => heads.indexOf(n)).find(free);
    const col = exact ?? heads.findIndex((h, c) => free(c) && f.names.some((n) => n.length > 3 && h.startsWith(`${n} `)));
    if (free(col)) out[col] = f.key;
  }
  return out;
}

const parseNumber = (v: string): number | null => {
  const t = v.trim();
  const clean = /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t.replace(',', '.');
  const x = Number.parseFloat(clean);
  return Number.isFinite(x) ? x : null;
};

export function parseStatus(v: string): ProspectStatus {
  const t = fold(v);
  if (/sem interesse|descart|perdid|nao quer/.test(t)) return 'descartado';
  if (/^(nao|a) /.test(t)) return 'novo';
  if (/cliente|fechad|ganho/.test(t)) return 'cliente';
  if (/reuni/.test(t)) return 'reuniao';
  if (/respond/.test(t)) return 'respondeu';
  if (/contat|enviad|abordad/.test(t)) return 'contatado';
  return 'novo';
}

export const parseWorked = (v: string): boolean => /^(sim|s|x|1|ok|true|verdadeiro|trabalhado|contatado|abordado)$/.test(fold(v));

export function parseCompanySize(v: string): CompanySize {
  const t = fold(v);
  if (/\bmei\b|microempreendedor/.test(t)) return 'MEI';
  if (/\bepp\b|pequeno porte/.test(t)) return 'EPP';
  if (/^me$|microempresa|micro empresa/.test(t)) return 'ME';
  if (/^demais|medi[oa]|grande/.test(t)) return 'DEMAIS';
  return '';
}

export function parseOffers(v: string): Offer[] {
  const t = fold(v);
  return OFFERS.filter((o) => o.match.test(t)).map((o) => o.key);
}

export const offerLabels = (offers: Offer[]): string[] => OFFERS.filter((o) => offers.includes(o.key)).map((o) => o.label);

/** Mudar o status para qualquer coisa além de "Novo" já é ter trabalhado o lead. */
export const statusPatch = (status: ProspectStatus): { status: ProspectStatus; worked?: true } =>
  (status === 'novo' ? { status } : { status, worked: true });

export const emptyProspect = (): ProspectInput => ({
  name: '', segment: '', category: '', phone: '', whatsapp: '', email: '', instagram: '', website: '', mapsUrl: '',
  city: '', district: '', state: '', address: '', cnpj: '', rating: null, reviews: null, status: 'novo', worked: false, companySize: '', offers: [], notes: '', extra: {},
});

export function readProspects(table: SheetTable, columns: ColumnTarget[]): ProspectInput[] {
  const legalName = table.header.findIndex((h) => fold(h) === 'razao social');
  const out: ProspectInput[] = [];
  table.rows.forEach((cells, r) => {
    const p = emptyProspect();
    columns.forEach((target, c) => {
      const text = (cells[c] ?? '').trim().slice(0, target === 'name' || target === 'address' ? 300 : 4000);
      const link = table.link(r, c);
      if (target === 'skip' || (!text && !link)) return;
      switch (target) {
        case 'extra': p.extra[table.header[c]] = link || text; break;
        case 'phone': p.phone = formatPhone(text); break;
        case 'whatsapp': p.whatsapp = formatPhone(link.match(/(?:wa\.me\/|phone=)(\d+)/)?.[1] ?? (digits(text) ? text : '')); break;
        case 'email': p.email = cleanEmail(`${text} ${link}`); break;
        case 'instagram': {
          p.instagram = instagramHandle(link || text);
          if (!p.instagram && httpUrl(link || text)) p.extra[table.header[c]] = link || text;
          break;
        }
        case 'website': {
          const url = httpUrl(link || text);
          if (/instagram\.com\//i.test(url)) p.instagram ||= instagramHandle(url);
          else p.website = url;
          break;
        }
        case 'mapsUrl': p.mapsUrl = httpUrl(link || text); break;
        case 'rating': p.rating = parseNumber(text); break;
        case 'reviews': p.reviews = parseNumber(text); break;
        case 'status': p.status = parseStatus(text); break;
        case 'worked': p.worked = parseWorked(text); break;
        case 'offers':
          p.offers = parseOffers(text);
          if (!p.offers.length) p.extra[table.header[c]] = text;
          break;
        case 'companySize':
          p.companySize = parseCompanySize(text);
          if (!p.companySize) p.extra[table.header[c]] = text;
          break;
        default: p[target] = text;
      }
    });
    p.name ||= (cells[legalName] ?? '').trim();
    p.worked ||= p.status !== 'novo';
    if (!p.name) return;
    p.segment ||= classify(p.category, p.name);
    if (!p.city && p.address) {
      const a = parseAddress(p.address);
      p.city = a.city;
      p.district ||= a.district;
      p.state ||= a.state;
    }
    out.push(p);
  });
  return out;
}

// ─── Exportação ────────────────────────────────────────────────────────────

/** CSV que o Excel em português abre direto (`;` e BOM); célula nunca vira fórmula. */
export function toCsv(rows: Prospect[]): string {
  const extras = [...new Set(rows.flatMap((p) => Object.keys(p.extra)))];
  const cell = (v: string | number | null) => {
    const s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : v;
    const safe = /^[=+\-@\t]/.test(s) && !/^\+?[\d\s()-]+$/.test(s) ? `'${s}` : s;
    return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = [...COLUMN_FIELDS.map((f) => f.label), ...extras];
  const lines = rows.map((p) => [
    ...COLUMN_FIELDS.map((f) => cell(
      f.key === 'instagram' && p.instagram ? `https://instagram.com/${p.instagram.slice(1)}`
        : f.key === 'status' ? STATUSES.find((s) => s.key === p.status)?.label ?? p.status
          : f.key === 'worked' ? (p.worked ? 'Sim' : 'Não')
            : f.key === 'companySize' ? COMPANY_SIZES.find((s) => s.key === p.companySize)?.label ?? ''
              : f.key === 'offers' ? offerLabels(p.offers).join(', ')
                : p[f.key],
    )),
    ...extras.map((k) => cell(p.extra[k] ?? '')),
  ].join(';'));
  return `\ufeff${[head.map(cell).join(';'), ...lines].join('\r\n')}`;
}
