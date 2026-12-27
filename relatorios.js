// Monta o conteúdo dos relatórios; gerar-pdf.js e gerar-excel.js cuidam do formato.

const SITUACAO = { completa: 'Completa', faltando: 'Faltando', conferir: 'A conferir' };
const COL = {
  reboque: { campo: 'reboque', titulo: 'Reboque', larguraPdf: 48, larguraExcel: 11, numero: true },
  nome: { campo: 'nome', titulo: 'Ferramenta', larguraPdf: 165, larguraExcel: 36 },
  necessaria: { campo: 'necessaria', titulo: 'Necessária', larguraPdf: 54, larguraExcel: 13, numero: true },
  disponivel: { campo: 'disponivel', titulo: 'Disponível', larguraPdf: 54, larguraExcel: 13, numero: true },
  falta: { campo: 'falta', titulo: 'Faltante', larguraPdf: 48, larguraExcel: 12, numero: true },
  comprar: { campo: 'falta', titulo: 'Comprar', larguraPdf: 48, larguraExcel: 12, numero: true },
  situacao: { campo: 'situacao', titulo: 'Situação', larguraPdf: 62, larguraExcel: 14 },
  observacao: { campo: 'observacao', titulo: 'Observação', larguraPdf: 130, larguraExcel: 42 },
};
const COMPLETO = [COL.nome, COL.necessaria, COL.disponivel, COL.falta, COL.situacao, COL.observacao];

function resumir(lista) {
  const soma = (c) => lista.reduce((s, f) => s + (f[c] ?? 0), 0);
  return {
    ferramentas: lista.length,
    necessarias: soma('necessaria'),
    disponiveis: soma('disponivel'),
    faltantes: soma('falta'),
    comprar: lista.filter((f) => f.situacao === 'faltando').length,
    conferir: lista.filter((f) => f.situacao === 'conferir').length,
  };
}

function frase(lista) {
  const r = resumir(lista);
  return (
    `Ferramentas: ${r.ferramentas}  |  Unidades necessárias: ${r.necessarias}  |  Disponíveis: ${r.disponiveis}  |  Faltantes: ${r.faltantes}` +
    (r.conferir ? `  |  Ainda não conferidas: ${r.conferir} (não entram na falta)` : '')
  );
}

const linha = (f) => ({ ...f, nome: f.nome.trim(), cor: f.situacao, situacao: SITUACAO[f.situacao] });

export function montarRelatorio(tipo, todas, reboques, reboque, fuso) {
  if (reboque && !reboques.some((r) => r.codigo === reboque)) throw new Error('Reboque não encontrado.');
  const lista = reboque ? todas.filter((f) => f.reboque === reboque) : todas;
  const faltando = lista.filter((f) => f.situacao === 'faltando');
  const onde = reboque ? `Reboque ${reboque}` : 'Todos os reboques';
  const data = new Date().toLocaleString('pt-BR', { timeZone: fuso, dateStyle: 'short', timeStyle: 'short' });
  const pendentes = resumir(lista).conferir;
  const aviso = pendentes ? `  |  Atenção: ${pendentes} ferramentas ainda não foram conferidas.` : '';
  const vazio = 'Nenhuma ferramenta faltando.';

  if (tipo === 'completo') {
    if (!reboque) throw new Error('Escolha o reboque.');
    return { titulo: 'Relatório completo', data, secoes: [{ aba: reboque, nome: onde, colunas: COMPLETO, linhas: lista.map(linha), resumo: frase(lista), vazio: 'Nenhuma ferramenta.' }] };
  }
  if (tipo === 'geral')
    return {
      titulo: 'Relatório geral',
      data,
      secoes: [
        {
          aba: 'Resumo', nome: 'Resumo de todos os reboques', resumo: frase(todas), vazio: '',
          colunas: [
            COL.reboque,
            { campo: 'ferramentas', titulo: 'Ferramentas', larguraPdf: 60, larguraExcel: 14, numero: true },
            { campo: 'necessarias', titulo: 'Necessárias', larguraPdf: 60, larguraExcel: 14, numero: true },
            { campo: 'disponiveis', titulo: 'Disponíveis', larguraPdf: 60, larguraExcel: 14, numero: true },
            { campo: 'faltantes', titulo: 'Faltantes', larguraPdf: 60, larguraExcel: 14, numero: true },
            { campo: 'comprar', titulo: 'Itens a comprar', larguraPdf: 70, larguraExcel: 17, numero: true },
            { campo: 'conferir', titulo: 'A conferir', larguraPdf: 60, larguraExcel: 14, numero: true },
          ],
          linhas: reboques.map((r) => ({ reboque: r.codigo, ...resumir(todas.filter((f) => f.reboque === r.codigo)) })),
        },
        ...reboques.map((r) => {
          const l = todas.filter((f) => f.reboque === r.codigo);
          return { aba: r.codigo, nome: `Reboque ${r.codigo}`, colunas: COMPLETO, linhas: l.map(linha), resumo: frase(l), vazio: 'Nenhuma ferramenta.' };
        }),
      ],
    };
  if (tipo === 'faltantes')
    return {
      titulo: 'Ferramentas faltantes',
      data,
      secoes: [{ aba: 'Faltantes', nome: onde, colunas: [COL.reboque, COL.nome, COL.necessaria, COL.disponivel, COL.falta, COL.observacao], linhas: faltando.map(linha), resumo: `Ferramentas com falta: ${faltando.length}  |  Unidades faltantes: ${resumir(faltando).faltantes}${aviso}`, vazio }],
    };
  if (tipo === 'compras')
    return {
      titulo: 'Lista de Ferramentas para Comprar',
      data,
      secoes: [{ aba: 'Comprar', nome: onde, colunas: [COL.reboque, COL.nome, COL.comprar, COL.necessaria, COL.disponivel, COL.observacao], linhas: faltando.map(linha), resumo: `Itens a comprar: ${faltando.length}  |  Unidades a comprar: ${resumir(faltando).faltantes}${aviso}`, vazio }],
    };
  throw new Error('Relatório não encontrado.');
}
