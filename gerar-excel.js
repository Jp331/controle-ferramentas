// Gera um arquivo .xlsx a partir de um relatório (ver relatorios.js).

const esc = (s) =>
  String(s)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function crc32(dados) {
  let c = -1;
  for (const b of dados) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

// Pacote zip sem compressão (os relatórios são pequenos).
function zipar(arquivos) {
  const utf8 = new TextEncoder();
  const partes = [];
  const central = [];
  let pos = 0;
  let tamanhoCentral = 0;
  const bloco = (n, campos) => {
    const v = new DataView(new ArrayBuffer(n));
    for (const [p, bytes, valor] of campos) bytes === 4 ? v.setUint32(p, valor, true) : v.setUint16(p, valor, true);
    return new Uint8Array(v.buffer);
  };
  for (const [nome, texto] of arquivos) {
    const dados = utf8.encode(texto);
    const n = utf8.encode(nome);
    // versão, data fixa (01/01/1980), CRC, tamanhos e tamanho do nome
    const comuns = (p) => [[p, 2, 20], [p + 8, 2, 0x21], [p + 10, 4, crc32(dados)], [p + 14, 4, dados.length], [p + 18, 4, dados.length], [p + 22, 2, n.length]];
    partes.push(bloco(30, [[0, 4, 0x04034b50], ...comuns(4)]), n, dados);
    central.push(bloco(46, [[0, 4, 0x02014b50], [4, 2, 20], ...comuns(6), [42, 4, pos]]), n);
    pos += 30 + n.length + dados.length;
    tamanhoCentral += 46 + n.length;
  }
  const fim = bloco(22, [[0, 4, 0x06054b50], [8, 2, arquivos.length], [10, 2, arquivos.length], [12, 4, tamanhoCentral], [16, 4, pos]]);
  return new Blob([...partes, ...central, fim]);
}

const borda = '<border><left style="thin"><color rgb="FFD5DAE1"/></left><right style="thin"><color rgb="FFD5DAE1"/></right><top style="thin"><color rgb="FFD5DAE1"/></top><bottom style="thin"><color rgb="FFD5DAE1"/></bottom><diagonal/></border>';
const fundo = (c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
const fonte = (cor, tam = 11, b = '') => `<font>${b && '<b/>'}<sz val="${tam}"/><color rgb="FF${cor}"/><name val="Calibri"/><family val="2"/></font>`;
const xf = (f, p, b, al) => `<xf numFmtId="0" fontId="${f}" fillId="${p}" borderId="${b}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment ${al}/></xf>`;
const meio = 'horizontal="center" vertical="center"';
const ESTILO = { normal: 0, titulo: 1, subtitulo: 2, cabecalho: 3, texto: 4, numero: 5, completa: 6, faltando: 7, conferir: 8 };
const estilos = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="7">${fonte('1B2430')}${fonte('17365D', 16, 'b')}${fonte('5B6675')}${fonte('FFFFFF', 11, 'b')}${fonte('17663A', 11, 'b')}${fonte('A61B1B', 11, 'b')}${fonte('7A5200', 11, 'b')}</fonts><fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fundo('17365D')}${fundo('DDF3E4')}${fundo('FBE0DF')}${fundo('FFF0C7')}</fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>${borda}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="9">${xf(0, 0, 0, 'vertical="center"')}${xf(1, 0, 0, 'vertical="center"')}${xf(2, 0, 0, 'vertical="center"')}${xf(3, 2, 1, meio + ' wrapText="1"')}${xf(0, 0, 1, 'vertical="center" wrapText="1"')}${xf(0, 0, 1, meio)}${xf(4, 3, 1, meio)}${xf(5, 4, 1, meio)}${xf(6, 5, 1, meio)}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const letra = (i) => String.fromCharCode(65 + i);
function celula(col, linha, valor, estilo) {
  const r = `${letra(col)}${linha}`;
  if (typeof valor === 'number') return `<c r="${r}" s="${estilo}"><v>${valor}</v></c>`;
  if (valor === '' || valor === null) return `<c r="${r}" s="${estilo}"/>`;
  return `<c r="${r}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${esc(valor)}</t></is></c>`;
}

function aba(rel, secao) {
  const linhas = [
    [celula(0, 1, `${rel.titulo}${secao.nome ? ' - ' + secao.nome : ''}`, ESTILO.titulo), 24],
    [celula(0, 2, `Gerado em ${rel.data}`, ESTILO.subtitulo)],
    [celula(0, 3, secao.resumo, ESTILO.subtitulo)],
    [secao.colunas.map((c, i) => celula(i, 5, c.titulo, ESTILO.cabecalho)).join(''), 22],
  ];
  const xml = linhas.map(([c, h], i) => `<row r="${i < 3 ? i + 1 : 5}"${h ? ` ht="${h}" customHeight="1"` : ''}>${c}</row>`);
  secao.linhas.forEach((l, i) => {
    const n = 6 + i;
    // Altura calculada para que observações longas apareçam inteiras.
    const linhasTexto = Math.max(...secao.colunas.map((c) => String(l[c.campo] ?? '').split('\n').reduce((s, t) => s + Math.max(1, Math.ceil(t.length / (c.larguraExcel * 0.9))), 0)));
    xml.push(`<row r="${n}" ht="${Math.min(400, linhasTexto * 15 + 4)}" customHeight="1">${secao.colunas.map((c, j) => celula(j, n, l[c.campo], c.campo === 'situacao' ? ESTILO[l.cor] : c.numero ? ESTILO.numero : ESTILO.texto)).join('')}</row>`);
  });
  const ultima = 5 + Math.max(secao.linhas.length, 1);
  const cols = secao.colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.larguraExcel}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${xml.join('')}</sheetData><autoFilter ref="A5:${letra(secao.colunas.length - 1)}${ultima}"/><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/></worksheet>`;
}

export function gerarExcel(rel) {
  const NS = 'http://schemas.openxmlformats.org';
  const n = rel.secoes.length;
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const lista = [...Array(n).keys()].map((i) => i + 1);
  return zipar([
    ['[Content_Types].xml', `${cab}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${lista.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${cab}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${NS}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${cab}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${NS}/officeDocument/2006/relationships"><sheets>${rel.secoes.map((s, i) => `<sheet name="${esc(s.aba)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${cab}<Relationships xmlns="${NS}/package/2006/relationships">${lista.map((i) => `<Relationship Id="rId${i}" Type="${NS}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${NS}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', estilos],
    ...rel.secoes.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, aba(rel, s)]),
  ]);
}
