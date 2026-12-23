import { describe, expect, it } from 'vitest';
import { parseCsv, readSheets, toTable } from '@/lib/sheetReader';

describe('CSV', () => {
  it('detecta o separador e respeita aspas, quebra de linha e BOM', () => {
    expect(parseCsv('\ufeffnome;obs\r\n"A ""B""";"x;y\nz"\r\n;\r\nC;')).toEqual([['nome', 'obs'], ['A "B"', 'x;y\nz'], ['C', '']]);
    expect(parseCsv('nome,tel\nA,1')).toEqual([['nome', 'tel'], ['A', '1']]);
  });
  it('lê arquivo salvo pelo Excel no Windows', async () => {
    const latin = Uint8Array.from([...'nome;cidade\nPadaria São João;Maracanaú'].map((c) => c.charCodeAt(0)));
    const [s] = await readSheets(new File([latin], 'a.csv'));
    expect(s.rows[1]).toEqual(['Padaria São João', 'Maracanaú']);
  });
});

/** Zip sem compressão: o mínimo para montar um .xlsx no teste. */
function zip(files: Record<string, string>) {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const [path, body] of Object.entries(files)) {
    const name = enc.encode(path);
    const data = enc.encode(body);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(26, name.length, true);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint32(20, data.length, true);
    dir.setUint32(24, data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, at, true);
    parts.push(new Uint8Array(local.buffer), name, data);
    central.push(new Uint8Array(dir.buffer), name);
    at += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(16, at, true);
  return Uint8Array.from([...parts, ...central, new Uint8Array(end.buffer)].flatMap((p) => [...p]));
}

describe('XLSX', () => {
  it('lê texto, número, data, célula pulada e o link escondido', async () => {
    const bytes = zip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Lista" sheetId="1" r:id="rId1"/><sheet name="Oculta" state="hidden" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Empresa</t></si><si><r><t>Sol &amp; </t></r><r><t xml:space="preserve">Mar</t></r></si><si><t>Abrir</t></si></sst>',
      'xl/styles.xml': '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Telefone</t></is></c><c r="C1" t="inlineStr"><is><t>Site</t></is></c><c r="E1" t="inlineStr"><is><t>Aberta em</t></is></c></row>
        <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>8.5999990000E10</v></c><c r="C3" t="s"><v>2</v></c><c r="D3" s="1"/><c r="E3" s="1"><v>45292</v></c></row>
      </sheetData><hyperlinks><hyperlink ref="C3" r:id="rId9"/></hyperlinks></worksheet>`,
      'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="rId9" Target="https://sol.com.br/?a=1&amp;b=2" TargetMode="External"/></Relationships>',
    });
    const sheets = await readSheets(new File([bytes], 'a.xlsx'));
    expect(sheets.map((s) => s.name)).toEqual(['Lista']);
    const t = toTable(sheets[0]);
    expect(t.rows).toEqual([['Sol & Mar', '85999990000', 'Abrir', '', '01/01/2024']]);
    expect(t.link(0, 2)).toBe('https://sol.com.br/?a=1&b=2');
  });
  it('explica quando o arquivo não tem linhas', async () => {
    await expect(readSheets(new File(['só um título'], 'a.csv'))).rejects.toThrow('Não encontrei linhas');
  });
});
