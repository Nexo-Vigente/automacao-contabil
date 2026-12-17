'use strict';

/**
 * Avisos do eSocial (tela de resolução de pendências).
 * Junta as ocorrências (erros tipo 1 e alertas tipo 2) devolvidas pelo eSocial nos eventos da
 * empresa, sem repetir, e diz como resolver cada uma. Só leitura do banco: não chama o eSocial.
 * Vale só a tentativa mais recente de cada evento (passo × sócio × competência): erro de uma
 * tentativa que depois passou some sozinho.
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');

/** Receitas conhecidas. `via` diz por onde se resolve. Código novo cai em "a analisar". */
const COMO_RESOLVER = {
  163: {
    resumo: 'A pessoa está cadastrada como trabalhador sem vínculo (sócio, diretor, autônomo), mas não veio pagamento dela no mês.',
    passos: [
      'Se ela recebeu no mês: enviar o pró-labore/pagamento dela.',
      'Se é um cadastro duplicado ou de alguém que saiu da empresa: encerrar o cadastro com o evento S-2399 (término), na data da saída.',
      'Se continua na empresa e não recebeu: o aviso não bloqueia nada; pode ficar.',
    ],
    via: 'Evento S-2399 (término) — ainda não existe na plataforma',
  },
  620: {
    resumo: 'O mês já estava fechado no eSocial (fechado antes, por outro sistema ou pelo portal).',
    passos: [
      'Não precisa fechar de novo.',
      'Se a DCTFWeb do mês aparece omissa na situação fiscal: entrar no e-CAC → DCTFWeb, achar o mês "em andamento" e transmitir.',
      'Se precisar mudar algo no mês: reabrir com o S-1298 e fechar de novo.',
    ],
    via: 'e-CAC (DCTFWeb)',
  },
  1801: {
    resumo: 'O eSocial não achou o FAP da empresa na tabela dele (empresa nova ou sem histórico).',
    passos: ['No S-1005, informar FAP 1,0000, salvar e enviar de novo.'],
    via: 'Plataforma (S-1005)',
  },
  1737: {
    resumo: 'A empresa já tem FAP publicado; o campo FAP não pode ir preenchido.',
    passos: ['No S-1005, apagar o FAP (deixar vazio), salvar e enviar de novo.'],
    via: 'Plataforma (S-1005)',
  },
  247: {
    resumo: 'O código de Terceiros não combina com o FPAS.',
    passos: [
      'No S-1020, conferir se o código de Terceiros é um da lista do FPAS (a plataforma só oferece os válidos).',
      'Se já é: o S-1000 que existe no eSocial está como Simples (classificação 01–04), que exige 0000. Alterar a classificação do S-1000 no eSocial para a atual (ex.: 99 no Lucro Presumido), a partir do mês da mudança de regime, e enviar o S-1020 de novo.',
    ],
    via: 'Plataforma (S-1020)',
  },
  1747: {
    resumo: 'A classificação tributária do S-1000 mudou; os cálculos do INSS de meses já enviados podem ficar desatualizados.',
    passos: [
      'Se não havia pró-labore/folha enviados nos meses afetados: nada a fazer.',
      'Se havia: retificar os S-1200 (e S-2299/S-2399, se existirem) desses meses e fechar de novo.',
    ],
    via: 'Plataforma (retificação de S-1200) — ainda não existe',
  },
};

/** 1727 = recado da DCTFWeb no fechamento; o que importa é o código interno (446, 443…). */
const COMO_RESOLVER_1727 = {
  446: {
    resumo: 'A DCTFWeb foi transmitida com sucesso. É só um recado: se houver imposto, a guia sai no e-CAC.',
    passos: ['Nada a corrigir. Se o mês teve pró-labore, conferir se a guia foi emitida (o card do mês já mostra).'],
    via: 'Nenhuma ação',
  },
  443: {
    resumo: 'A DCTFWeb foi transmitida, mas fora do prazo: a Receita aplica a Multa por Atraso na Entrega (MAED).',
    passos: [
      'Entrar no e-CAC → DCTFWeb, abrir o mês e emitir o DARF da MAED.',
      'Pagar até o vencimento do DARF (pago antes de intimação, a multa já vem com redução).',
    ],
    via: 'e-CAC (DCTFWeb → MAED)',
  },
};

function receitaPara(codigo, mensagem) {
  if (Number(codigo) === 1727) {
    const sub = String(mensagem).match(/\((\d{3}) -/);
    return (sub && COMO_RESOLVER_1727[sub[1]]) || null;
  }
  return COMO_RESOLVER[codigo] || null;
}

/** Status em que o evento ficou resolvido sem recibo novo (já existia no eSocial). */
const RESOLVIDO_SEM_RECIBO = new Set(['dispensado']);

function lista(v) { return Array.isArray(v) ? v : []; }

function chaveTentativa(r) {
  return `${r.passo_id}|${r.socio_id || ''}|${r.competencia || ''}`;
}

function separarAcao(descricao) {
  const [msg, ...resto] = String(descricao || '').split(/\s*A[çc][ãa]o sugerida:\s*/i);
  return { mensagem: msg.trim(), acaoSugerida: resto.join(' ').trim() || null };
}

/** Puro (testável): linhas de esocial_eventos → avisos agrupados. */
function montarAvisos(rows) {
  const ultima = new Map();
  for (const r of rows) {
    const k = chaveTentativa(r);
    const atual = ultima.get(k);
    if (!atual || new Date(r.atualizado_em) > new Date(atual.atualizado_em)) ultima.set(k, r);
  }
  const grupos = new Map();
  for (const r of ultima.values()) {
    if (RESOLVIDO_SEM_RECIBO.has(r.status)) continue;
    const ocorr = [...lista(r.ocorrencias), ...lista(r.eventos_retorno).flatMap((e) => lista(e?.ocorrencias))];
    const vistosNaLinha = new Set();
    for (const o of ocorr) {
      if (!o?.descricao || ![1, 2].includes(Number(o.tipo))) continue;
      // Erro (tipo 1) só conta enquanto a última tentativa está recusada.
      if (Number(o.tipo) === 1 && r.status !== 'erro') continue;
      const texto = String(o.descricao).replace(/\s+/g, ' ').trim();
      const k = `${o.codigo}|${texto}`;
      if (vistosNaLinha.has(k)) continue;
      vistosNaLinha.add(k);
      const { mensagem, acaoSugerida } = separarAcao(texto);
      const g = grupos.get(k) || {
        codigo: o.codigo != null ? Number(o.codigo) : null,
        tipo: Number(o.tipo) === 1 ? 'erro' : 'alerta',
        mensagem,
        acaoSugerida,
        eventos: new Set(),
        competencias: new Set(),
        ultimaVez: null,
        comoResolver: receitaPara(o.codigo, texto),
      };
      if (r.tipo_evento) g.eventos.add(r.tipo_evento);
      if (r.competencia) g.competencias.add(r.competencia);
      const quando = r.consultado_em || r.atualizado_em;
      if (quando && (!g.ultimaVez || new Date(quando) > new Date(g.ultimaVez))) g.ultimaVez = quando;
      grupos.set(k, g);
    }
  }
  return [...grupos.values()]
    .map((g) => ({ ...g, eventos: [...g.eventos].sort(), competencias: [...g.competencias].sort() }))
    .sort((a, b) => (a.tipo === b.tipo ? 0 : a.tipo === 'erro' ? -1 : 1)
      || String(b.ultimaVez || '').localeCompare(String(a.ultimaVez || '')));
}

async function listarAvisos(empresaId, userId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const { rows } = await pool.query(
    `SELECT passo_id, socio_id, competencia, tipo_evento, status, ocorrencias, eventos_retorno,
            consultado_em, atualizado_em
       FROM esocial_eventos
      WHERE empresa_id = $1
        AND COALESCE(modo_operacao, 'producao') = 'producao'`,
    [empresaId],
  );
  const avisos = montarAvisos(rows);
  return {
    avisos,
    totalErros: avisos.filter((a) => a.tipo === 'erro').length,
    totalAlertas: avisos.filter((a) => a.tipo === 'alerta').length,
  };
}

module.exports = { listarAvisos, montarAvisos, COMO_RESOLVER };
