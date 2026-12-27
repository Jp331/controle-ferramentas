// Gera um PDF A4 a partir de um relatório (ver relatorios.js).

// Larguras da fonte Helvetica (caracteres 32 a 126), em milésimos do tamanho.
const LARGURAS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const limpar = (s) =>
  String(s)
    .normalize('NFC')
    .replace(/[\u2013\u2014]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\u2026/g, '...')
    .replace(/[\t\r]/g, ' ')
    .replace(/[^\n\x20-\x7e\xa0-\xff]/gu, '?');
const largura = (s, tam, negrito) => {
  let t = 0;
  for (const c of s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) t += LARGURAS[c.charCodeAt(0) - 32] ?? 600;
  return (t * tam * (negrito ? 1.08 : 1)) / 1000;
};

function quebrar(texto, max, tam) {
  const saida = [];
  for (const paragrafo of limpar(texto).split('\n')) {
    let linha = '';
    for (let palavra of paragrafo.split(/ +/)) {
      if (linha && largura(`${linha} ${palavra}`, tam) <= max) {
        linha += ' ' + palavra;
        continue;
      }
      if (linha) saida.push(linha);
      while (largura(palavra, tam) > max) {
        let n = palavra.length - 1;
        while (n > 1 && largura(palavra.slice(0, n), tam) > max) n--;
        saida.push(palavra.slice(0, n));
        palavra = palavra.slice(n);
      }
      linha = palavra;
    }
    saida.push(linha);
  }
  return saida;
}

const COR = {
  azul: '0.09 0.21 0.36', texto: '0.11 0.14 0.19', cinza: '0.36 0.40 0.46', linha: '0.84 0.86 0.89', branco: '1 1 1',
  completa: ['0.87 0.95 0.89', '0.09 0.40 0.23'], faltando: ['0.98 0.88 0.87', '0.65 0.11 0.11'], conferir: ['1 0.94 0.78', '0.48 0.32 0'],
};
const L = 595.28;
const A = 841.89;
const MARGEM = 36;
const RODAPE = 46;

// Largura e altura de um JPEG, lidas do próprio arquivo.
function medidasJpeg(b) {
  for (let i = 2; i + 8 < b.length && b[i] === 0xff; i += 2 + b[i + 2] * 256 + b[i + 3])
    if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2) return { h: b[i + 5] * 256 + b[i + 6], w: b[i + 7] * 256 + b[i + 8] };
  return null;
}
const LOGO_L = 160;

// logo: bytes de um JPEG colorido; sem ela, o PDF sai só com os textos.
export function gerarPdf(rel, logo) {
  const medidas = logo && medidasJpeg(logo);
  const paginas = [];
  let ops;
  let y;
  const texto = (s, x, py, tam, cor, negrito) =>
    ops.push(`BT /F${negrito ? 2 : 1} ${tam} Tf ${cor} rg ${x.toFixed(2)} ${py.toFixed(2)} Td (${limpar(s).replace(/[\\()]/g, '\\$&')}) Tj ET`);
  const ret = (x, py, w, h, cor) => ops.push(`${cor} rg ${x.toFixed(2)} ${py.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`);
  const novaPagina = () => {
    ops = [];
    paginas.push(ops);
    y = A - MARGEM;
  };

  for (const secao of rel.secoes) {
    const util = L - 2 * MARGEM;
    const soma = secao.colunas.reduce((s, c) => s + c.larguraPdf, 0);
    let x = MARGEM;
    const cols = secao.colunas.map((c) => {
      const col = { ...c, x, w: (c.larguraPdf / soma) * util };
      x += col.w;
      return col;
    });
    const cabecalho = () => {
      ret(MARGEM, y - 20, util, 20, COR.azul);
      for (const c of cols) {
        const w = largura(limpar(c.titulo), 8.5, true);
        texto(c.titulo, c.numero || c.campo === 'situacao' ? c.x + (c.w - w) / 2 : c.x + 5, y - 13.5, 8.5, COR.branco, true);
      }
      y -= 20;
    };
    novaPagina();
    if (medidas) {
      const h = (LOGO_L * medidas.h) / medidas.w;
      ops.push(`q ${LOGO_L} 0 0 ${h.toFixed(2)} ${(L - MARGEM - LOGO_L).toFixed(2)} ${(y - h + 4).toFixed(2)} cm /Logo Do Q`);
    }
    texto(rel.titulo, MARGEM, y - 14, 16, COR.azul, true);
    y -= 32;
    if (secao.nome) {
      texto(secao.nome, MARGEM, y - 2, 13, COR.texto, true);
      y -= 18;
    }
    for (const l of quebrar(secao.resumo, util, 9.5)) {
      texto(l, MARGEM, y, 9.5, COR.cinza);
      y -= 13;
    }
    y -= 5;
    cabecalho();
    if (!secao.linhas.length) texto(secao.vazio, MARGEM + 5, y - 18, 10, COR.cinza);
    for (const l of secao.linhas) {
      const partes = cols.map((c) => quebrar(l[c.campo] ?? '', c.w - 10, 9));
      const altura = Math.max(...partes.map((p) => p.length)) * 11 + 7;
      if (y - altura < RODAPE) {
        novaPagina();
        cabecalho();
      }
      cols.forEach((c, i) => {
        const situacao = c.campo === 'situacao';
        if (situacao) ret(c.x + 2, y - altura + 2, c.w - 4, altura - 4, COR[l.cor][0]);
        partes[i].forEach((t, k) => {
          const w = largura(t, 9, situacao);
          texto(t, c.numero || situacao ? c.x + (c.w - w) / 2 : c.x + 5, y - 12 - k * 11, 9, situacao ? COR[l.cor][1] : COR.texto, situacao);
        });
      });
      y -= altura;
      ret(MARGEM, y, util, 0.6, COR.linha);
    }
  }
  paginas.forEach((p, i) => {
    ops = p;
    texto(`Controle de Ferramentas - gerado em ${rel.data}`, MARGEM, 26, 8, COR.cinza);
    const n = `Página ${i + 1} de ${paginas.length}`;
    texto(n, L - MARGEM - largura(n, 8), 26, 8, COR.cinza);
  });

  // O arquivo é montado como texto em que cada caractere vale um byte.
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${paginas.length} /Kids [${paginas.map((_, i) => `${5 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  paginas.forEach((p, i) => {
    const conteudo = p.join('\n');
    objetos.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${L} ${A}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${medidas ? ` /XObject << /Logo ${5 + paginas.length * 2} 0 R >>` : ''} >> /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${conteudo.length} >>\nstream\n${conteudo}\nendstream`
    );
  });
  if (medidas) {
    let bytes = '';
    for (const b of logo) bytes += String.fromCharCode(b);
    objetos.push(`<< /Type /XObject /Subtype /Image /Width ${medidas.w} /Height ${medidas.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n${bytes}\nendstream`);
  }
  let pdf = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  let indices = '';
  objetos.forEach((o, i) => {
    indices += `${String(pdf.length).padStart(10, '0')} 00000 n \n`;
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n${indices}trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
  return Uint8Array.from(pdf, (c) => c.charCodeAt(0));
}
