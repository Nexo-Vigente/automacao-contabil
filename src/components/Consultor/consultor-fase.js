/**
 * Fase do streaming do Consultor — espelha o que o agente está fazendo AGORA.
 *
 * Prioridade: status de operação (PDF/compactação) → ferramenta ativa → escrevendo resposta → pensando.
 * Fonte única para barra no topo (Transcript) e rodapé do composer (Consultor).
 */

import { pareceNarracaoInterna, pareceNarracaoParcial } from './transcript-narracao';

const ROTULOS_FALLBACK = {
  buscar_lei: 'pesquisando na base legal',
  ler_lei: 'abrindo texto da lei',
  buscar_cnae: 'consultando tabela CNAE',
  listar_empresas: 'listando empresas da carteira',
  buscar_socio: 'buscando sócio na carteira',
  dados_empresa: 'consultando cadastro da empresa',
  consultar_cnpj: 'consultando CNPJ na Receita',
  cadastrar_empresa: 'preparando cadastro na carteira',
  gerar_cps: 'montando contrato de honorários',
  financeiro_carteira: 'consultando financeiro da carteira',
  editar_empresa: 'preparando alteração cadastral',
  faturamento: 'consultando faturamento',
  obrigacoes_pendentes: 'verificando obrigações da empresa',
  auditoria_mes: 'consultando auditoria da carteira',
  auditoria_empresa: 'abrindo auditoria da empresa',
  tabela_simples: 'consultando tabela do Simples',
  calcular_simples: 'calculando alíquota do DAS',
  simular_regime: 'simulando Reforma Tributária',
  agenda: 'consultando agenda fiscal do mês',
  buscar_web: 'pesquisando na web',
  web_search: 'pesquisando na web',
  gerar_documento: 'gerando documento',
  gerar_estudo: 'gerando PDF do estudo',
  listar_documentos: 'listando documentos gerados',
};

function truncar(txt, max = 48) {
  const s = String(txt || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

/** Rótulo legível quando o passo não trouxe rotulo do backend. */
export function rotuloFerramentaLocal(passo) {
  if (passo?.rotulo) return String(passo.rotulo).trim();
  const nome = passo?.nome || '';
  const i = passo?.input || {};
  switch (nome) {
    case 'buscar_socio':
      return i.termo ? `buscando sócio «${truncar(i.termo)}» na carteira` : ROTULOS_FALLBACK.buscar_socio;
    case 'buscar_lei':
      return i.termo ? `pesquisando leis sobre «${truncar(i.termo)}»` : ROTULOS_FALLBACK.buscar_lei;
    case 'buscar_cnae':
      return i.termo ? `consultando CNAE «${truncar(i.termo)}»` : ROTULOS_FALLBACK.buscar_cnae;
    case 'buscar_web':
    case 'web_search':
      return i.query ? `pesquisando na web: «${truncar(i.query, 56)}»` : ROTULOS_FALLBACK.buscar_web;
    case 'dados_empresa':
      return i.empresa ? `consultando cadastro de ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.dados_empresa;
    case 'faturamento':
      return i.empresa ? `consultando faturamento de ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.faturamento;
    case 'auditoria_empresa':
      return i.empresa ? `abrindo auditoria de ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.auditoria_empresa;
    case 'obrigacoes_pendentes':
      return i.empresa ? `verificando obrigações de ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.obrigacoes_pendentes;
    case 'simular_regime':
      return i.empresa ? `simulando Reforma para ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.simular_regime;
    case 'gerar_cps':
      return i.empresa ? `gerando CPS de ${truncar(i.empresa, 40)}` : ROTULOS_FALLBACK.gerar_cps;
    case 'editar_empresa':
      return i.confirmar
        ? `aplicando alteração em ${truncar(i.empresa, 40)}`
        : `preparando alteração em ${truncar(i.empresa, 40)}`;
    case 'cadastrar_empresa':
      return i.confirmar ? 'cadastrando empresa na carteira' : ROTULOS_FALLBACK.cadastrar_empresa;
    case 'ler_lei':
      if (i.artigo) return `lendo art. ${String(i.artigo).trim()} da lei #${i.id || '?'}`;
      return i.id ? `abrindo índice da lei #${i.id}` : ROTULOS_FALLBACK.ler_lei;
    case 'tabela_simples':
      return i.anexo ? `consultando tabela do Simples — Anexo ${String(i.anexo).toUpperCase()}` : ROTULOS_FALLBACK.tabela_simples;
    case 'calcular_simples':
      return i.anexo ? `calculando DAS · Anexo ${String(i.anexo).toUpperCase()}` : ROTULOS_FALLBACK.calcular_simples;
    default:
      return ROTULOS_FALLBACK[nome] || `executando ${nome.replace(/_/g, ' ')}`;
  }
}

function ferramentaAindaRodando(passo) {
  if (!passo || passo.tipo !== 'ferramenta') return false;
  return passo.saida == null;
}

/** Última ferramenta ainda executando (saída pendente), ou null. */
export function ferramentaExecutando(passos) {
  const lista = passos || [];
  for (let i = lista.length - 1; i >= 0; i -= 1) {
    const p = lista[i];
    if (ferramentaAindaRodando(p)) return p;
  }
  return null;
}

/** Passo de status de operação (PDF, planilha, compactação, etapas longas). */
export function statusOperacao(passos) {
  return [...(passos || [])].reverse().find((p) => p.tipo === 'status') || null;
}

function indiceTextoAoVivo(passos) {
  for (let i = passos.length - 1; i >= 0; i -= 1) {
    if (passos[i].tipo === 'texto') return i;
  }
  return -1;
}

function indiceUltimaFerramenta(passos) {
  let idx = -1;
  (passos || []).forEach((p, i) => {
    if (p.tipo === 'ferramenta') idx = i;
  });
  return idx;
}

function temRespostaFinal(passos) {
  return (passos || []).some(
    (p) => p.tipo === 'resposta' && String(p.markdown || '').trim(),
  );
}

/** Texto que o contador enxerga como resposta em formação (não narração oculta). */
export function textoEscrevendoVisivel(passos, streaming) {
  if (temRespostaFinal(passos)) return true;
  if (!streaming) return false;

  const idx = indiceTextoAoVivo(passos);
  if (idx < 0) return false;

  const md = String(passos[idx].markdown || '').trim();
  if (!md) return false;
  if (pareceNarracaoInterna(md) || pareceNarracaoParcial(md)) return false;
  if (passos.slice(idx + 1).some((p) => p.tipo === 'ferramenta')) return false;

  const idxUltFerr = indiceUltimaFerramenta(passos);
  if (idxUltFerr >= 0) {
    if (ferramentaExecutando(passos)) return false;
    if (idx <= idxUltFerr) return false;
  }

  return true;
}

/**
 * Resumo curto do que a ferramenta viu/buscou — sub-linha do card.
 */
export function resumoFerramenta(passo) {
  const i = (passo && passo.input) || {};
  switch (passo && passo.nome) {
    case 'buscar_web':
    case 'web_search':
      return String(i.query || i.termo || '').trim();
    case 'buscar_lei':
    case 'buscar_cnae':
      return i.termo ? `“${String(i.termo).trim()}”` : '';
    case 'ler_lei':
      if (i.artigo) return `art. ${String(i.artigo).trim()}`;
      return i.id ? `lei #${i.id}` : '';
    case 'tabela_simples':
    case 'calcular_simples':
      return i.anexo ? `Anexo ${String(i.anexo).toUpperCase()}` : '';
    default: {
      const vals = Object.values(i)
        .filter((v) => v != null && typeof v !== 'object' && String(v).trim() !== '')
        .map((v) => String(v).trim());
      return vals.slice(0, 4).join(' · ');
    }
  }
}

/** Rótulo interno da fase (sem reticências finais). */
export function rotuloStatusStreaming(passos, streaming = false) {
  if (!streaming) return 'Pensando';

  const st = statusOperacao(passos);
  if (st?.texto?.trim()) return st.texto.trim();

  const exec = ferramentaExecutando(passos);
  if (exec) return rotuloFerramentaLocal(exec);

  if (textoEscrevendoVisivel(passos, streaming)) return 'Escrevendo resposta';

  return 'Pensando';
}

function limparTextoStatus(txt) {
  return String(txt || '')
    .replace(/\uFFFD/g, '')
    .replace(/\u2026/g, '')
    .replace(/\.{3}$/g, '')
    .replace(/[?\uFFFD]$/g, '')
    .trim();
}

function formatarFase(txt) {
  const r = limparTextoStatus(txt);
  if (!r || r === 'Pensando') return `Pensando\u2026`;
  if (r === 'Escrevendo resposta') return `Escrevendo\u2026`;
  if (/[.!?]$/.test(r)) return r;
  return `${r}\u2026`;
}

/** Texto da fase atual — o que mostrar no topo e no rodapé. */
export function faseStatus(passos, streaming = false) {
  return formatarFase(rotuloStatusStreaming(passos, streaming));
}
