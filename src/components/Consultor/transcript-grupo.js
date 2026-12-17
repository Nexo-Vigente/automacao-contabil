/**
 * Agrupa passos consecutivos da mesma ferramenta (ex.: faturamento x 14 empresas,
 * ler_lei x 12 artigos) em um card pai com filhos aninhados — evita lista plana.
 */

import { resumoFerramenta } from './consultor-fase';

const FERRAMENTAS_EM_LOTE = new Set([
  'faturamento',
  'obrigacoes_pendentes',
  'dados_empresa',
  'simular_regime',
  'editar_empresa',
]);

/** Pesquisa jurídica/web — agrupa só com 2+ consecutivos (1 fica card solto). */
const FERRAMENTAS_PESQUISA = new Set([
  'ler_lei',
  'buscar_lei',
  'buscar_cnae',
  'buscar_web',
]);

export function ehFerramentaEmLote(nome) {
  return FERRAMENTAS_EM_LOTE.has(nome);
}

export function ehFerramentaPesquisa(nome) {
  return FERRAMENTAS_PESQUISA.has(nome);
}

export function ehFerramentaAgrupavel(nome) {
  return FERRAMENTAS_EM_LOTE.has(nome) || FERRAMENTAS_PESQUISA.has(nome);
}

function minFilhosParaGrupo(nome) {
  return FERRAMENTAS_EM_LOTE.has(nome) ? 1 : 2;
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function fmtCompetencia(comp) {
  const s = String(comp || '').replace(/\D/g, '');
  if (s.length !== 6) return null;
  const mes = parseInt(s.slice(4, 6), 10);
  if (mes < 1 || mes > 12) return null;
  return `${MESES[mes - 1]}/${s.slice(0, 4)}`;
}

function fmtCnpj(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length !== 14) return String(valor || '').trim();
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export function nomeFerramenta(passo) {
  if (passo?.nome) return passo.nome;
  const m = String(passo?.comando || '').match(/^(\w+)\(/);
  return m ? m[1] : null;
}

export function rotuloGrupo(nome, quantidade, input = {}) {
  const n = Math.max(0, Number(quantidade) || 0);
  const plural = n === 1 ? '1 empresa' : `${n} empresas`;
  const comp = fmtCompetencia(input.competencia);
  switch (nome) {
    case 'faturamento':
      return comp
        ? `consultando faturamento da carteira (${plural}) - ${comp}`
        : `consultando faturamento da carteira (${plural})`;
    case 'obrigacoes_pendentes':
      return comp
        ? `verificando obrigacoes da carteira (${plural}) - ${comp}`
        : `verificando obrigacoes da carteira (${plural})`;
    case 'dados_empresa':
      return `consultando cadastro da carteira (${plural})`;
    case 'simular_regime':
      return `simulando Reforma Tributaria da carteira (${plural})`;
    case 'editar_empresa':
      return input.confirmar
        ? `aplicando alteracoes na carteira (${plural})`
        : `preparando alteracoes cadastrais (${plural})`;
    case 'ler_lei': {
      const arts = n === 1 ? '1 artigo' : `${n} artigos`;
      const id = input.id ? String(input.id).trim() : '';
      return id ? `lendo a lei #${id} — ${arts}` : `lendo a lei — ${arts}`;
    }
    case 'buscar_lei':
      return n === 1 ? 'pesquisando na base legal' : `pesquisando na base legal — ${n} buscas`;
    case 'buscar_cnae':
      return n === 1 ? 'consultando CNAE' : `consultando CNAE — ${n} consultas`;
    case 'buscar_web':
      return n === 1 ? 'pesquisando na web' : `pesquisando na web — ${n} consultas`;
    default:
      return `consultando carteira (${plural})`;
  }
}

export function rotuloFilho(passo, nomeGrupo) {
  const input = passo?.input || {};
  const nome = nomeGrupo || nomeFerramenta(passo);

  if (nome === 'ler_lei' && input.artigo) {
    return `art. ${String(input.artigo).trim()}`;
  }
  if (nome === 'buscar_lei' && input.termo) {
    const t = String(input.termo).trim();
    return t.length > 48 ? `${t.slice(0, 45)}…` : t;
  }
  if (nome === 'buscar_web' && input.query) {
    const q = String(input.query).trim();
    return q.length > 48 ? `${q.slice(0, 45)}…` : q;
  }
  if (nome === 'buscar_cnae' && input.termo) {
    return String(input.termo).trim();
  }

  if (passo?.saida) {
    const linha = String(passo.saida).split('\n').map((l) => l.trim()).find(Boolean);
    if (linha && !/^Empresa nao encontrada/i.test(linha) && linha.length > 2) {
      return linha.length > 52 ? `${linha.slice(0, 49)}...` : linha;
    }
  }
  if (input.empresa) {
    const fmt = fmtCnpj(input.empresa);
    if (fmt.includes('/')) return fmt;
    return String(input.empresa).trim();
  }
  return passo?.rotulo || 'item';
}

/** Monta blocos: passo unico ou grupo { tipo, nome, filhos[] }. */
export function agruparPassosTranscript(passos, idxResposta, idxIgnorarExtra = -1) {
  const blocos = [];
  let i = 0;

  while (i < passos.length) {
    if (i === idxResposta || i === idxIgnorarExtra) {
      i += 1;
      continue;
    }

    const p = passos[i];
    if (p.tipo !== 'ferramenta') {
      blocos.push({ tipo: 'passo', passo: p, indice: i });
      i += 1;
      continue;
    }

    const nome = nomeFerramenta(p);
    if (!nome || !ehFerramentaAgrupavel(nome)) {
      blocos.push({ tipo: 'passo', passo: p, indice: i });
      i += 1;
      continue;
    }

    const filhos = [];
    while (i < passos.length && i !== idxResposta && i !== idxIgnorarExtra) {
      const cur = passos[i];
      if (cur.tipo !== 'ferramenta' || nomeFerramenta(cur) !== nome) break;
      filhos.push({ passo: cur, indice: i });
      i += 1;
    }

    if (filhos.length >= minFilhosParaGrupo(nome)) {
      blocos.push({ tipo: 'grupo', nome, filhos });
    } else {
      for (const f of filhos) {
        blocos.push({ tipo: 'passo', passo: f.passo, indice: f.indice });
      }
    }
  }

  return blocos;
}

export function rotuloGrupoComProgresso(nome, filhos) {
  const total = filhos.length;
  const concluidos = filhos.filter((f) => f.passo.saida != null).length;
  const executando = concluidos < total;
  const input = filhos[0]?.passo?.input || {};
  const base = rotuloGrupo(nome, total, input);

  if (!executando) return base;

  const progresso = `(${concluidos}/${total})`;
  if (FERRAMENTAS_EM_LOTE.has(nome)) {
    return base.replace(/\(\d+ empresas?\)/, progresso);
  }
  return `${base} ${progresso}`;
}

/**
 * Resumo agregado dos filhos — sub-linha do card colapsado
 * (ex.: "art. 178 · art. 179 · art. 180 · …").
 */
export function resumoGrupoFerramentas(filhos, max = 5) {
  const vistos = new Set();
  const partes = [];
  for (const { passo } of filhos) {
    const r = resumoFerramenta(passo);
    if (!r || vistos.has(r)) continue;
    vistos.add(r);
    partes.push(r);
    if (partes.length >= max) break;
  }
  if (!partes.length) return '';
  const joined = partes.join(' · ');
  if (filhos.length > partes.length) return `${joined} · …`;
  return joined;
}
