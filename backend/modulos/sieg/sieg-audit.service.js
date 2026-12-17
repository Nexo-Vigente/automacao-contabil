/**
 * Trilha de auditoria do Cofre SIEG.
 *
 * Uma linha por passo (contar / baixar / classificar / importar / fase2 / gate /
 * preview). Nunca grava XML completo nem api_key — só pedido, status, contagens
 * e decisão. Falha de escrita NÃO derruba a importação.
 */
const { pool } = require('../../config/database');

const PASSOS = new Set([
  'inicio',
  'preview',
  'contar',
  'pular_tipo',
  'baixar_pagina',
  'classificar',
  'importar_bloco',
  'fase2_eventos',
  'fase2_fallback',
  'gate',
  'correcao_retry',
  'correcao_final',
  'fim',
  'erro',
  'recebimento',
  'identificacao',
  'normalizacao',
  'identidades',
  'estados',
  'projecao',
  'preparacao',
  'staging',
  'promocao',
  'gravacao_notas',
  'efeitos_faturamento',
  'log_importacao',
]);

/** Remove campos sensíveis se alguém passar o body cru por engano. */
function sanitizarJson(obj) {
  if (obj == null) return null;
  if (typeof obj !== 'object') return obj;
  const out = Array.isArray(obj) ? [...obj] : { ...obj };
  const kill = ['apiKey', 'api_key', 'Authorization', 'authorization', 'xml', 'conteudo'];
  if (Array.isArray(out)) {
    return out.map((x) => (typeof x === 'object' && x ? sanitizarJson(x) : x));
  }
  for (const k of kill) {
    if (k in out) delete out[k];
  }
  // Truncar listas enormes de nomes de arquivo (só amostra).
  if (Array.isArray(out.arquivosNomes) && out.arquivosNomes.length > 30) {
    out.arquivosNomes = out.arquivosNomes.slice(0, 30);
    out.arquivosNomesTruncado = true;
  }
  return out;
}

async function registrar({
  empresaId,
  jobId,
  correlationId = null,
  userId = null,
  passo,
  ordem = 0,
  sentido = null,
  tipoXml = null,
  pedido = null,
  resposta = null,
  decisao = null,
  ok = true,
  mensagem = null,
}) {
  if (!empresaId || !jobId || !passo) return null;
  const nome = String(passo).slice(0, 64);
  if (!PASSOS.has(nome) && process.env.NODE_ENV !== 'production') {
    // Passos novos são aceitos — o Set é documentação, não bloqueio rígido.
  }
  try {
    const r = await pool.query(
      `INSERT INTO sieg_audit_passo (
         empresa_id, job_id, correlation_id, user_id, passo, ordem,
         sentido, tipo_xml, pedido, resposta, decisao, ok, mensagem
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12,$13)
       RETURNING id`,
      [
        empresaId,
        String(jobId).slice(0, 120),
        correlationId ? String(correlationId).slice(0, 120) : null,
        userId || null,
        nome,
        Number(ordem) || 0,
        sentido || null,
        tipoXml != null ? Number(tipoXml) : null,
        pedido != null ? JSON.stringify(sanitizarJson(pedido)) : null,
        resposta != null ? JSON.stringify(sanitizarJson(resposta)) : null,
        decisao != null ? JSON.stringify(sanitizarJson(decisao)) : null,
        ok !== false,
        mensagem ? String(mensagem).slice(0, 2000) : null,
      ],
    );
    return r.rows[0]?.id || null;
  } catch (err) {
    // Tabela ainda não migrada / falha pontual — não interrompe o Cofre.
    console.warn(`[sieg-audit] ${err.message}`);
    return null;
  }
}

/**
 * Sessão com ordem monotônica por job. Uso:
 *   const audit = criarSessao({ empresaId, jobId, userId });
 *   await audit.passo('contar', { pedido, resposta });
 */
function criarSessao({ empresaId, jobId, correlationId = null, userId = null }) {
  let ordem = 0;
  return {
    jobId,
    async passo(nome, fields = {}) {
      ordem += 1;
      return registrar({
        empresaId,
        jobId,
        correlationId: correlationId || jobId,
        userId,
        passo: nome,
        ordem,
        ...fields,
      });
    },
  };
}

/**
 * Lista passos de uma empresa (opcionalmente filtrado por job).
 * Mais recente primeiro nos jobs; dentro do job, ordem crescente.
 *
 * Sem jobId: lista sessões (importações) com resumo do `inicio`/`fim`.
 * Com jobId: passos + `tela` reconstruída (como se tivesse acabado de importar).
 */
async function listar(empresaId, { jobId = null, limite = 200, incluirPreview = false } = {}) {
  const lim = Math.min(Math.max(Number(limite) || 200, 1), 2000);
  if (jobId) {
    const r = await pool.query(
      `SELECT id, empresa_id, job_id, correlation_id, user_id, passo, ordem,
              sentido, tipo_xml, pedido, resposta, decisao, ok, mensagem, criado_em
         FROM sieg_audit_passo
        WHERE empresa_id = $1 AND job_id = $2
        ORDER BY ordem ASC, id ASC
        LIMIT $3`,
      [empresaId, jobId, lim],
    );
    const passos = r.rows;
    return {
      empresaId,
      jobId,
      passos,
      tela: reconstruirTela(passos),
    };
  }

  const r = await pool.query(
    `WITH jobs AS (
       SELECT job_id,
              MIN(criado_em) AS iniciado_em,
              MAX(criado_em) AS ultimo_em,
              COUNT(*)::int AS n_passos,
              BOOL_AND(ok) AS tudo_ok
         FROM sieg_audit_passo
        WHERE empresa_id = $1
          AND ($3::boolean OR job_id NOT LIKE 'preview-%')
        GROUP BY job_id
        ORDER BY MAX(criado_em) DESC
        LIMIT $2
     )
     SELECT j.job_id,
            j.iniciado_em,
            j.ultimo_em,
            j.n_passos,
            j.tudo_ok,
            i.pedido AS pedido,
            i.mensagem AS titulo,
            f.resposta AS resumo_fim,
            f.ok AS fim_ok,
            f.mensagem AS msg_fim,
            CASE
              WHEN f.resposta ? 'divergencias'
                   AND (f.resposta->>'divergencias') ~ '^[0-9]+$'
                THEN (f.resposta->>'divergencias')::int > 0
              ELSE EXISTS (
                SELECT 1 FROM sieg_audit_passo g
                 WHERE g.empresa_id = $1 AND g.job_id = j.job_id
                   AND g.passo = 'gate' AND g.ok = false
              )
            END AS tem_divergencia,
            (j.job_id LIKE 'preview-%') AS eh_preview
       FROM jobs j
       LEFT JOIN LATERAL (
         SELECT pedido, mensagem
           FROM sieg_audit_passo
          WHERE empresa_id = $1 AND job_id = j.job_id AND passo = 'inicio'
          ORDER BY id ASC LIMIT 1
       ) i ON true
       LEFT JOIN LATERAL (
         SELECT resposta, ok, mensagem
           FROM sieg_audit_passo
          WHERE empresa_id = $1 AND job_id = j.job_id AND passo IN ('fim', 'erro')
          ORDER BY id DESC LIMIT 1
       ) f ON true`,
    [empresaId, Math.min(lim, 100), !!incluirPreview],
  );

  const jobs = r.rows.map((row) => {
    const ped = row.pedido && typeof row.pedido === 'object' ? row.pedido : {};
    const fim = row.resumo_fim && typeof row.resumo_fim === 'object' ? row.resumo_fim : {};
    return {
      jobId: row.job_id,
      iniciadoEm: row.iniciado_em,
      ultimoEm: row.ultimo_em,
      nPassos: row.n_passos,
      tudoOk: row.tudo_ok,
      ehPreview: !!row.eh_preview,
      temDivergencia: !!row.tem_divergencia,
      titulo: row.titulo || null,
      modo: ped.modo || (row.eh_preview ? 'preview' : 'importar'),
      periodo: ped.inicio && ped.fim ? { inicio: ped.inicio, fim: ped.fim } : null,
      salvos: fim.salvos ?? null,
      baixados: fim.baixados ?? null,
      falhas: fim.falhas ?? null,
      divergencias: fim.divergencias ?? null,
      abortado: !!fim.abortado,
      concluido: row.fim_ok != null || row.msg_fim != null,
    };
  });

  return { empresaId, jobs };
}

const TIPOS_ROTULO = { 1: 'NFe', 2: 'CTe', 3: 'NFSe', 4: 'NFCe', 5: 'CFe' };

function rotuloParaTipoId(rotulo) {
  const alvo = String(rotulo || '').replace(/-/g, '').toUpperCase();
  for (const [id, nome] of Object.entries(TIPOS_ROTULO)) {
    if (String(nome).replace(/-/g, '').toUpperCase() === alvo) return Number(id);
  }
  if (/^[1-5]$/.test(String(rotulo))) return Number(rotulo);
  return null;
}

function chaveDivergencia({ sentido, tipoXml, tipo, janela }) {
  const tid = tipoXml != null ? Number(tipoXml) : rotuloParaTipoId(tipo);
  return `${sentido || ''}|${tid != null ? tid : String(tipo || '')}|${janela || ''}`;
}

/**
 * Divergências no estado FINAL do job:
 * - lista gravada no `fim` (após passada final), ou
 * - se fim diz 0 → vazio (mesmo com gate falho no meio), ou
 * - gates falhos menos os que `correcao_final` fechou.
 */
function divergenciasDoJob(lista, respFim) {
  if (Array.isArray(respFim.divergenciasLista)) {
    return respFim.divergenciasLista.filter((d) => d && (d.janela || d.tipo || d.sentido));
  }
  if (Number(respFim.divergencias) === 0) {
    return [];
  }

  const corrigidos = new Set();
  for (const p of lista) {
    if (p.passo !== 'correcao_final' || p.ok !== true) continue;
    const ped = p.pedido && typeof p.pedido === 'object' ? p.pedido : {};
    corrigidos.add(chaveDivergencia({
      sentido: p.sentido || ped.sentido,
      tipoXml: p.tipo_xml,
      tipo: ped.tipo,
      janela: ped.janela || null,
    }));
  }

  const out = [];
  for (let i = 0; i < lista.length; i += 1) {
    const p = lista[i];
    if (p.passo !== 'gate' || p.ok !== false) continue;
    const r = p.resposta && typeof p.resposta === 'object' ? p.resposta : {};
    const pedG = p.pedido && typeof p.pedido === 'object' ? p.pedido : {};
    let janela = null;
    for (let j = i - 1; j >= 0; j -= 1) {
      const ant = lista[j];
      if (ant.sentido !== p.sentido) continue;
      if (p.tipo_xml != null && ant.tipo_xml != null && ant.tipo_xml !== p.tipo_xml) continue;
      if (ant.pedido?.inicio && ant.pedido?.fim) {
        janela = `${ant.pedido.inicio}..${ant.pedido.fim}`;
        break;
      }
    }
    const chave = chaveDivergencia({
      sentido: p.sentido,
      tipoXml: p.tipo_xml,
      janela,
    });
    if (corrigidos.has(chave)) continue;

    const esperados = pedG.esperados != null
      ? Number(pedG.esperados)
      : (r.falta != null && r.baixados != null
        ? Number(r.baixados) + Number(r.falta)
        : null);
    out.push({
      tipo: TIPOS_ROTULO[p.tipo_xml] || String(p.tipo_xml || ''),
      sentido: p.sentido || null,
      janela,
      esperados,
      baixados: r.baixados != null ? Number(r.baixados) : 0,
    });
  }
  return out;
}

/** Monta resumo + linhas de log a partir da trilha (para a tela de resultado). */
function reconstruirTela(passos) {
  const lista = Array.isArray(passos) ? passos : [];
  const inicio = lista.find((p) => p.passo === 'inicio');
  const fim = [...lista].reverse().find((p) => p.passo === 'fim' || p.passo === 'erro');
  const ped = inicio?.pedido && typeof inicio.pedido === 'object' ? inicio.pedido : {};
  const respFim = fim?.resposta && typeof fim.resposta === 'object' ? fim.resposta : {};

  const divergencias = divergenciasDoJob(lista, respFim);

  const linhas = lista.map((p) => {
    const pedP = p.pedido && typeof p.pedido === 'object' ? p.pedido : {};
    const resp = p.resposta && typeof p.resposta === 'object' ? p.resposta : {};
    const dec = p.decisao && typeof p.decisao === 'object' ? p.decisao : {};
    const partes = [];
    if (p.mensagem) partes.push(p.mensagem);
    if (resp.qtdArquivos != null) partes.push(`${resp.qtdArquivos} arquivo(s)`);
    if (resp.salvos != null) partes.push(`${resp.salvos} salva(s)`);
    if (resp.duplicadas) partes.push(`${resp.duplicadas} já existiam`);
    if (resp.falhas) partes.push(`${resp.falhas} falha(s)`);
    if (Array.isArray(resp.erros)) {
      resp.erros.slice(0, 3).forEach((item) => {
        const detalhe = item?.erro || item?.mensagem || null;
        if (detalhe) partes.push(detalhe);
      });
    }
    if (dec.notasNaPagina != null) partes.push(`${dec.notasNaPagina} nota(s)`);
    if (resp.erro) partes.push(resp.erro);
    if (resp.falta != null) partes.push(`faltaram ${resp.falta}`);
    const rotulo = ({
      inicio: 'Início',
      preview: 'Preview',
      contar: 'Contar',
      pular_tipo: 'Pulado',
      baixar_pagina: 'Baixar',
      classificar: 'Classificar',
      importar_bloco: 'Gravar',
      fase2_eventos: 'Cancelamentos',
      fase2_fallback: 'Cancel. fallback',
      gate: 'Gate',
      correcao_retry: 'Retry',
      correcao_final: 'Correção auto',
      recebimento: 'Recebimento',
      identificacao: 'Identificação',
      normalizacao: 'Normalização',
      identidades: 'Identidades',
      estados: 'Estados fiscais',
      projecao: 'Projeção',
      preparacao: 'Preparação',
      staging: 'Staging',
      promocao: 'Promoção',
      gravacao_notas: 'Gravação das notas',
      efeitos_faturamento: 'Efeitos do faturamento',
      log_importacao: 'Log da importação',
      fim: 'Fim',
      erro: 'Erro',
    })[p.passo] || p.passo;

    return {
      chave: `audit-${p.id}`,
      tipo: p.ok === false ? 'erro' : (p.passo === 'gate' && p.ok === false ? 'aviso' : 'info'),
      estado: p.ok === false ? 'erro' : (p.passo === 'fim' ? 'ok' : 'info'),
      rotulo,
      resultado: partes.join(' · ') || undefined,
      texto: !partes.length && pedP.endpoint ? pedP.endpoint : undefined,
      periodo: pedP.inicio && pedP.fim ? { inicio: pedP.inicio, fim: pedP.fim } : undefined,
      badges: [
        p.sentido === 'entrada' ? { k: 'tomada', label: 'Tomada' }
          : p.sentido === 'saida' ? { k: 'emitida', label: 'Emitida' } : null,
        p.tipo_xml ? { k: 'doc', label: TIPOS_ROTULO[p.tipo_xml] || String(p.tipo_xml) } : null,
      ].filter(Boolean),
      selo: p.ok === false ? 'falhou' : undefined,
      seloVariant: p.ok === false ? 'aviso' : undefined,
    };
  });

  const resumo = {
    baixados: respFim.baixados ?? 0,
    salvos: respFim.salvos ?? 0,
    duplicadas: respFim.duplicadas ?? 0,
    falhas: respFim.falhas ?? 0,
    eventos: respFim.eventos ?? 0,
    eventosIgnorados: respFim.eventosIgnorados ?? 0,
    representacoesConsolidadas: respFim.representacoesConsolidadas ?? 0,
    divergencias,
    abortado: !!respFim.abortado,
    codigoErro: respFim.codigo || null,
    etapaV2: fim?.passo === 'erro' ? (respFim.etapaV2 || 'erro') : 'concluida',
    erros: Array.isArray(respFim.erros) ? respFim.erros : [],
    mensagemErro: Array.isArray(respFim.erros)
      ? (respFim.erros.find((item) => item?.erro)?.erro || null)
      : null,
    avisos: Array.isArray(respFim.avisos) ? respFim.avisos : [],
    _deAuditoria: true,
  };

  return {
    jobId: inicio?.job_id || fim?.job_id || (lista[0] && lista[0].job_id) || null,
    pedido: {
      inicio: ped.inicio || null,
      fim: ped.fim || null,
      tipos: Array.isArray(ped.tipos) ? ped.tipos : [],
      sentidos: Array.isArray(ped.sentidos) ? ped.sentidos : [],
      eventos: ped.eventos !== false,
      modo: ped.modo || 'importar',
      correcao: !!ped.correcao,
    },
    resumo,
    linhas,
    iniciadoEm: inicio?.criado_em || null,
    concluidoEm: fim?.criado_em || null,
    titulo: inicio?.mensagem || null,
  };
}

module.exports = {
  registrar,
  criarSessao,
  listar,
  reconstruirTela,
  divergenciasDoJob,
  PASSOS,
};
