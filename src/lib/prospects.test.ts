import { describe, expect, it } from 'vitest';
import {
  classify, cleanEmail, dedupe, emptyProspect, findHeaderRow, formatPhone, guessColumns, instagramHandle, mergeProspect, parseAddress,
  parseStatus, prospectKey, readProspects, toCsv, whatsappLink, type Prospect, type SheetTable,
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
