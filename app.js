// Telas do Controle de Ferramentas. Os dados ficam no Supabase; aqui só são exibidos.
import { banco, configurado, entrar, sair, temSessao } from './nuvem.js';
import { montarRelatorio } from './relatorios.js';
import { gerarPdf } from './gerar-pdf.js';
import { gerarExcel } from './gerar-excel.js';

const $ = (s, onde = document) => onde.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const simples = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

const SITUACAO = { completa: 'Completa', faltando: 'Faltando', conferir: 'A conferir' };
const FILTROS = {
  todas: ['Todas', () => true],
  conferir: ['A conferir', (f) => f.situacao === 'conferir'],
  completa: ['Completas', (f) => f.situacao === 'completa'],
  faltando: ['Faltando', (f) => f.situacao === 'faltando'],
  comprar: ['A comprar', (f) => f.falta > 0],
  observacao: ['Com observações', (f) => f.observacao !== ''],
};
const icone = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MENU = [
  ['painel', 'Painel', '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-3H4zM14 7h6V4h-6z"/>'],
  ['reboque', 'Reboques', '<path d="M2 6h12v10H2zM14 9h4l4 4v3h-8z"/><circle cx="7" cy="18" r="2"/><circle cx="17" cy="18" r="2"/>'],
  ['compras', 'Comprar', '<path d="M3 4h2l2.500 11h10l2-8H6"/><circle cx="9" cy="19" r="1.500"/><circle cx="16" cy="19" r="1.500"/>'],
  ['historico', 'Histórico', '<circle cx="12" cy="12" r="8.500"/><path d="M12 7v5l3 2"/>'],
  ['relatorios', 'Relatórios', '<path d="M6 3h8l4 4v14H6zM9 12h6M9 16h6"/>'],
  ['ajustes', 'Ajustes', '<circle cx="12" cy="8" r="3.500"/><path d="M5 20c.8-4 3.500-6 7-6s6.200 2 7 6"/>'],
];

const estado = { usuario: null, reboques: [], ferramentas: [], filtro: 'todas', busca: '', ultimoReboque: null, conectado: true, marca: null };

// ---------- Comunicação ----------
// Se a entrada venceu, volta para a tela de e-mail e senha.
async function pedir(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.status === 401 && estado.usuario) {
      estado.usuario = null;
      telaEntrar(e.message);
    }
    throw e;
  }
}

let relogio;
function avisar(texto, erro) {
  $('#aviso').innerHTML = `<div class="${erro ? 'erro' : ''}">${esc(texto)}</div>`;
  clearTimeout(relogio);
  relogio = setTimeout(() => ($('#aviso').innerHTML = ''), erro ? 7000 : 3500);
}

async function carregar() {
  let dados;
  let antes;
  do {
    antes = salvos;
    dados = await pedir(banco.dados);
  } while (antes !== salvos); // algo foi salvo durante a leitura: lê de novo
  Object.assign(estado, dados);
  for (const [id, p] of pendentes) {
    const f = estado.ferramentas.find((x) => x.id === id);
    if (f) mudarDisponivel(f, p.valor);
  }
}

// ---------- Conferência pelos botões − e + da lista ----------
// O número muda na hora; o banco recebe só o valor final, pouco depois do último toque.
const pendentes = new Map();
const mexidas = new Set(); // continuam na tela mesmo que saiam do filtro escolhido
let salvos = 0;

function mudarDisponivel(f, valor) {
  f.disponivel = valor;
  f.falta = valor === null ? null : Math.max(0, f.necessaria - valor);
  f.situacao = valor === null ? 'conferir' : f.falta ? 'faltando' : 'completa';
}

function tocar(id, passo) {
  const f = estado.ferramentas.find((x) => x.id === id);
  if (!f) return;
  let p = pendentes.get(id);
  if (!p) pendentes.set(id, (p = { salva: { ...f }, valor: f.disponivel }));
  p.valor = Math.min(9999, Math.max(0, (p.valor ?? 0) + passo));
  mexidas.add(id);
  mudarDisponivel(f, p.valor);
  atualizarLinha(id);
  clearTimeout(p.relogio);
  p.relogio = setTimeout(() => salvarToques(id), 700);
}

function salvarToques(id) {
  const p = pendentes.get(id);
  clearTimeout(p.relogio);
  return (p.salvando ??= (async () => {
    let erro;
    try {
      while (p.valor !== p.salva.disponivel) {
        p.salva = await pedir(() => banco.alterar(id, { versao: p.salva.versao, disponivel: p.valor }));
        salvos++;
      }
    } catch (e) {
      erro = e;
      if (e.dados?.ferramenta) p.salva = e.dados.ferramenta;
    }
    clearTimeout(p.relogio);
    pendentes.delete(id);
    const i = estado.ferramentas.findIndex((x) => x.id === id);
    if (i >= 0) estado.ferramentas[i] = p.salva;
    atualizarLinha(id);
    if (erro) avisar(`${p.salva.nome.trim()}: ${erro.message}`, true);
  })());
}
const salvarTudo = () => Promise.all([...pendentes.keys()].map(salvarToques));

// Troca só os números, sem refazer os botões, para não perder toques rápidos.
function atualizarLinha(id) {
  const linha = $(`[data-linha="${id}"]`);
  if (!estado.usuario || !linha) return;
  const novo = document.createElement('template');
  novo.innerHTML = montarTela();
  const nova = $(`[data-linha="${id}"]`, novo.content);
  if (nova) {
    linha.className = nova.className;
    $('.disp b', linha).textContent = $('.disp b', nova).textContent;
    for (const s of ['.falta', '.sit', '.obs']) $(s, linha).replaceWith($(s, nova));
  }
  for (const s of ['.menu', '.cab p', '.filtros', '#completar']) $(s).replaceWith($(s, novo.content));
}

// Procura mudanças feitas em outro aparelho: a cada 30 segundos e ao voltar para a tela.
let conferindo = false;
async function procurarMudancas() {
  if (!estado.usuario || conferindo || document.hidden || pendentes.size) return;
  conferindo = true;
  try {
    const marca = await pedir(banco.marca);
    const voltou = !estado.conectado;
    estado.conectado = true;
    if (marca !== estado.marca) await carregar();
    else if (!voltou) return;
    desenhar();
  } catch (e) {
    if (e.status === 0 && estado.conectado) {
      estado.conectado = false;
      desenhar();
    }
  } finally {
    conferindo = false;
  }
}
setInterval(procurarMudancas, 30_000);
document.addEventListener('visibilitychange', () => (document.hidden ? salvarTudo() : procurarMudancas()));
addEventListener('online', procurarMudancas);

// ---------- Entrada ----------
function telaEntrada(html, enviar) {
  $('#ficha').close();
  $('#app').innerHTML = `<div class="entrada"><form class="form"><img src="logo.jpg" alt="Zé de Hercílio Auto Reboque" width="1155" height="262"><h1>Controle de Ferramentas</h1>${html}<p class="erro-form" role="alert"></p></form></div>`;
  const form = $('.entrada form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('button[type=submit]', form);
    b.disabled = true;
    try {
      await enviar(Object.fromEntries(new FormData(form)));
      await iniciar();
    } catch (erro) {
      $('.erro-form', form).textContent = erro.message;
      b.disabled = false;
    }
  };
  $('input', form)?.focus();
}

const telaEntrar = (mensagem = '') => {
  telaEntrada(
    `<label>E-mail<input name="email" type="email" autocomplete="username" required></label>
     <label>Senha<input name="senha" type="password" autocomplete="current-password" required></label>
     <button class="botao forte" type="submit">Entrar</button>`,
    (d) => entrar(d.email, d.senha)
  );
  $('.erro-form').textContent = mensagem;
};

function telaMensagem(titulo, texto) {
  $('#app').innerHTML = `<div class="entrada"><div class="form"><h1>${esc(titulo)}</h1><p>${esc(texto)}</p><button class="botao forte">Tentar de novo</button><button class="botao" data-sair>Entrar com outra conta</button></div></div>`;
  $('.entrada button').onclick = iniciar;
  $('[data-sair]').onclick = () => sair().then(iniciar);
}

async function iniciar() {
  estado.usuario = null;
  if (!configurado) {
    $('#app').innerHTML = '<div class="entrada"><div class="form"><h1>Falta configurar</h1><p>Preencha o arquivo config.js com o endereço e a chave pública do Supabase.</p></div></div>';
    return;
  }
  if (!temSessao()) return telaEntrar();
  try {
    await carregar();
  } catch (e) {
    if (e.status === 401) telaEntrar(e.message);
    else telaMensagem('Não foi possível abrir', e.message);
    return;
  }
  estado.conectado = true;
  mudarTela();
}

// ---------- Telas ----------
const resumir = (l) => ({
  itens: l.length,
  necessarias: l.reduce((s, f) => s + f.necessaria, 0),
  disponiveis: l.reduce((s, f) => s + (f.disponivel ?? 0), 0),
  faltantes: l.reduce((s, f) => s + (f.falta ?? 0), 0),
  completa: l.filter((f) => f.situacao === 'completa').length,
  faltando: l.filter((f) => f.situacao === 'faltando').length,
  conferir: l.filter((f) => f.situacao === 'conferir').length,
});
const doReboque = (id) => estado.ferramentas.filter((f) => f.reboque_id === id);
const selo = (f) => `<span class="selo ${f.situacao}">${SITUACAO[f.situacao]}</span>`;

function telaPainel() {
  const t = resumir(estado.ferramentas);
  return `
  <div class="cab"><h1>Controle de Ferramentas</h1></div>
  ${t.conferir ? `<p class="faixa">${plural(t.conferir, 'ferramenta ainda não foi conferida', 'ferramentas ainda não foram conferidas')}. Elas só entram na conta de falta depois que alguém informar a quantidade disponível.</p>` : ''}
  <section class="numeros" aria-label="Totais de todos os reboques">
    <div><b>${t.itens}</b><span>Ferramentas cadastradas</span></div>
    <div><b>${t.necessarias}</b><span>Unidades necessárias</span></div>
    <div><b>${t.disponiveis}</b><span>Unidades disponíveis</span></div>
    <div class="${t.faltantes ? 'verm' : t.conferir ? '' : 'verd'}"><b>${t.faltantes}</b><span>Unidades faltando</span></div>
    <div class="${t.faltando ? 'amar' : t.conferir ? '' : 'verd'}"><b>${t.faltando}</b><span>Ferramentas a comprar</span></div>
  </section>
  <h2>Escolha o reboque</h2>
  <section class="cartoes">${estado.reboques
    .map((r) => {
      const l = resumir(doReboque(r.id));
      const parte = (c) => `<i class="${c}" style="width:${(l[c] / (l.itens || 1)) * 100}%"></i>`;
      return `<a class="cartao" href="#/reboque/${r.id}">
        <span class="placa"><small>Reboque</small><b>${esc(r.codigo)}</b></span>
        <span class="barra" aria-hidden="true">${parte('completa')}${parte('faltando')}${parte('conferir')}</span>
        <span class="legenda num">
          <div><span style="--c:#2c9a5b">Completas</span><b>${l.completa}</b></div>
          <div><span style="--c:#d13c3c">Faltando</span><b>${l.faltando}</b></div>
          <div><span style="--c:#f0bf3c">A conferir</span><b>${l.conferir}</b></div>
          <div class="suave">Total de ferramentas<b>${l.itens}</b></div>
        </span></a>`;
    })
    .join('')}</section>`;
}

const passoLista = (f) => `<div class="q disp"><small>Disponível</small><div class="mm"><button data-tocar="${f.id}" data-passo="-1" aria-label="Diminuir ${esc(f.nome)}">−</button><b aria-live="polite">${f.disponivel ?? '?'}</b><button data-tocar="${f.id}" data-passo="1" aria-label="Aumentar ${esc(f.nome)}">+</button></div></div>`;
const qtd = (rotulo, v, classe = '') => `<div class="q ${classe}"><small>${rotulo}</small><b>${v ?? '–'}</b></div>`;

function telaReboque(id) {
  const r = estado.reboques.find((x) => x.id === id) || estado.reboques[0];
  estado.ultimoReboque = r.id;
  const todas = doReboque(r.id);
  const t = resumir(todas);
  const alvo = simples(estado.busca);
  const achadas = todas.filter((f) => simples(f.nome).includes(alvo));
  const lista = achadas.filter((f) => FILTROS[estado.filtro][1](f) || mexidas.has(f.id));
  return `
  <nav class="abas" aria-label="Reboques">${estado.reboques.map((x) => `<a href="#/reboque/${x.id}" class="${x.id === r.id ? 'ativo' : ''}" ${x.id === r.id ? 'aria-current="page"' : ''}>${esc(x.codigo)}</a>`).join('')}</nav>
  <div class="cab"><div><h1>Reboque ${esc(r.codigo)}</h1><p class="suave num">${t.itens} ferramentas, ${plural(t.necessarias, 'unidade necessária', 'unidades necessárias')}, ${t.disponiveis} disponíveis, ${t.faltantes} faltando</p></div>
    <button class="botao" data-acao="nova">+ Cadastrar ferramenta</button></div>
  <input id="busca" class="campo-busca" type="search" placeholder="Procurar ferramenta pelo nome" aria-label="Procurar ferramenta pelo nome" value="${esc(estado.busca)}">
  <div class="filtros" role="group" aria-label="Filtrar">${Object.entries(FILTROS)
    .map(([k, [nome, fn]]) => `<button data-filtro="${k}" aria-pressed="${k === estado.filtro}">${nome} <b>${achadas.filter(fn).length}</b></button>`)
    .join('')}</div>
  <section class="tabela cart">
    <div class="lin titulo"><span>Ferramenta</span><span class="q">Necessária</span><span class="q">Disponível</span><span class="q">Falta</span><span>Situação</span><span>Observação</span><span></span></div>
    ${lista
      .map(
        (f) => `<div class="lin s-${f.situacao}" data-linha="${f.id}">
      <div class="nome">${esc(f.nome)}</div>${qtd('Necessária', f.necessaria)}${passoLista(f)}${qtd('Falta', f.falta, f.falta ? 'falta falta-sim' : 'falta')}
      <div class="sit">${selo(f)}</div><div class="obs">${esc(f.observacao)}</div>
      <div class="acao"><button class="botao" data-ficha="${f.id}" aria-label="Detalhes de ${esc(f.nome)}">Detalhes</button></div></div>`
      )
      .join('') || '<p class="vazio">Nenhuma ferramenta encontrada com essa busca e esse filtro.</p>'}
  </section>
  <div id="completar">${t.conferir ? `<button class="botao" data-acao="completar" data-reboque="${r.id}">Marcar ${t.conferir === 1 ? 'a 1 não conferida' : `as ${t.conferir} não conferidas`} como completas</button>` : ''}</div>`;
}

function telaCompras() {
  const l = estado.ferramentas.filter((f) => f.falta > 0);
  const t = resumir(l);
  const conferir = resumir(estado.ferramentas).conferir;
  return `
  <div class="cab"><div><h1>Lista de Ferramentas para Comprar</h1><p class="suave">${l.length ? `${plural(l.length, 'ferramenta', 'ferramentas')}, ${plural(t.faltantes, 'unidade', 'unidades')} no total` : 'A lista é montada sozinha quando falta alguma ferramenta.'}</p></div>
  ${l.length ? '<div class="opcoes"><button class="botao" data-relatorio="compras" data-formato="pdf">Baixar PDF</button><button class="botao" data-relatorio="compras" data-formato="xlsx">Baixar Excel</button></div>' : ''}</div>
  ${conferir ? `<p class="faixa">${plural(conferir, 'ferramenta ainda não foi conferida', 'ferramentas ainda não foram conferidas')} e pode${conferir === 1 ? '' : 'm'} aumentar esta lista.</p>` : ''}
  <section class="tabela cart">${
    l.length
      ? `<div class="lin compra titulo"><span>Reboque</span><span>Ferramenta</span><span class="q">Comprar</span><span>Situação hoje</span><span>Observação</span><span></span></div>` +
        l
          .map(
            (f) => `<div class="lin compra s-faltando"><div class="sit"><span class="selo faltando">${esc(f.reboque)}</span></div><div class="nome">${esc(f.nome)}</div>
        ${qtd('Comprar', f.falta, 'falta-sim')}<div class="suave num" style="align-self:center;grid-column:span 1">tem ${f.disponivel} de ${f.necessaria}</div><div class="obs">${esc(f.observacao)}</div>
        <div class="acao"><button class="botao" data-ficha="${f.id}" aria-label="Atualizar ${esc(f.nome)} do reboque ${esc(f.reboque)}">Atualizar</button></div></div>`
          )
          .join('')
      : '<p class="vazio">Nenhuma ferramenta faltando no momento.</p>'
  }</section>`;
}

const CAMPOS = { disponivel: 'Disponível', necessaria: 'Necessária', nome: 'Nome', observacao: 'Observação', cadastro: 'Cadastrada' };
const mudanca = (h) => {
  const v = (x) => (x === null ? 'não conferida' : x === '' ? 'vazio' : esc(x));
  if (h.campo === 'cadastro') return `Cadastrada com ${esc(h.novo)}`;
  return `${CAMPOS[h.campo]}: ${v(h.anterior)} <span aria-label="para">→</span> <b>${v(h.novo)}</b>`;
};
const hist = { linhas: null, busca: '', reboque: '', tudo: false, fim: false, pedido: 0 };
async function buscarHistorico(mais) {
  const pedido = ++hist.pedido;
  const l = await pedir(() => banco.historico({ p_busca: hist.busca, p_reboque: hist.reboque, p_tudo: hist.tudo, p_antes: mais ? hist.linhas.at(-1).id : null }));
  if (pedido !== hist.pedido) return;
  hist.linhas = mais ? hist.linhas.concat(l) : l;
  hist.fim = l.length < 100;
  if (rota().tela === 'historico') desenhar(false);
}
function telaHistorico() {
  return `
  <div><h1>Histórico</h1><p class="suave">Quem mudou, o que mudou e quando.</p></div>
  <div class="opcoes"><input id="busca-hist" class="campo-busca" type="search" placeholder="Procurar ferramenta" aria-label="Procurar no histórico" value="${esc(hist.busca)}">
    <select id="hist-reboque" aria-label="Reboque"><option value="">Todos os reboques</option>${estado.reboques.map((r) => `<option ${r.codigo === hist.reboque ? 'selected' : ''}>${esc(r.codigo)}</option>`).join('')}</select>
    <label class="marcar"><input type="checkbox" id="hist-tudo" ${hist.tudo ? 'checked' : ''}>Mostrar também nomes e observações</label></div>
  <section class="tabela">${
    hist.linhas === null
      ? '<p class="vazio">Carregando…</p>'
      : hist.linhas.length
        ? '<div class="hist titulo"><span>Data e hora</span><span>Reboque</span><span>Ferramenta</span><span>Alteração</span><span>Responsável</span></div>' +
          hist.linhas.map((h) => `<div class="hist"><span class="h-data num">${dataHora(h.data)}</span><span class="h-reb num"><b>${esc(h.reboque)}</b></span><span class="h-nome">${esc(h.ferramenta)}</span><span class="h-mud">${mudanca(h)}</span><span class="h-quem">${esc(h.usuario)}</span></div>`).join('')
        : '<p class="vazio">Nenhuma alteração encontrada.</p>'
  }</section>
  ${hist.linhas?.length && !hist.fim ? '<div><button class="botao" data-acao="mais-historico">Ver mais antigas</button></div>' : ''}`;
}

function telaRelatorios() {
  const linha = (titulo, texto, tipo, reboque = '') => {
    const botao = (formato, nome) => `<button class="botao" data-relatorio="${tipo}" data-formato="${formato}" data-reboque="${esc(reboque)}" aria-label="${titulo} em ${nome}">${nome}</button>`;
    return `<div class="rel"><div><b>${titulo}</b><p class="suave">${texto}</p></div><div class="acoes">${botao('pdf', 'PDF')}${botao('xlsx', 'Excel')}</div></div>`;
  };
  return `
  <div><h1>Relatórios</h1><p class="suave">Todos mostram as quantidades necessárias, disponíveis e faltantes.</p></div>
  <section class="tabela">
    ${linha('Geral de todos os reboques', 'Resumo e lista completa dos quatro reboques.', 'geral')}
    ${linha('Ferramentas faltantes', 'Só o que está faltando, em todos os reboques.', 'faltantes')}
    ${linha('Compras necessárias', 'Lista pronta para levar à loja.', 'compras')}
  </section>
  <h2>Completo por reboque</h2>
  <section class="tabela">${estado.reboques.map((r) => linha(`Reboque ${esc(r.codigo)}`, `${doReboque(r.id).length} ferramentas`, 'completo', r.codigo)).join('')}</section>`;
}

function telaAjustes() {
  return `
  <div class="cab"><div><h1>Ajustes</h1><p class="suave">Você entrou como ${esc(estado.usuario)}.</p></div><button class="botao" data-acao="sair">Sair</button></div>
  <h2>Backup</h2>
  <section class="tabela">
    <div class="rel"><div><b>Guardar uma cópia dos dados</b><p class="suave">O plano gratuito do Supabase não faz backup. Baixe uma cópia toda semana e guarde o arquivo.</p></div><div class="acoes"><button class="botao" data-acao="backup">Baixar backup</button></div></div>
    <div class="rel"><div><b>Voltar para uma cópia guardada</b><p class="suave">Troca todos os dados atuais pelos do arquivo escolhido.</p></div><div class="acoes"><button class="botao" data-acao="restaurar">Restaurar backup</button></div></div>
  </section>`;
}

// ---------- Arquivos ----------
function baixar(conteudo, tipo, nome) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  a.download = nome;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const hoje = () => new Date().toLocaleDateString('sv-SE');

// Se a logo não carregar, o relatório sai sem ela.
const lerLogo = () => fetch('logo.jpg').then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);

async function baixarRelatorio({ relatorio, formato, reboque }) {
  await carregar(); // sempre com os números mais recentes
  const rel = montarRelatorio(relatorio, estado.ferramentas, estado.reboques, reboque || '');
  const nome = `ferramentas-${relatorio}${reboque ? '-' + reboque : ''}-${hoje()}.${formato}`;
  if (formato === 'pdf') baixar(gerarPdf(rel, await lerLogo()), 'application/pdf', nome);
  else baixar(gerarExcel(rel), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', nome);
}

async function baixarBackup() {
  baixar(JSON.stringify(await pedir(banco.backup)), 'application/json', `backup-ferramentas-${hoje()}.json`);
}

function fichaRestaurar() {
  const form = abrirFicha(
    `<h2>Restaurar backup</h2><p>Todos os dados atuais, inclusive o histórico, serão trocados pelos do arquivo. Antes da troca, uma cópia dos dados atuais é baixada neste aparelho.</p>
     <label>Arquivo backup-ferramentas-….json<input name="arquivo" type="file" accept=".json,application/json"></label>`,
    async (form) => {
      const arquivo = form.elements.arquivo.files[0];
      if (!arquivo) throw new Error('Escolha o arquivo.');
      let d;
      try {
        d = JSON.parse(await arquivo.text());
      } catch {
        throw new Error('Este arquivo não é um backup válido do aplicativo.');
      }
      await baixarBackup();
      await pedir(() => banco.restaurar(d));
      await carregar();
      desenhar();
      return 'Backup restaurado.';
    }
  );
  $('button[type=submit]', form).textContent = 'Trocar os dados';
}

// ---------- Desenho e navegação ----------
function rota() {
  const [, tela = 'painel', id] = location.hash.split('/');
  return { tela: MENU.some((m) => m[0] === tela) ? tela : 'painel', id: Number(id) };
}

function montarTela() {
  const { tela, id } = rota();
  const comprar = estado.ferramentas.filter((f) => f.falta > 0).length;
  const conteudo = { painel: telaPainel, reboque: () => telaReboque(id || estado.ultimoReboque), compras: telaCompras, historico: telaHistorico, relatorios: telaRelatorios, ajustes: telaAjustes }[tela]();
  return `
  <header class="topo"><div class="topo-in"><a class="marca" href="#/painel"><img src="logo.jpg" alt="Zé de Hercílio Auto Reboque, ir para o painel" width="1155" height="262"></a>
    <nav class="menu" aria-label="Principal">${MENU.map(([k, nome, d]) => `<a href="#/${k}" class="${k === tela ? 'ativo' : ''}" ${k === tela ? 'aria-current="page"' : ''}>${icone(d)}${nome}${k === 'compras' && comprar ? `<span class="conta num" aria-label="${comprar} itens">${comprar}</span>` : ''}</a>`).join('')}</nav></div></header>
  <main>${estado.conectado ? '' : '<p class="faixa erro">Sem conexão. Tentando de novo… As quantidades abaixo podem estar desatualizadas.</p>'}
  ${conteudo}</main>`;
}

function desenhar() {
  if (!estado.usuario) return;
  const foco = document.activeElement;
  const campo = foco?.id && foco.type === 'search' ? { id: foco.id, valor: foco.value, a: foco.selectionStart, b: foco.selectionEnd } : null;
  $('#app').innerHTML = montarTela();
  if (campo) {
    const novo = document.getElementById(campo.id);
    if (novo) {
      novo.value = campo.valor;
      novo.focus({ preventScroll: true });
      novo.setSelectionRange(campo.a, campo.b);
    }
  }
}

function mudarTela() {
  if (!estado.usuario) return;
  $('#ficha').close();
  mexidas.clear();
  salvarTudo();
  const { tela } = rota();
  if (tela === 'historico') {
    hist.linhas = null;
    buscarHistorico().catch((e) => avisar(e.message, true));
  }
  desenhar();
  scrollTo(0, 0);
}

// ---------- Fichas (janelas) ----------
function abrirFicha(html, enviar) {
  const d = $('#ficha');
  d.innerHTML = `<form class="form" novalidate>${html}<p class="erro-form" role="alert"></p><div class="rodape-form"><button type="button" class="botao" data-fechar>Cancelar</button><button type="submit" class="botao forte">Salvar</button></div></form>`;
  const form = $('form', d);
  $('[data-fechar]', d).onclick = () => d.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = $('button[type=submit]', form);
    b.disabled = true;
    b.textContent = 'Salvando…';
    $('.erro-form', form).textContent = '';
    try {
      const mensagem = await enviar(form);
      d.close();
      if (mensagem) avisar(mensagem);
    } catch (erro) {
      $('.erro-form', form).textContent = erro.message;
      $('.erro-form', form).scrollIntoView({ block: 'nearest' });
    }
    b.disabled = false;
    b.textContent = 'Salvar';
  };
  if (!d.open) d.showModal();
  d.scrollTop = 0;
  return form;
}

const PASSO = `<div class="rotulo"><label for="disponivel">Quantas estão disponíveis agora?</label><div class="passo"><button type="button" data-passo="-1" aria-label="Diminuir">−</button><input id="disponivel" name="disponivel" type="number" inputmode="numeric" min="0" step="1" placeholder="?"><button type="button" data-passo="1" aria-label="Aumentar">+</button></div></div>`;
const RESULTADO = '<p class="resultado" aria-live="polite"></p>';
const OBSERVACAO = `<label>Observação<textarea name="observacao" maxlength="500" placeholder="Se quiser, escreva um recado"></textarea></label><div class="sugestoes" aria-label="Observações prontas"></div>`;

const lerInteiro = (campo, rotulo, vazio) => {
  if (campo.validity.badInput) throw new Error(`${rotulo}: digite somente números.`);
  const t = campo.value.trim();
  if (!t) {
    if (vazio !== undefined) return vazio;
    throw new Error(`${rotulo}: digite um número.`);
  }
  const n = Number(t);
  if (n < 0) throw new Error(`${rotulo} não pode ser negativa.`);
  if (!Number.isInteger(n)) throw new Error(`${rotulo}: digite um número inteiro.`);
  return n;
};

// Liga os botões + e −, o cálculo da falta e as observações prontas.
function ligarQuantidade(form) {
  const { disponivel, necessaria, observacao } = form.elements;
  const atualizar = () => {
    $('.erro-form', form).textContent = '';
    const r = $('.resultado', form);
    let falta = null;
    let classe = 'conferir';
    let texto = 'Ainda não conferida. Informe a quantidade disponível.';
    try {
      const d = lerInteiro(disponivel, 'A quantidade disponível', null);
      const n = lerInteiro(necessaria, 'A quantidade necessária');
      if (d !== null) {
        falta = Math.max(0, n - d);
        classe = falta ? 'faltando' : 'completa';
        texto = falta ? `Falta${falta > 1 ? 'm' : ''} ${falta}. Vai entrar na lista de compras.` : 'Completa. Não precisa comprar.';
      }
    } catch (e) {
      classe = 'faltando';
      texto = e.message;
    }
    r.className = 'resultado ' + classe;
    r.textContent = texto;
    const prontas = falta ? [`Comprar ${plural(falta, 'unidade', 'unidades')}`, 'Ferramenta danificada', 'Aguardando reposição'] : falta === 0 && observacao.value.trim() ? [] : ['Ferramenta danificada'];
    $('.sugestoes', form).innerHTML =
      prontas.map((p) => `<button type="button" data-pronta="${esc(p)}">${esc(p)}</button>`).join('') +
      (falta === 0 && observacao.value.trim() ? '<button type="button" data-pronta="">Apagar a observação</button>' : '');
  };
  form.addEventListener('input', atualizar);
  form.addEventListener('click', (e) => {
    const passo = e.target.closest('[data-passo]');
    const pronta = e.target.closest('[data-pronta]');
    if (passo) disponivel.value = Math.max(0, Math.trunc(Number(disponivel.value) || 0) + Number(passo.dataset.passo));
    if (pronta) observacao.value = pronta.dataset.pronta;
    if (passo || pronta) atualizar();
  });
  atualizar();
}

function fichaFerramenta(id) {
  let f = estado.ferramentas.find((x) => x.id === id);
  if (!f) return;
  const form = abrirFicha(
    `<div><p class="suave">Reboque ${esc(f.reboque)}</p><h2>${esc(f.nome)}</h2><p class="num">Quantidade necessária: <b>${f.necessaria}</b></p></div>
     ${PASSO}${RESULTADO}${OBSERVACAO}
     <details><summary>Editar nome ou quantidade necessária</summary><div class="dentro"><label>Nome<input name="nome" maxlength="120"></label><label>Quantidade necessária<input name="necessaria" type="number" inputmode="numeric" min="1" step="1"></label></div></details>
     <details id="hist-item"><summary>Ver histórico desta ferramenta</summary><div class="dentro">Carregando…</div></details>`,
    async (form) => {
      const el = form.elements;
      const dados = {
        versao: f.versao,
        disponivel: lerInteiro(el.disponivel, 'A quantidade disponível', null),
        necessaria: lerInteiro(el.necessaria, 'A quantidade necessária'),
        nome: el.nome.value,
        observacao: el.observacao.value,
      };
      let salva;
      try {
        salva = await pedir(() => banco.alterar(id, dados));
      } catch (e) {
        if (e.dados?.ferramenta) {
          f = e.dados.ferramenta;
          preencher();
        }
        throw e;
      }
      await carregar();
      desenhar();
      return salva.situacao === 'faltando' ? `Salvo. Falta${salva.falta > 1 ? 'm' : ''} ${salva.falta}: está na lista de compras.` : salva.situacao === 'completa' ? 'Salvo. Ferramenta completa.' : 'Salvo.';
    }
  );
  const preencher = () => {
    const el = form.elements;
    el.disponivel.value = f.disponivel ?? '';
    el.necessaria.value = f.necessaria;
    el.nome.value = f.nome.trim();
    el.observacao.value = f.observacao;
    form.dispatchEvent(new Event('input'));
  };
  ligarQuantidade(form);
  preencher();
  $('#hist-item', form).ontoggle = async (e) => {
    if (!e.target.open) return;
    try {
      const l = await pedir(() => banco.historico({ p_tudo: true, p_ferramenta: id }));
      $('.dentro', e.target).innerHTML = l.map((h) => `<p>${mudanca(h)}<br><span class="suave">${dataHora(h.data)}, ${esc(h.usuario)}</span></p>`).join('') || '<p class="suave">Nenhuma alteração ainda.</p>';
    } catch (erro) {
      $('.dentro', e.target).textContent = erro.message;
    }
  };
}

function fichaNova() {
  const atual = estado.ultimoReboque;
  const form = abrirFicha(
    `<h2>Cadastrar ferramenta</h2>
     <label>Reboque<select name="reboque_id">${estado.reboques.map((r) => `<option value="${r.id}" ${r.id === atual ? 'selected' : ''}>${esc(r.codigo)}</option>`).join('')}</select></label>
     <label>Nome da ferramenta<input name="nome" maxlength="120" autocapitalize="characters"></label>
     <label>Quantidade necessária<input name="necessaria" type="number" inputmode="numeric" min="1" step="1" value="1"></label>
     ${PASSO}${RESULTADO}${OBSERVACAO}`,
    async (form) => {
      const el = form.elements;
      const nova = {
        reboque_id: Number(el.reboque_id.value),
        nome: el.nome.value,
        necessaria: lerInteiro(el.necessaria, 'A quantidade necessária'),
        disponivel: lerInteiro(el.disponivel, 'A quantidade disponível', null),
        observacao: el.observacao.value,
      };
      const f = await pedir(() => banco.criar(nova));
      await carregar();
      desenhar();
      return `"${f.nome}" cadastrada no reboque ${f.reboque}.`;
    }
  );
  ligarQuantidade(form);
  form.elements.nome.focus();
}

function fichaCompletar(reboqueId) {
  const r = estado.reboques.find((x) => x.id === reboqueId);
  const n = resumir(doReboque(reboqueId)).conferir;
  abrirFicha(
    `<h2>Marcar como completas?</h2><p>${plural(n, 'ferramenta do reboque', 'ferramentas do reboque')} <b>${esc(r.codigo)}</b> ainda não ${n === 1 ? 'foi conferida' : 'foram conferidas'}. ${n === 1 ? 'Ela ficará' : 'Elas ficarão'} com a quantidade disponível igual à necessária.</p><p>Use somente se alguém conferiu o reboque e está tudo lá. As que já foram informadas não mudam.</p>`,
    async () => {
      const x = await pedir(() => banco.completar(reboqueId));
      await carregar();
      desenhar();
      return `${plural(x.alteradas, 'ferramenta marcada', 'ferramentas marcadas')} como completa${x.alteradas === 1 ? '' : 's'}.`;
    }
  );
  $('#ficha button[type=submit]').textContent = 'Sim, está tudo lá';
}

// ---------- Cliques e digitação ----------
let espera;
$('#app').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tocar) return tocar(Number(b.dataset.tocar), Number(b.dataset.passo));
  if (pendentes.size && !b.dataset.filtro) await salvarTudo();
  if (b.dataset.ficha) fichaFerramenta(Number(b.dataset.ficha));
  else if (b.dataset.filtro) {
    estado.filtro = b.dataset.filtro;
    mexidas.clear();
    desenhar();
    $(`[data-filtro=${estado.filtro}]`).focus({ preventScroll: true });
  } else if (b.dataset.relatorio || b.dataset.acao === 'backup') {
    b.disabled = true;
    try {
      await (b.dataset.relatorio ? baixarRelatorio(b.dataset) : baixarBackup());
    } catch (x) {
      avisar(x.message, true);
    }
    b.disabled = false;
  } else if (b.dataset.acao === 'restaurar') fichaRestaurar();
  else if (b.dataset.acao === 'nova') fichaNova();
  else if (b.dataset.acao === 'completar') fichaCompletar(Number(b.dataset.reboque));
  else if (b.dataset.acao === 'mais-historico') buscarHistorico(true).catch((x) => avisar(x.message, true));
  else if (b.dataset.acao === 'sair') {
    await sair();
    iniciar();
  }
});
$('#app').addEventListener('input', (e) => {
  if (e.target.id === 'busca') {
    estado.busca = e.target.value;
    mexidas.clear();
    desenhar();
  } else if (e.target.closest('.opcoes')) {
    hist.busca = $('#busca-hist').value;
    hist.reboque = $('#hist-reboque').value;
    hist.tudo = $('#hist-tudo').checked;
    clearTimeout(espera);
    espera = setTimeout(() => buscarHistorico().catch((x) => avisar(x.message, true)), 250);
  }
});
addEventListener('hashchange', mudarTela);
iniciar();
