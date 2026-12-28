// Conversa com o Supabase: entrada com e-mail e senha e chamadas ao banco.
import { SUPABASE_URL, SUPABASE_CHAVE } from './config.js';

const GUARDADO = 'controle-ferramentas-sessao';
const SEM_REDE = 'Sem internet ou o serviço está fora do ar. A alteração não foi salva; tente de novo.';
export const configurado = /^https?:\/\//.test(SUPABASE_URL) && SUPABASE_CHAVE.length > 10;

const lerSessao = () => {
  try {
    return JSON.parse(localStorage.getItem(GUARDADO));
  } catch {
    return null;
  }
};
const guardar = (d) => localStorage.setItem(GUARDADO, JSON.stringify({ acesso: d.access_token, renovar: d.refresh_token, vence: Date.now() + d.expires_in * 1000 }));
const falha = (mensagem, status, dados) => Object.assign(new Error(mensagem), { status, dados });

async function chamar(caminho, corpo, acesso) {
  let r;
  try {
    const texto = JSON.stringify(corpo);
    r = await fetch(SUPABASE_URL.replace(/\/+$/, '') + caminho, {
      method: 'POST',
      headers: { apikey: SUPABASE_CHAVE, 'Content-Type': 'application/json', ...(acesso && { Authorization: `Bearer ${acesso}` }) },
      body: texto,
      keepalive: texto.length < 10_000, // termina de salvar mesmo se a página for fechada
    });
  } catch {
    throw falha(SEM_REDE, 0);
  }
  const texto = await r.text();
  let d = null;
  try {
    d = texto ? JSON.parse(texto) : null;
  } catch {
    // resposta que não é JSON (ex.: projeto pausado)
  }
  return { ok: r.ok, status: r.status, d };
}

let renovando = null;
async function acessoValido() {
  const s = lerSessao();
  if (!s) throw falha('Entre com seu e-mail e senha.', 401);
  if (s.vence - Date.now() > 60_000) return s.acesso;
  // Uma renovação por vez, também entre abas: o código de renovação só vale uma vez.
  const renovar = async () => {
    const atual = lerSessao();
    if (!atual) throw falha('Entre com seu e-mail e senha.', 401);
    if (atual.vence - Date.now() > 60_000) return atual.acesso;
    const r = await chamar('/auth/v1/token?grant_type=refresh_token', { refresh_token: atual.renovar });
    if (r.ok) {
      guardar(r.d);
      return r.d.access_token;
    }
    if (r.status >= 500 || r.status === 429) throw falha(SEM_REDE, 0);
    localStorage.removeItem(GUARDADO);
    throw falha('Sua entrada venceu. Entre de novo.', 401);
  };
  renovando ??= (navigator.locks ? navigator.locks.request(GUARDADO, renovar) : renovar()).finally(() => (renovando = null));
  return renovando;
}

export const temSessao = () => !!lerSessao();

export async function entrar(email, senha) {
  const r = await chamar('/auth/v1/token?grant_type=password', { email: email.trim(), password: senha });
  if (r.ok) return guardar(r.d);
  if (r.status === 429) throw falha('Muitas tentativas. Espere alguns minutos.', 429);
  if (r.status >= 500) throw falha('O Supabase não respondeu. Se ficou dias sem uso, o projeto pode estar pausado: abra o painel do Supabase e reative.', r.status);
  throw falha(r.d?.error_code === 'email_not_confirmed' ? 'Este e-mail ainda não foi confirmado no Supabase.' : 'E-mail ou senha incorretos.', 401);
}

export async function sair() {
  const s = lerSessao();
  localStorage.removeItem(GUARDADO);
  if (s) await chamar('/auth/v1/logout?scope=local', {}, s.acesso).catch(() => {});
}

async function funcao(nome, dados = {}) {
  const r = await chamar(`/rest/v1/rpc/ferramentas_${nome}`, dados, await acessoValido());
  if (r.ok) return r.d;
  if (r.status === 401) localStorage.removeItem(GUARDADO);
  let ferramenta;
  if (r.status === 409)
    try {
      ferramenta = JSON.parse(r.d.details);
    } catch {
      // sem detalhes
    }
  // P0001 e PT… são mensagens escritas para o usuário; o resto é erro técnico.
  const nossa = r.d?.code === 'P0001' || /^PT/.test(r.d?.code || '');
  throw falha(nossa ? r.d.message : r.status === 401 ? 'Entre com seu e-mail e senha.' : `O banco de dados não respondeu como esperado (erro ${r.status}). Nada foi alterado.`, r.status, { ferramenta });
}

export const banco = {
  dados: () => funcao('dados'),
  marca: () => funcao('marca'),
  criar: (d) => funcao('criar', { p_dados: d }),
  alterar: (id, d) => funcao('alterar', { p_id: id, p_dados: d }),
  completar: (reboque) => funcao('completar', { p_reboque: reboque }),
  historico: (d) => funcao('historico', d),
  backup: () => funcao('backup'),
  restaurar: (d) => funcao('restaurar', { p_dados: d }),
};
