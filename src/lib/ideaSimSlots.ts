/**
 * Simulador de Ideias v2 — sorteio determinístico do painel.
 *
 * O código decide QUEM são as personas (nome, idade, cidade/UF, classe/porte,
 * segmento, ocupação, predisposição, estilo de fala); a LLM só dá voz a elas.
 * Mesma config (inclusive a seed) ⇒ mesmos slots, o que permite A/B pareado
 * por slot_no entre versões da ideia.
 */

import { PREDISPOSITIONS, PREDISPOSITION_LABEL, REGIONS, REGION_LABEL, UF_REGION } from '@/lib/ideaSimModel';
import type {
  Dist,
  Harshness,
  IdeaBrief,
  PanelAudience,
  PanelConfig,
  PanelSegment,
  PersonaKind,
  PersonaSlot,
  Predisposition,
  Region,
} from '@/lib/ideaSimModel';

type Rng = () => number;
type Gender = 'f' | 'm';
type AgeRange = [number, number];

// ─── Dados embutidos ───────────────────────────────────────────────────────

// População IBGE 2022 (milhões) + capital primeiro.
const UF_DATA: Record<string, { name: string; pop: number; cities: string[] }> = {
  SP: { name: 'São Paulo', pop: 44.41, cities: ['São Paulo', 'Campinas', 'Guarulhos', 'Ribeirão Preto'] },
  MG: { name: 'Minas Gerais', pop: 20.54, cities: ['Belo Horizonte', 'Uberlândia', 'Contagem', 'Juiz de Fora'] },
  RJ: { name: 'Rio de Janeiro', pop: 16.05, cities: ['Rio de Janeiro', 'São Gonçalo', 'Niterói', 'Duque de Caxias'] },
  BA: { name: 'Bahia', pop: 14.14, cities: ['Salvador', 'Feira de Santana', 'Vitória da Conquista', 'Camaçari'] },
  PR: { name: 'Paraná', pop: 11.44, cities: ['Curitiba', 'Londrina', 'Maringá', 'Ponta Grossa'] },
  RS: { name: 'Rio Grande do Sul', pop: 10.88, cities: ['Porto Alegre', 'Caxias do Sul', 'Pelotas', 'Canoas'] },
  PE: { name: 'Pernambuco', pop: 9.06, cities: ['Recife', 'Jaboatão dos Guararapes', 'Olinda', 'Caruaru'] },
  CE: { name: 'Ceará', pop: 8.79, cities: ['Fortaleza', 'Caucaia', 'Juazeiro do Norte', 'Sobral'] },
  PA: { name: 'Pará', pop: 8.12, cities: ['Belém', 'Ananindeua', 'Santarém', 'Marabá'] },
  SC: { name: 'Santa Catarina', pop: 7.61, cities: ['Florianópolis', 'Joinville', 'Blumenau', 'Chapecó'] },
  GO: { name: 'Goiás', pop: 7.06, cities: ['Goiânia', 'Aparecida de Goiânia', 'Anápolis', 'Rio Verde'] },
  MA: { name: 'Maranhão', pop: 6.78, cities: ['São Luís', 'Imperatriz', 'São José de Ribamar'] },
  PB: { name: 'Paraíba', pop: 3.97, cities: ['João Pessoa', 'Campina Grande', 'Santa Rita'] },
  AM: { name: 'Amazonas', pop: 3.94, cities: ['Manaus', 'Parintins', 'Itacoatiara'] },
  ES: { name: 'Espírito Santo', pop: 3.83, cities: ['Vitória', 'Vila Velha', 'Serra', 'Cariacica'] },
  MT: { name: 'Mato Grosso', pop: 3.66, cities: ['Cuiabá', 'Várzea Grande', 'Rondonópolis', 'Sinop'] },
  RN: { name: 'Rio Grande do Norte', pop: 3.3, cities: ['Natal', 'Mossoró', 'Parnamirim'] },
  PI: { name: 'Piauí', pop: 3.27, cities: ['Teresina', 'Parnaíba', 'Picos'] },
  AL: { name: 'Alagoas', pop: 3.13, cities: ['Maceió', 'Arapiraca'] },
  DF: { name: 'Distrito Federal', pop: 2.82, cities: ['Brasília', 'Taguatinga', 'Ceilândia'] },
  MS: { name: 'Mato Grosso do Sul', pop: 2.76, cities: ['Campo Grande', 'Dourados', 'Três Lagoas'] },
  SE: { name: 'Sergipe', pop: 2.21, cities: ['Aracaju', 'Nossa Senhora do Socorro', 'Lagarto'] },
  RO: { name: 'Rondônia', pop: 1.58, cities: ['Porto Velho', 'Ji-Paraná'] },
  TO: { name: 'Tocantins', pop: 1.51, cities: ['Palmas', 'Araguaína', 'Gurupi'] },
  AC: { name: 'Acre', pop: 0.83, cities: ['Rio Branco', 'Cruzeiro do Sul'] },
  AP: { name: 'Amapá', pop: 0.73, cities: ['Macapá', 'Santana'] },
  RR: { name: 'Roraima', pop: 0.64, cities: ['Boa Vista', 'Rorainópolis'] },
};
const UFS = Object.keys(UF_DATA);

// [jovem, meia-idade, mais velho] — nome coerente com a idade sorteada.
const FIRST_NAMES: Record<Gender, [string[], string[], string[]]> = {
  f: [
    ['Júlia', 'Isabela', 'Larissa', 'Beatriz', 'Letícia', 'Gabriela', 'Mariana', 'Amanda', 'Bruna', 'Yasmin', 'Giovanna', 'Vitória', 'Ana Clara', 'Maria Eduarda', 'Lívia', 'Rafaela', 'Nicole'],
    ['Juliana', 'Fernanda', 'Patrícia', 'Aline', 'Daniela', 'Priscila', 'Vanessa', 'Tatiane', 'Renata', 'Camila', 'Jéssica', 'Carolina', 'Luciana', 'Adriana', 'Michele', 'Natália', 'Ana Paula'],
    ['Maria José', 'Terezinha', 'Sônia', 'Vera Lúcia', 'Regina', 'Márcia', 'Rosângela', 'Lúcia', 'Maria de Fátima', 'Aparecida', 'Raimunda', 'Francisca', 'Neide', 'Sandra', 'Célia', 'Marlene', 'Solange'],
  ],
  m: [
    ['Lucas', 'Gabriel', 'Matheus', 'Pedro Henrique', 'João Pedro', 'Guilherme', 'Gustavo', 'Felipe', 'Vinícius', 'Kauã', 'Caio', 'Enzo', 'Davi', 'Igor', 'Kaique', 'Ryan', 'Arthur'],
    ['Rodrigo', 'Thiago', 'Bruno', 'Leandro', 'Fábio', 'Marcelo', 'Anderson', 'Alexandre', 'Diego', 'Eduardo', 'Ricardo', 'Daniel', 'André', 'Rafael', 'Wellington', 'Fabrício', 'Leonardo'],
    ['Antônio', 'Francisco', 'José Carlos', 'Sebastião', 'Raimundo', 'João Batista', 'Luiz Carlos', 'Paulo Roberto', 'Carlos Alberto', 'Jorge', 'Valdir', 'Sérgio', 'Edson', 'Gilberto', 'Osvaldo', 'Geraldo', 'Cícero'],
  ],
};

const SURNAMES = [
  'Silva', 'Santos', 'Oliveira', 'Souza', 'Rodrigues', 'Ferreira', 'Alves', 'Pereira', 'Lima', 'Gomes',
  'Costa', 'Ribeiro', 'Martins', 'Carvalho', 'Almeida', 'Lopes', 'Soares', 'Fernandes', 'Vieira', 'Barbosa',
  'Rocha', 'Dias', 'Nascimento', 'Andrade', 'Moreira', 'Nunes', 'Marques', 'Machado', 'Mendes', 'Freitas',
  'Cardoso', 'Ramos', 'Gonçalves', 'Santana', 'Teixeira', 'Araújo', 'Pinto', 'Correia', 'Cavalcanti', 'Moura',
  'Batista', 'Campos', 'Monteiro', 'Barros', 'Rezende', 'Castro', 'Fonseca', 'Bezerra', 'Medeiros', 'Tavares',
  'Cunha', 'Farias', 'Pires', 'Brito', 'Siqueira', 'Melo', 'Miranda', 'Coelho', 'Borges', 'Queiroz',
  'Xavier', 'Sales', 'Leite', 'Duarte', 'Matos', 'Aguiar', 'Prado', 'Peixoto', 'Guimarães', 'Viana',
];
const SURNAME_WEIGHTS = SURNAMES.map((_, i) => (i < 4 ? 4 : i < 10 ? 2.5 : 1));
const SURNAMES_SOUTH = ['Schmidt', 'Becker', 'Müller', 'Zanella', 'Bortolini', 'Fischer', 'Weber', 'Rossi', 'Wagner', 'Hoffmann', 'Kowalski', 'Bianchi'];
const SURNAMES_NORTHEAST = ['Albuquerque', 'Holanda', 'Nóbrega', 'Wanderley', 'Feitosa', 'Sampaio', 'Maia', 'Brandão'];
const SURNAMES_NIKKEI = ['Tanaka', 'Nakamura', 'Yamamoto', 'Sato', 'Suzuki', 'Kobayashi'];

const AGE_BANDS: { label: string; lo: number; hi: number; w: number }[] = [
  { label: '18-24', lo: 18, hi: 24, w: 0.14 },
  { label: '25-34', lo: 25, hi: 34, w: 0.21 },
  { label: '35-44', lo: 35, hi: 44, w: 0.21 },
  { label: '45-54', lo: 45, hi: 54, w: 0.18 },
  { label: '55-64', lo: 55, hi: 64, w: 0.15 },
  { label: '65+', lo: 65, hi: 80, w: 0.11 },
];
const B2B_MIN_AGE = 25;

const B2C_BANDS = ['A', 'B', 'C', 'D/E'];
const B2B_BANDS = ['MEI', 'Pequena', 'Média', 'Grande'];
const B2C_BASE = [0.05, 0.2, 0.48, 0.27];
const B2B_BASE = [0.35, 0.35, 0.2, 0.1];
const BAND_LABEL: Record<string, string> = {
  A: 'Classe A', B: 'Classe B', C: 'Classe C', 'D/E': 'Classe D/E',
  MEI: 'MEI', Pequena: 'Pequena', Média: 'Média', Grande: 'Grande',
};

// Ajustes de classe/porte pra não sair "médico classe D/E" nem "diarista classe A".
const B2C_OCCUPATION_HINTS: [RegExp, number[]][] = [
  [/\b(medic|advogad|engenheir|dentist|odontolog|diretor|executiv|empresari|juiz|promotor|arquitet|piloto|investidor|ceo|cfo|cto|socio|psicolog|veterinari|cirurgi|economista|auditor)/, [0.25, 0.55, 0.2, 0]],
  [/\b(diarista|faxineir|domestic|ajudante|servente|pedreir|catador|entregador|motoboy|gari\b|porteir|cuidador|manicure|costureir|lavrador|trabalhador rural|ambulante|camelo|frentista|repositor|operador de caixa|caixa de supermercado|vigilante|cobrador|baba\b|garcom|garconete|auxiliar de (limpeza|servicos|cozinha)|zelador|cozinheir|chapeiro|estoquista|recepcionista|atendente|motorista de aplicativo|feirante)/, [0, 0.05, 0.5, 0.45]],
  [/\b(analista|desenvolvedor|programador|professor|enfermeir|contador|designer|corretor|consultor|coordenador|supervisor|tecnico|bancari|servidor publico|funcionario publico|policial|militar)/, [0.03, 0.3, 0.55, 0.12]],
];
const B2C_SEGMENT_HINTS: [RegExp, number[]][] = [
  [/alta renda|classe a\b|alto padrao|luxo|premium|abastad/, [0.35, 0.5, 0.15, 0]],
  [/baixa renda|classe d\b|classe e\b|periferia|favela|bolsa familia|cadunico/, [0, 0.05, 0.4, 0.55]],
  [/classe media alta|classe b\b/, [0.1, 0.6, 0.3, 0]],
  [/classe c\b|classe media/, [0, 0.2, 0.65, 0.15]],
];
const B2B_SEGMENT_HINTS: [RegExp, number[]][] = [
  [/\bmei\b|microempreendedor|autonom|freelancer|profissional liberal|prestador(es)? de servico/, [0.7, 0.3, 0, 0]],
  [/\bpmes?\b|pequenas e medias/, [0.1, 0.55, 0.35, 0]],
  [/grandes? (empresas|corporac|redes|industrias|varejistas)|grande porte|corporativ|enterprise|multinacion/, [0, 0.05, 0.35, 0.6]],
  [/medias? empresas|medio porte|mid.?market/, [0, 0.2, 0.6, 0.2]],
  [/pequen|micro ?empresa|comercio local|negocio local|lojista|de bairro/, [0.25, 0.6, 0.15, 0]],
];
const B2B_OCCUPATION_HINTS: [RegExp, number[]][] = [
  [/\bmei\b|microempreendedor|autonom|freelancer/, [0.85, 0.15, 0, 0]],
  [/\b(ceo|cfo|cio|cto|coo|diretor|diretora|head|vp|controller)\b|gerente de (compras|ti|rh|operacoes)/, [0, 0.15, 0.45, 0.4]],
];

const PREDISPOSITION_MIX: Record<Harshness, number[]> = {
  amigavel: [0.25, 0.35, 0.2, 0.15, 0.05],
  realista: [0.12, 0.28, 0.25, 0.23, 0.12],
  duro: [0.05, 0.17, 0.23, 0.3, 0.25],
};

const SPEECH: { text: string; not?: Predisposition[]; maxAge?: number }[] = [
  { text: 'direto e curto' },
  { text: 'desconfiado, faz perguntas', not: ['entusiasta'] },
  { text: 'animado, usa exclamação', not: ['cetico', 'resistente'] },
  { text: 'formal e educado' },
  { text: 'usa gíria regional' },
  { text: 'pragmático, fala de números' },
  { text: 'conta casos da própria vida' },
  { text: 'irônico, meio sarcástico', not: ['entusiasta', 'aberto'] },
  { text: 'detalhista, compara com o que já usa' },
  { text: 'pensa no bolso, pergunta o preço logo' },
  { text: 'calmo, pensa em voz alta' },
  { text: 'escreve como no WhatsApp, abrevia palavras', maxAge: 50 },
  { text: 'emotivo, fala da família' },
];

const GENERIC_OCCUPATIONS: Record<PersonaKind, string[]> = {
  b2c: ['Assistente administrativo', 'Vendedor', 'Professor', 'Motorista de aplicativo', 'Técnico de enfermagem', 'Analista financeiro', 'Autônomo', 'Comerciante', 'Estudante universitário', 'Recepcionista'],
  b2b: ['Dono de comércio', 'Sócio de agência', 'Gerente de operações', 'Diretor financeiro', 'Microempreendedor individual', 'Coordenador de compras'],
};

const KIND_LABEL: Record<PersonaKind, string> = { b2c: 'Consumidores (B2C)', b2b: 'Empresas (B2B)' };

// ─── PRNG e alocação ───────────────────────────────────────────────────────

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function newSeed(): number {
  return 1 + Math.floor(Math.random() * 0x7ffffffe);
}

// Streams independentes por aspecto: mexer no sorteio de nomes não embaralha as UFs.
function stream(seed: number, salt: number): Rng {
  return mulberry32((seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0);
}

function largestRemainder(weights: number[], total: number): number[] {
  const n = Math.max(0, Math.floor(total));
  const valid = weights.map((x) => (Number.isFinite(x) && x > 0 ? x : 0));
  const sum = valid.reduce((s, x) => s + x, 0);
  const w = sum > 0 ? valid : valid.map(() => 1);
  const wSum = sum > 0 ? sum : w.length;
  if (!w.length || !n) return w.map(() => 0);
  const raw = w.map((x) => (x / wSum) * n);
  const counts = raw.map(Math.floor);
  const order = w
    .map((_, i) => i)
    .filter((i) => w[i] > 0)
    .sort((a, b) => raw[b] - counts[b] - (raw[a] - counts[a]) || w[b] - w[a] || a - b);
  let left = n - counts.reduce((s, c) => s + c, 0);
  for (let k = 0; left > 0; k++, left--) counts[order[k % order.length]]++;
  return counts;
}

export function allocateCounts(shares: number[], total: number): number[] {
  const counts = largestRemainder(shares, total);
  const positive = shares.map((s, i) => (Number.isFinite(s) && s > 0 ? i : -1)).filter((i) => i >= 0);
  if (!positive.length || Math.floor(total) < positive.length) return counts;
  for (const i of positive) {
    if (counts[i] > 0) continue;
    let donor = -1;
    for (const j of positive) if (counts[j] > 1 && (donor < 0 || counts[j] > counts[donor])) donor = j;
    counts[donor]--;
    counts[i]++;
  }
  return counts;
}

function shuffle<T>(arr: T[], rng: Rng): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function expand<T>(items: readonly T[], counts: number[]): T[] {
  const out: T[] = [];
  items.forEach((item, i) => { for (let k = 0; k < counts[i]; k++) out.push(item); });
  return out;
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)];
}

function pickWeighted<T>(items: readonly T[], weights: readonly number[], rng: Rng): T {
  const total = weights.reduce((s, w) => s + w, 0);
  let r = rng() * total;
  let last = 0;
  for (let i = 0; i < items.length; i++) {
    if (weights[i] <= 0) continue;
    last = i;
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[last];
}

// ─── Texto ─────────────────────────────────────────────────────────────────

function stripAccents(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function norm(s: string): string {
  return stripAccents(s).toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Região da ficha → ufs/regions ─────────────────────────────────────────

// "Sul de Minas", "Grande SP", "interior de São Paulo": o qualificador é engolido
// junto com o lugar pra não virar região.
const QUALIFIER = '(?:(?:norte|sul|leste|oeste|nordeste|noroeste|sudeste|sudoeste|centro|interior|litoral|grande|regiao metropolitana)\\s+(?:d[aeo]s?\\s+)?)?';

// Nomes que são palavras comuns ("natal", "palmas", "boa vista") ou o "para" sem acento.
const AMBIGUOUS_PLACES = new Set([
  'para', 'natal', 'palmas', 'vitoria', 'serra', 'contagem', 'imperatriz', 'santana', 'picos', 'lagarto',
  'sobral', 'canoas', 'pelotas', 'santa rita', 'boa vista',
]);

const EXTRA_PLACES: [string, string][] = [
  ['sampa', 'SP'], ['rio', 'RJ'], ['abc paulista', 'SP'], ['baixada santista', 'SP'], ['bh', 'MG'], ['sul de minas', 'MG'], ['norte de minas', 'MG'], ['triangulo mineiro', 'MG'],
  ['baixada fluminense', 'RJ'], ['floripa', 'SC'], ['vale do itajai', 'SC'], ['serra gaucha', 'RS'], ['estado do para', 'PA'],
  ['sp', 'SP'], ['rj', 'RJ'], ['mg', 'MG'], ['rs', 'RS'], ['df', 'DF'], ['sc', 'SC'], ['ba', 'BA'], ['rn', 'RN'], ['pb', 'PB'], ['mt', 'MT'],
];

const DEMONYMS: [string, string][] = [
  ['paulist(?:a|as|ano|ana|anos|anas)', 'SP'], ['cariocas?', 'RJ'], ['fluminenses?', 'RJ'], ['mineir[oa]s?', 'MG'],
  ['gauch[oa]s?', 'RS'], ['baian[oa]s?', 'BA'], ['capixabas?', 'ES'], ['catarinenses?', 'SC'], ['paranaenses?', 'PR'],
  ['pernambucan[oa]s?', 'PE'], ['cearenses?', 'CE'], ['goian[oa]s?', 'GO'], ['amazonenses?', 'AM'], ['paraenses?', 'PA'],
  ['potiguar(?:es)?', 'RN'], ['paraiban[oa]s?', 'PB'], ['alagoan[oa]s?', 'AL'], ['sergipan[oa]s?', 'SE'], ['piauienses?', 'PI'],
  ['maranhenses?', 'MA'], ['brasilienses?', 'DF'], ['sul-mato-grossenses?', 'MS'], ['mato-grossenses?', 'MT'],
  ['tocantinenses?', 'TO'], ['rondonienses?', 'RO'], ['roraimenses?', 'RR'], ['acrean[oa]s?', 'AC'], ['amapaenses?', 'AP'],
];

const placeRe = (src: string) => new RegExp(`(^|[^a-z0-9])${QUALIFIER}${src}(?![a-z0-9])`, 'g');

const PLACE_RES: [RegExp, string][] = [
  ...[
    ...UFS.flatMap((uf): [string, string][] => [
      [norm(UF_DATA[uf].name), uf],
      ...UF_DATA[uf].cities.map((c): [string, string] => [norm(c), uf]),
    ]).filter(([alias]) => !AMBIGUOUS_PLACES.has(alias)),
    ...EXTRA_PLACES,
  ]
    .sort((a, b) => b[0].length - a[0].length)
    .map(([alias, uf]): [RegExp, string] => [placeRe(escapeRe(alias)), uf]),
  ...DEMONYMS.map(([src, uf]): [RegExp, string] => [placeRe(src), uf]),
];

// Siglas só em maiúsculas ("SE", "TO", "PA" minúsculos são palavras comuns).
const UF_CODE_RE = new RegExp(`${QUALIFIER}\\b(${UFS.join('|')})\\b`, 'gi');
const PARA_RE = /(^|[^A-Za-zÀ-ÿ])[Pp][Aa][Rr][áÁ](?![A-Za-zÀ-ÿ])/g;
const NOT_REGION_RE = /\b(?:zona|america|hemisferio|coreia|africa|polo)\s+(?:d[aeo]\s+)?(?:norte|sul|leste|oeste)\b/g;
const REGION_RES: [RegExp, Region][] = [
  [/\bnordest(?:e|in[oa]s?)\b/g, 'NE'],
  [/\bcentro[\s-]*oeste\b/g, 'CO'],
  [/\bsudeste\b/g, 'SE'],
  [/\b(?:norte|nortistas?)\b/g, 'N'],
  [/\b(?:sul|sulistas?)\b/g, 'S'],
];

function inferPlace(text: string): { ufs: string[] | null; regions: Region[] | null } {
  const ufs = new Set<string>();
  const regions = new Set<Region>();

  let s = text.replace(PARA_RE, (_m, pre: string) => { ufs.add('PA'); return `${pre} `; });
  s = stripAccents(s).replace(UF_CODE_RE, (m, code: string) => {
    if (code !== code.toUpperCase()) return m;
    ufs.add(code);
    return ' ';
  });
  let low = s.toLowerCase();
  for (const [re, uf] of PLACE_RES) low = low.replace(re, (_m, pre: string) => { ufs.add(uf); return `${pre} `; });
  low = low.replace(NOT_REGION_RE, ' ');
  for (const [re, region] of REGION_RES) low = low.replace(re, () => { regions.add(region); return ' '; });

  const regionList = REGIONS.filter((r) => regions.has(r));
  const outside = UFS.filter((uf) => ufs.has(uf) && !regions.has(UF_REGION[uf]));
  if (!outside.length) return { ufs: null, regions: regionList.length ? regionList : null };
  if (!regionList.length) return { ufs: outside, regions: null };
  return { ufs: UFS.filter((uf) => ufs.has(uf) || regions.has(UF_REGION[uf])), regions: null };
}

// ─── Heurísticas por segmento/ocupação ─────────────────────────────────────

function segmentAgeHint(text: string): AgeRange | null {
  let m = text.match(/(\d{2})\s*(?:a|e|-|–|ate)\s*(\d{2})\s*anos/);
  if (m) return [+m[1], +m[2]];
  m = text.match(/(?:acima de|mais de|a partir de|maiores de)\s*(\d{2})\s*anos|(\d{2})\s*(?:\+|anos ou mais)/);
  if (m) return [+(m[1] ?? m[2]), 90];
  m = text.match(/(?:ate|menos de|abaixo de|menores de)\s*(\d{2})\s*anos/);
  if (m) return [18, +m[1]];
  if (/\bidos[oa]s?\b|terceira idade|melhor idade|aposentad/.test(text)) return [60, 90];
  if (/\bjove(?:m|ns)\b|universitari|estudantes|geracao z|gen z/.test(text)) return [18, 29];
  return null;
}

function occupationAgeHint(occ: string): AgeRange | null {
  if (/estudante|universitari|estagiari|vestibulando|jovem aprendiz/.test(occ)) return [18, 26];
  if (/recem[- ]formad|trainee/.test(occ)) return [21, 28];
  if (/aposentad|pensionista/.test(occ)) return [60, 90];
  return null;
}

function narrow(range: AgeRange, hint: AgeRange | null): AgeRange {
  if (!hint) return range;
  const lo = Math.max(range[0], hint[0]);
  const hi = Math.min(range[1], hint[1]);
  return lo <= hi ? [lo, hi] : range;
}

function sampleAge([lo, hi]: AgeRange, rng: Rng): number {
  const parts = AGE_BANDS.map((b) => {
    const top = b.label === '65+' ? Math.max(b.hi, hi) : b.hi;
    const a = Math.max(b.lo, lo);
    const z = Math.min(top, hi);
    return { a, z, w: z >= a ? (b.w * (z - a + 1)) / (top - b.lo + 1) : 0 };
  }).filter((p) => p.w > 0);
  if (!parts.length) return lo + Math.floor(rng() * (hi - lo + 1));
  const p = pickWeighted(parts, parts.map((x) => x.w), rng);
  return p.a + Math.floor(rng() * (p.z - p.a + 1));
}

function ageBandOf(age: number): string {
  if (age < 25) return '18-24';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  if (age < 65) return '55-64';
  return '65+';
}

function segmentGender(text: string): Gender | null {
  const female = /\b(maes?|mulheres|gestantes|gravidas|donas de casa|empreendedoras)\b/.test(text);
  const male = /\bhomens\b/.test(text);
  if (female && !male && !/\bpais\b/.test(text)) return 'f';
  if (male && !female) return 'm';
  return null;
}

const FEMALE_OCCUPATION_WORDS = new Set(['dona', 'mae', 'manicure', 'diarista', 'baba', 'domestica', 'gestante']);
const MALE_OCCUPATION_WORDS = new Set(['pai', 'pedreiro', 'motoboy', 'garcom', 'padre']);

function occupationGender(occ: string): Gender | null {
  const first = norm(occ).split(/[\s-]/)[0];
  if (FEMALE_OCCUPATION_WORDS.has(first) || /(ora|eira|ada|aria|ica|loga)$/.test(first)) return 'f';
  if (MALE_OCCUPATION_WORDS.has(first)) return 'm';
  return null;
}

const INFLECTION_STOP = new Set(['de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'para', 'com', 'e', 'ou', '/', '-', '&']);
const INVARIANT_WORDS = new Set([
  'modelo', 'membro', 'piloto', 'soldado', 'cabo', 'sargento', 'bispo',
  'senior', 'junior', 'maior', 'menor', 'melhor', 'pior', 'interior', 'exterior', 'superior', 'anterior', 'posterior',
]);

function feminizeWord(w: string): string {
  if (!w || /[A-Z].*[A-Z]/.test(w)) return w;
  const lower = norm(w);
  if (INVARIANT_WORDS.has(lower)) return w;
  if (lower === 'garcom') return w[0] === 'G' ? 'Garçonete' : 'garçonete';
  if (lower.endsWith('or')) return `${w}a`;
  if (lower.endsWith('o')) return `${w.slice(0, -1)}a`;
  return w;
}

// "Dono de oficina" → "Dona de oficina"; "Analista financeiro" → "Analista financeira".
// Só flexiona o núcleo (antes da 1ª preposição): "Dona de pequeno negócio".
function feminize(occ: string): string {
  const words = occ.split(' ');
  for (let i = 0; i < words.length; i++) {
    if (INFLECTION_STOP.has(words[i].toLowerCase())) break;
    words[i] = words[i].split('-').map(feminizeWord).join('-');
  }
  return words.join(' ');
}

function matchHint(hints: [RegExp, number[]][], text: string): number[] | null {
  for (const [re, w] of hints) if (re.test(text)) return w;
  return null;
}

// Segmento × ocupação: "famílias classe C" + "diarista" fica entre C e D/E, nunca B.
function bandWeights(kind: PersonaKind, occ: string, segText: string): number[] {
  const b2b = kind === 'b2b';
  const seg = matchHint(b2b ? B2B_SEGMENT_HINTS : B2C_SEGMENT_HINTS, segText);
  const job = matchHint(b2b ? B2B_OCCUPATION_HINTS : B2C_OCCUPATION_HINTS, occ);
  if (seg && job) {
    const both = seg.map((w, i) => w * job[i]);
    if (both.some((w) => w > 0)) return both;
  }
  return seg ?? job ?? (b2b ? B2B_BASE : B2C_BASE);
}

function generationWeights(age: number): number[] {
  if (age <= 30) return [0.9, 0.1, 0];
  if (age <= 38) return [0.4, 0.6, 0];
  if (age <= 50) return [0, 0.9, 0.1];
  if (age <= 58) return [0, 0.45, 0.55];
  return [0, 0.03, 0.97];
}

function pickSurname(uf: string, rng: Rng): string {
  const region = UF_REGION[uf];
  if (region === 'S' && rng() < 0.3) return pick(SURNAMES_SOUTH, rng);
  if (region === 'NE' && rng() < 0.2) return pick(SURNAMES_NORTHEAST, rng);
  if ((uf === 'SP' || uf === 'PR') && rng() < 0.04) return pick(SURNAMES_NIKKEI, rng);
  return pickWeighted(SURNAMES, SURNAME_WEIGHTS, rng);
}

// ─── Config padrão ─────────────────────────────────────────────────────────

export function defaultPanelConfig(brief: IdeaBrief | null, segments: PanelSegment[], seed?: number): PanelConfig {
  const kinds = new Set(segments.map((s) => s.kind));
  const audience: PanelAudience = kinds.has('b2b') ? (kinds.has('b2c') ? 'misto' : 'b2b') : 'b2c';
  const place = inferPlace(brief?.region ?? '');
  return {
    persona_count: 200,
    audience,
    regions: place.regions,
    ufs: place.ufs,
    age_min: audience === 'b2b' ? 25 : 18,
    age_max: audience === 'b2b' ? 65 : 70,
    harshness: 'realista',
    segments: segments.map((s) => ({ ...s, occupations: [...s.occupations] })),
    seed: seed ?? newSeed(),
  };
}

// ─── Sorteio dos slots ─────────────────────────────────────────────────────

function ufPool(config: PanelConfig): string[] {
  const ufs = (config.ufs ?? []).map((u) => u.toUpperCase());
  const byUf = UFS.filter((uf) => ufs.includes(uf));
  if (byUf.length) return byUf;
  const regions = config.regions ?? [];
  const byRegion = UFS.filter((uf) => regions.includes(UF_REGION[uf]));
  return byRegion.length ? byRegion : UFS;
}

export function buildSlots(config: PanelConfig): PersonaSlot[] {
  const n = Math.max(0, Math.floor(config.persona_count));
  if (!n) return [];
  const { seed } = config;
  const segments: PanelSegment[] = config.segments.length
    ? config.segments
    : [{ key: 'geral', label: 'Público geral', kind: config.audience === 'b2b' ? 'b2b' : 'b2c', share: 1, description: '', occupations: [] }];

  // Intercalação estratificada: o j-ésimo item de um segmento com c vagas cai em
  // ((j + u) / c), então todo trecho de 10 slots (um lote) carrega o mix do painel.
  const orderRng = stream(seed, 1);
  const order: { seg: number; j: number; key: number }[] = [];
  allocateCounts(segments.map((s) => s.share), n).forEach((c, seg) => {
    for (let j = 0; j < c; j++) order.push({ seg, j, key: (j + orderRng()) / c });
  });
  order.sort((a, b) => a.key - b.key || a.seg - b.seg);

  const mix = PREDISPOSITION_MIX[config.harshness] ?? PREDISPOSITION_MIX.realista;
  const predispositions = shuffle(expand(PREDISPOSITIONS, allocateCounts(mix, n)), stream(seed, 2));

  const pool = ufPool(config);
  const ufs = shuffle(expand(pool, largestRemainder(pool.map((uf) => UF_DATA[uf].pop), n)), stream(seed, 3));

  const occRng = stream(seed, 4);
  const segInfo = segments.map((s) => {
    const kind: PersonaKind = s.kind === 'b2b' ? 'b2b' : 'b2c';
    const text = norm(`${s.label} ${s.description ?? ''}`);
    const cleaned = (s.occupations ?? []).map((o) => o.replace(/\s*\((?:a|o|as|os)\)/gi, '').trim()).filter(Boolean);
    const occupations = cleaned.length ? cleaned : GENERIC_OCCUPATIONS[kind];
    return {
      s, kind, text, occupations,
      offset: Math.floor(occRng() * occupations.length),
      ageHint: segmentAgeHint(text),
      gender: segmentGender(text),
    };
  });

  const baseLo = Math.min(config.age_min, config.age_max);
  const baseHi = Math.max(config.age_min, config.age_max);
  const rng = stream(seed, 5);
  const used = new Set<string>();
  const decks = new Map<string, { items: string[]; i: number }>();

  const drawFirstName = (g: Gender, age: number): string => {
    const gen = pickWeighted([0, 1, 2], generationWeights(age), rng);
    const key = `${g}${gen}`;
    let deck = decks.get(key);
    if (!deck || deck.i >= deck.items.length) {
      deck = { items: shuffle([...FIRST_NAMES[g][gen]], rng), i: 0 };
      decks.set(key, deck);
    }
    return deck.items[deck.i++];
  };

  const uniqueName = (g: Gender, age: number, uf: string, slotNo: number): string => {
    let first = drawFirstName(g, age);
    for (let attempt = 0; attempt < 200; attempt++) {
      if (attempt > 0 && attempt % 25 === 0) first = drawFirstName(g, age);
      let last = pickSurname(uf, rng);
      if (attempt >= 10 || rng() < 0.22) {
        const second = pickSurname(uf, rng);
        if (second !== last) last = `${last} ${second}`;
      }
      if (g === 'm' && rng() < 0.04) last = `${last} ${pick(['Filho', 'Júnior', 'Neto'], rng)}`;
      const full = `${first} ${last}`;
      if (!used.has(full)) {
        used.add(full);
        return full;
      }
    }
    const fallback = `${first} ${pickSurname(uf, rng)} ${slotNo}`;
    used.add(fallback);
    return fallback;
  };

  return order.map(({ seg, j }, idx): PersonaSlot => {
    const info = segInfo[seg];
    const baseOccupation = info.occupations[(info.offset + j) % info.occupations.length];
    const occNorm = norm(baseOccupation);

    const lo = info.kind === 'b2b' ? Math.max(baseLo, B2B_MIN_AGE) : baseLo;
    const hi = Math.max(baseHi, lo);
    const age = sampleAge(narrow(narrow([lo, hi], info.ageHint), occupationAgeHint(occNorm)), rng);

    const gender = occupationGender(baseOccupation) ?? info.gender ?? (rng() < 0.52 ? 'f' : 'm');
    const uf = ufs[idx];
    const cities = UF_DATA[uf].cities;
    const city = cities.length === 1 || rng() < 0.5 ? cities[0] : cities[1 + Math.floor(rng() * (cities.length - 1))];
    const name = uniqueName(gender, age, uf, idx + 1);
    const band = pickWeighted(
      info.kind === 'b2b' ? B2B_BANDS : B2C_BANDS,
      bandWeights(info.kind, occNorm, info.text),
      rng,
    );
    const predisposition = predispositions[idx];
    const styles = SPEECH.filter((st) => !st.not?.includes(predisposition) && (st.maxAge == null || age <= st.maxAge));

    return {
      slot_no: idx + 1,
      kind: info.kind,
      segment: info.s.key,
      segment_label: info.s.label,
      name,
      age,
      uf,
      city,
      band,
      occupation: gender === 'f' ? feminize(baseOccupation) : baseOccupation,
      predisposition,
      speech: pick(styles, rng).text,
    };
  });
}

// ─── Resumo e estimativa ───────────────────────────────────────────────────

function toDist(n: number, rows: { key: string; label: string; count: number }[]): Dist[] {
  return rows.map((r) => ({ ...r, pct: n ? Math.round((r.count / n) * 1000) / 10 : 0 }));
}

function countBy(slots: PersonaSlot[], keyOf: (s: PersonaSlot) => string): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of slots) {
    const k = keyOf(s);
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export function summarizeSlots(slots: PersonaSlot[]): {
  byRegion: Dist[];
  bySegment: Dist[];
  byAge: Dist[];
  byBand: Dist[];
  byPredisposition: Dist[];
  byKind: Dist[];
} {
  const n = slots.length;
  const nonEmpty = (rows: { key: string; label: string; count: number }[]) => toDist(n, rows.filter((r) => r.count > 0));

  const regions = countBy(slots, (s) => UF_REGION[s.uf] ?? '');
  const ages = countBy(slots, (s) => ageBandOf(s.age));
  const bands = countBy(slots, (s) => s.band);
  const preds = countBy(slots, (s) => s.predisposition);
  const kinds = countBy(slots, (s) => s.kind);

  const segLabels = new Map<string, string>();
  for (const s of slots) if (!segLabels.has(s.segment)) segLabels.set(s.segment, s.segment_label);
  const segments = countBy(slots, (s) => s.segment);

  const bandKeys = [...B2C_BANDS, ...B2B_BANDS, ...[...bands.keys()].filter((k) => !(k in BAND_LABEL))];

  return {
    byRegion: nonEmpty(REGIONS.map((r) => ({ key: r, label: REGION_LABEL[r], count: regions.get(r) ?? 0 }))),
    bySegment: toDist(
      n,
      [...segments.entries()]
        .map(([key, count]) => ({ key, label: segLabels.get(key) ?? key, count }))
        .sort((a, b) => b.count - a.count),
    ),
    byAge: nonEmpty(AGE_BANDS.map((b) => ({ key: b.label, label: b.label, count: ages.get(b.label) ?? 0 }))),
    byBand: nonEmpty(bandKeys.map((k) => ({ key: k, label: BAND_LABEL[k] ?? k, count: bands.get(k) ?? 0 }))),
    byPredisposition: toDist(n, PREDISPOSITIONS.map((p) => ({ key: p, label: PREDISPOSITION_LABEL[p], count: preds.get(p) ?? 0 }))),
    byKind: nonEmpty((['b2c', 'b2b'] as PersonaKind[]).map((k) => ({ key: k, label: KIND_LABEL[k], count: kinds.get(k) ?? 0 }))),
  };
}

export function estimateRun(count: number): { seconds: number; costUsd: number } {
  if (count <= 0) return { seconds: 0, costUsd: 0 };
  const waves = Math.ceil(Math.ceil(count / 10) / 8);
  return {
    seconds: waves * 25 + 20,
    costUsd: Math.round((count * 0.00022 + 0.004) * 10000) / 10000,
  };
}
