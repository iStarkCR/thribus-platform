import { describe, expect, it } from 'vitest';
import {
  classify, cleanEmail, countFacets, dedupe, emptyProspect, findHeaderRow, formatPhone, guessColumns, instagramHandle, mergeProspect, parseAddress,
  matches, parseCompanySize, parseOffers, parseStatus, prospectKey, readProspects, statusPatch, toCsv, whatsappLink, type Prospect, type SheetTable,
} from '@/lib/prospects';

const make = (p: Partial<Prospect>): Prospect => ({ ...emptyProspect(), id: '1', baseId: 'b', createdAt: '', ...p });
const table = (header: string[], rows: string[][], links: Record<string, string> = {}): SheetTable =>
  ({ header, rows, link: (r, c) => links[`${r}:${c}`] ?? '' });

describe('identidade da empresa', () => {
  it('reconhece a mesma empresa com acento, caixa e telefone escritos diferente', () => {
    const a = make({ name: 'Padaria São João', phone: '(85) 3222-1111' });
    expect(prospectKey(a)).toBe('padaria sao joao|32221111'); // igual ao prospect_key da migration
    expect(prospectKey(make({ name: 'PADARIA SAO JOAO', phone: '+55 85 32221111' }))).toBe(prospectKey(a));
  });
  it('sem telefone, separa filiais pelo endereço', () => {
    const at = (address: string) => prospectKey(make({ name: 'Farmácia Sol', city: 'Fortaleza', address }));
    expect(at('Rua A, 1')).not.toBe(at('Rua B, 2'));
  });
  it('repetida só completa o que faltava', () => {
    const old = make({ name: 'X', email: 'a@x.com', status: 'contatado', notes: 'ligar', rating: 4, segment: 'Sem classe' });
    const got = mergeProspect(old, make({ name: 'X', email: 'b@x.com', instagram: '@x', rating: 4.5, segment: 'Saúde' }));
    expect(got).toMatchObject({ email: 'a@x.com', instagram: '@x', status: 'contatado', notes: 'ligar', rating: 4.5, segment: 'Saúde' });
    expect(dedupe([old, make({ name: 'x' })])).toHaveLength(1);
  });
});

describe('contatos', () => {
  it('formata telefone e só gera WhatsApp para celular', () => {
    expect(formatPhone('5585999990000')).toBe('(85) 99999-0000');
    expect(formatPhone('8532221111')).toBe('(85) 3222-1111');
    expect(formatPhone('08000001234')).toBe('0800 000 1234');
    expect(whatsappLink({ phone: '(85) 99999-0000', whatsapp: '' })).toBe('https://wa.me/5585999990000');
    expect(whatsappLink({ phone: '(85) 3222-1111', whatsapp: '' })).toBeNull();
    expect(whatsappLink({ phone: '', whatsapp: '(85) 3222-1111' })).toBe('https://wa.me/558532221111');
  });
  it('descarta e-mail de enfeite sem perder o real', () => {
    expect(['nome@gmail.com', 'exemplo@mail.com', 'seu@melhoremail.com', 'a@example.com'].map(cleanEmail)).toEqual(['', '', '', '']);
    expect(cleanEmail('Contato: Email@ClinicaSol.com.br')).toBe('email@clinicasol.com.br');
    expect(cleanEmail('seunutri@gmail.com')).toBe('seunutri@gmail.com');
  });
  it('tira o perfil do Instagram de link ou @ e ignora o que não é perfil', () => {
    expect(instagramHandle('https://www.instagram.com/Clinica.Sol/?hl=pt')).toBe('@clinica.sol');
    expect(instagramHandle('@clinicasol')).toBe('@clinicasol');
    expect(instagramHandle('https://instagram.com/p/abc')).toBe('');
    expect(instagramHandle('https://facebook.com/clinica')).toBe('');
  });
  it('lê bairro, cidade e UF do endereço do Google', () => {
    expect(parseAddress('Rua A, 10 - Aldeota, Fortaleza - CE, 60000-000')).toEqual({ district: 'Aldeota', city: 'Fortaleza', state: 'CE' });
  });
});

describe('planilha', () => {
  it('acha o cabeçalho depois do título', () => {
    expect(findHeaderRow([['Relatório'], [''], ['Empresa', 'Telefone', 'Cidade'], ['A', '1', 'B']])).toBe(2);
  });
  it('mapeia colunas, usa o link da célula e guarda o que não conhece', () => {
    const t = table(
      ['Empresa', 'Telefone', 'Site', 'Rede social', 'Como abordar', 'Observações', 'Status do contato'],
      [['Clínica Sol', '85999990000', 'Abrir', 'Abrir', 'Falar do BI', '', 'Já contatado'], ['', '', '', '', '', '', '']],
      { '0:2': 'https://sol.com.br', '0:3': 'https://instagram.com/clinicasol' },
    );
    const cols = guessColumns(t);
    expect(cols).toEqual(['name', 'phone', 'website', 'instagram', 'extra', 'skip', 'status']);
    const rows = readProspects(t, cols);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Clínica Sol', phone: '(85) 99999-0000', website: 'https://sol.com.br', instagram: '@clinicasol',
      segment: 'Saúde', status: 'contatado', extra: { 'Como abordar': 'Falar do BI' },
    });
  });
  it('entende status escrito de vários jeitos', () => {
    expect(['Não contatado', 'A contatar', 'Contatado', 'Sem interesse', 'Reunião marcada', ''].map(parseStatus))
      .toEqual(['novo', 'novo', 'contatado', 'descartado', 'reuniao', 'novo']);
  });
  it('classifica pela categoria do Google', () => {
    expect(classify('Clínica odontológica')).toBe('Saúde');
    expect(classify('Restaurante')).toBe('Alimentação');
    expect(classify('Cartório')).toBe('Sem classe');
  });
  it('exporta sem deixar célula virar fórmula', () => {
    const csv = toCsv([make({ name: '=HYPERLINK("x")', phone: '+55 85 3222-1111', rating: 4.5, instagram: '@sol' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain(';+55 85 3222-1111;');
    expect(csv).toContain('https://instagram.com/sol');
    expect(csv).toContain(';4,5;');
  });
});

describe('já trabalhado e porte', () => {
  it('lê o porte como a Receita escreve e não inventa quando não sabe', () => {
    expect(['MEI', 'Microempresa', 'ME', 'Pequeno porte (EPP)', 'Demais (médio/grande)', 'Não localizado', ''].map(parseCompanySize))
      .toEqual(['MEI', 'ME', 'ME', 'EPP', 'DEMAIS', '', '']);
  });
  it('importa as colunas; porte desconhecido fica guardado como veio', () => {
    const t = table(['Empresa', 'Já trabalhado', 'Porte na Receita', 'Status do contato'], [
      ['A', 'Sim', 'MEI', 'Novo'], ['B', 'Não', 'Não localizado', 'Novo'], ['C', '', '', 'Contatado'],
    ]);
    const rows = readProspects(t, guessColumns(t));
    expect(rows.map((p) => [p.worked, p.companySize])).toEqual([[true, 'MEI'], [false, ''], [true, '']]);
    expect(rows[1].extra).toEqual({ 'Porte na Receita': 'Não localizado' });
  });
  it('sair de Novo marca como trabalhado; voltar não desmarca', () => {
    expect(statusPatch('contatado')).toEqual({ status: 'contatado', worked: true });
    expect(statusPatch('novo')).toEqual({ status: 'novo' });
  });
  it('subir de novo não apaga a marca', () => {
    expect(mergeProspect(make({ name: 'X', worked: true }), make({ name: 'X', companySize: 'ME' }))).toMatchObject({ worked: true, companySize: 'ME' });
  });
  it('filtra e conta', () => {
    const rows = [make({ name: 'A', worked: true, companySize: 'MEI' }), make({ name: 'B' })];
    const f = { baseId: null, text: '', segment: null, status: null, worked: null, companySize: null, offer: null, city: null, has: [] };
    expect(rows.filter((p) => matches(p, { ...f, worked: false })).map((p) => p.name)).toEqual(['B']);
    expect(rows.filter((p) => matches(p, { ...f, companySize: 'MEI' })).map((p) => p.name)).toEqual(['A']);
    expect(countFacets(rows)).toMatchObject({ worked: 1, sizes: { MEI: 1 } });
  });
});

describe('serviço a ofertar', () => {
  it('lê os nomes que as listas usam, inclusive mais de um', () => {
    expect(['Thribus BI', 'Colaborador Digital', 'Thribus Platform', 'Crédito', 'BI, Colaboradores e Platform', 'Avaliar caso a caso'].map(parseOffers))
      .toEqual([['bi'], ['colaboradores'], ['platform'], ['credito'], ['colaboradores', 'platform', 'bi'], []]);
    expect(parseOffers('Mobília')).toEqual([]);
  });
  it('importa a coluna, exporta com nome e não troca o que já foi definido', () => {
    const t = table(['Empresa', 'Produto de entrada'], [['A', 'Thribus BI']]);
    const [p] = readProspects(t, guessColumns(t));
    expect(p.offers).toEqual(['bi']);
    expect(toCsv([make(p)])).toContain('BI');
    expect(mergeProspect(make({ name: 'A', offers: ['credito'] }), p).offers).toEqual(['credito']);
    expect(mergeProspect(make({ name: 'A' }), p).offers).toEqual(['bi']);
  });
  it('filtra por serviço e por quem está a definir', () => {
    const rows = [make({ name: 'A', offers: ['bi', 'platform'] }), make({ name: 'B' })];
    const f = { baseId: null, text: '', segment: null, status: null, worked: null, companySize: null, offer: null, city: null, has: [] };
    const names = (offer: 'bi' | 'credito' | 'none') => rows.filter((p) => matches(p, { ...f, offer })).map((p) => p.name);
    expect([names('bi'), names('credito'), names('none')]).toEqual([['A'], [], ['B']]);
    expect(countFacets(rows)).toMatchObject({ offered: 1, offers: { bi: 1, platform: 1 } });
  });
});
