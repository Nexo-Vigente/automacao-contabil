/**
 * Perfil PGDAS por empresa — persistência e montagem de contexto para consultor IA.
 */
const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const cnaeService = require('../../services/cnae.service');
const quadroService = require('../../services/quadro.service');
const integraContador = require('./fiscal/integra-contador.service');
const { getConfig } = require('./fiscal/serpro-config');
const { labelAtividade, validarIdAtividade } = require('../../utils/pgdasAtividadesDominio');
const { enriquecerNotaFaturamento, formatarNotasParaPromptIa, formatarEmpresaParaPromptIa } = require('../../utils/pgdasContextoNotas');
const logger = require('../../utils/logger');

const MANUAL_PATH = path.join(__dirname, '../../data/serpro/PGDAS_REGRAS_ATIVIDADE.txt');
const MANUAL_EXCERPT_PATH = path.join(__dirname, '../../data/serpro/PGDAS_MANUAL_ATIVIDADES_EXCERPT.txt');

function shapeLinha(row) {
  return {
    id: row.id,
    ordem: row.ordem,
    rotulo: row.rotulo,
    tipoNota: row.tipo_nota,
    codigosServico: row.codigos_servico || [],
    cnaesVinculados: row.cnaes_vinculados || [],
    idAtividadePadrao: row.id_atividade_padrao,
    idAtividadeFatorR: row.id_atividade_fator_r,
    regras: row.regras || {},
    instrucao: row.instrucao,
    quandoUsar: row.quando_usar,
    confianca: row.confianca,
    labelPadrao: labelAtividade(row.id_atividade_padrao),
    labelFatorR: row.id_atividade_fator_r ? labelAtividade(row.id_atividade_fator_r) : null,
  };
}

function shapePerfil(row, linhas = []) {
  if (!row) return null;
  return {
    id: row.id,
    empresaId: row.empresa_id,
    resumo: row.resumo,
    estudoIa: row.estudo_ia,
    estudoIaJson: row.estudo_ia_json || {},
    geradoEm: row.gerado_em,
    confirmadoEm: row.confirmado_em,
    versao: row.versao,
    configurado: !!row.confirmado_em && linhas.length > 0,
    linhas: linhas.map(shapeLinha),
  };
}

async function buscarPerfil(empresaId, userId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const pr = await pool.query(
    `SELECT * FROM empresa_pgdas_perfil WHERE empresa_id = $1`,
    [empresaId]
  );
  if (!pr.rows[0]) return { empresaId, configurado: false, linhas: [] };

  const lr = await pool.query(
    `SELECT * FROM empresa_pgdas_linha WHERE perfil_id = $1 ORDER BY ordem, id`,
    [pr.rows[0].id]
  );
  return shapePerfil(pr.rows[0], lr.rows);
}

async function listarCnaesEmpresa(empresa) {
  const codigos = [];
  if (empresa.cnae_fiscal) codigos.push({ codigo: empresa.cnae_fiscal, principal: true });
  if (Array.isArray(empresa.cnaes_secundarios)) {
    empresa.cnaes_secundarios.forEach((c) => {
      const cod = c?.codigo || c;
      if (cod) codigos.push({ codigo: String(cod), principal: false });
    });
  }
  const seen = new Set();
  const out = [];
  for (const item of codigos) {
    const norm = String(item.codigo).replace(/\D/g, '');
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const det = await cnaeService.buscarPorCodigo(norm);
    out.push({
      codigo: norm,
      principal: item.principal,
      descricao: det?.subclasse?.descricao || null,
      simples: det?.simples_nacional || null,
    });
  }
  return out;
}

function normalizarDoc(doc) {
  return String(doc || '').replace(/\D/g, '').slice(0, 14);
}

function parseIssRetido(dadosParseados) {
  if (!dadosParseados || typeof dadosParseados !== 'object') return null;
  if (typeof dadosParseados.issRetido === 'boolean') return dadosParseados.issRetido;
  if (dadosParseados.iss_retido != null) return !!dadosParseados.iss_retido;
  return null;
}

async function listarNotasResumo(empresaId) {
  const r = await pool.query(
    `SELECT codigo_servico, descricao_servico,
            COUNT(*)::int AS qtd,
            SUM(valor_servico)::numeric AS total,
            MAX(competencia) AS ultima_competencia
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND COALESCE(situacao, 'ativa') = 'ativa'
       AND origem IN ('xml', 'manual', 'adn')
       AND COALESCE(sentido, 'emitida') = 'emitida'
     GROUP BY codigo_servico, descricao_servico
     ORDER BY total DESC NULLS LAST
     LIMIT 30`,
    [empresaId]
  );
  return r.rows.map((row) => ({
    codigoServico: row.codigo_servico,
    descricao: row.descricao_servico,
    qtd: row.qtd,
    total: row.total != null ? Number(row.total) : 0,
    ultimaCompetencia: row.ultima_competencia,
  }));
}

/** Notas xml/manual/adn de uma competência — contexto completo para IA. */
async function listarNotasCompetencia(empresaId, periodoApuracao, empresaCtx = null) {
  const periodo = String(periodoApuracao || '').replace(/\D/g, '').slice(0, 6);
  if (periodo.length !== 6) return [];

  const r = await pool.query(
    `SELECT id, numero_nfse, competencia, origem, codigo_servico, descricao_servico,
            valor_servico, valor_iss, valor_liquido, aliquota_iss, tomador_doc, tomador_nome,
            data_emissao, situacao, xml_conteudo, dados_parseados
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2
       AND COALESCE(situacao, 'ativa') = 'ativa'
       AND origem IN ('xml', 'manual', 'adn')
       AND COALESCE(sentido, 'emitida') = 'emitida'
     ORDER BY data_emissao DESC NULLS LAST, id DESC`,
    [empresaId, periodo]
  );

  const empresa = empresaCtx || {};
  const cnaes = empresaCtx?.cnaes || [];
  return r.rows.map((row) => enriquecerNotaFaturamento(row, empresa, { cnaes }));
}

function extrairTomadoresNotas(notas) {
  const set = new Set();
  (notas || []).forEach((n) => {
    const doc = normalizarDoc(n.tomadorDoc);
    if (doc) set.add(doc);
  });
  return [...set];
}

function extrairCodigosServicoNotas(notas) {
  const set = new Set();
  (notas || []).forEach((n) => {
    if (n.codigoServico) set.add(String(n.codigoServico));
  });
  return [...set];
}

/**
 * Perfil aprovado cobre esta competência? (mesmos tomadores e códigos de serviço)
 */
function avaliarRecorrenciaAtividade(perfil, notasCompetencia) {
  const notas = (notasCompetencia || []).filter((n) => n.origem !== 'pgdas');
  const linha = perfil?.linhas?.[0];
  const perfilOk = perfil?.configurado && linha?.idAtividadePadrao;

  if (!notas.length) {
    return {
      recorrente: false,
      requerAnalise: true,
      motivo: 'sem_notas',
      idAtividade: perfilOk ? linha.idAtividadePadrao : null,
      novosTomadores: [],
      novosCodigos: [],
    };
  }

  if (!perfilOk) {
    return {
      recorrente: false,
      requerAnalise: true,
      motivo: 'sem_perfil',
      idAtividade: null,
      novosTomadores: extrairTomadoresNotas(notas),
      novosCodigos: extrairCodigosServicoNotas(notas),
    };
  }

  const regras = linha.regras || {};
  const tomadoresAprovados = new Set(
    (regras.tomadoresAprovados || regras.tomadores_aprovados || []).map(normalizarDoc).filter(Boolean)
  );
  const codigosAprovados = new Set(
    (regras.codigosServicoAprovados ||
      regras.codigos_servico_aprovados ||
      linha.codigosServico ||
      []).map(String)
  );

  const tomadoresNotas = extrairTomadoresNotas(notas);
  const codigosNotas = extrairCodigosServicoNotas(notas);

  const novosTomadores =
    tomadoresAprovados.size > 0
      ? tomadoresNotas.filter((t) => !tomadoresAprovados.has(t))
      : tomadoresNotas;
  const novosCodigos =
    codigosAprovados.size > 0 ? codigosNotas.filter((c) => !codigosAprovados.has(c)) : [];

  if (tomadoresAprovados.size === 0) {
    return {
      recorrente: false,
      requerAnalise: true,
      motivo: 'perfil_sem_aprovacao_declaracao',
      idAtividade: linha.idAtividadePadrao,
      novosTomadores: tomadoresNotas,
      novosCodigos: codigosNotas,
      linha,
    };
  }

  if (novosTomadores.length) {
    return {
      recorrente: false,
      requerAnalise: true,
      motivo: 'novo_tomador',
      idAtividade: linha.idAtividadePadrao,
      novosTomadores,
      novosCodigos: novosCodigos.length ? novosCodigos : [],
      linha,
    };
  }

  if (novosCodigos.length) {
    return {
      recorrente: false,
      requerAnalise: true,
      motivo: 'novo_codigo_servico',
      idAtividade: linha.idAtividadePadrao,
      novosTomadores: [],
      novosCodigos,
      linha,
    };
  }

  return {
    recorrente: true,
    requerAnalise: false,
    motivo: 'recorrencia',
    idAtividade: linha.idAtividadePadrao,
    novosTomadores: [],
    novosCodigos: [],
    linha,
  };
}

/** Salva aprovação da declaração no perfil permanente (tomadores + códigos da competência). */
async function aprovarAtividadeCompetencia(empresaId, userId, periodoApuracao, sugestao) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  const empresaCtx = empresa
    ? { razaoSocial: empresa.razao_social, cnpj: empresa.cnpj, municipio: empresa.municipio, uf: empresa.uf }
    : {};
  const notas = await listarNotasCompetencia(empresaId, periodoApuracao, empresaCtx);
  const tomadores = extrairTomadoresNotas(notas);
  const codigos = extrairCodigosServicoNotas(notas);

  const idPadrao = Number(sugestao.idAtividadePadrao || sugestao.id_atividade_padrao);
  if (!validarIdAtividade(idPadrao)) {
    throw new Error(`idAtividade inválido: ${idPadrao}`);
  }

  const idFr = sugestao.idAtividadeFatorR ?? sugestao.id_atividade_fator_r;
  if (idFr != null && !validarIdAtividade(Number(idFr))) {
    throw new Error(`idAtividade Fator R inválido: ${idFr}`);
  }

  const regrasBase = sugestao.regras || {};
  const linha = {
    rotulo: sugestao.rotulo || `Atividade ${idPadrao}`,
    tipoNota: sugestao.tipoNota || sugestao.tipo_nota || 'servico',
    codigosServico:
      (sugestao.codigosServico || sugestao.codigos_servico || codigos).length > 0
        ? sugestao.codigosServico || sugestao.codigos_servico || codigos
        : codigos,
    idAtividadePadrao: idPadrao,
    idAtividadeFatorR: idFr != null ? Number(idFr) : null,
    instrucao: sugestao.instrucao || null,
    quandoUsar: sugestao.quandoUsar || sugestao.quando_usar || null,
    confianca: 'alta',
    regras: {
      ...regrasBase,
      tomadoresAprovados: tomadores,
      codigosServicoAprovados: codigos,
      periodoReferenciaAprovacao: periodoApuracao,
      aprovadoEm: new Date().toISOString(),
    },
  };

  const resumo =
    sugestao.resumo ||
    `Atividade PGDAS id ${idPadrao} aprovada com base nas notas de ${periodoApuracao.slice(4, 6)}/${periodoApuracao.slice(0, 4)}.`;

  const estudoJson = {
    resumo,
    estudo: [sugestao.motivo, sugestao.baseLegal].filter(Boolean).join('\n\n'),
    alertas: sugestao.alertas || [],
    linhas: [
      {
        rotulo: linha.rotulo,
        tipo_nota: linha.tipoNota,
        codigos_servico: linha.codigosServico,
        id_atividade_padrao: idPadrao,
        id_atividade_fator_r: linha.idAtividadeFatorR,
        quando_usar: linha.quandoUsar,
        instrucao: linha.instrucao,
        confianca: 'alta',
        regras: linha.regras,
      },
    ],
    aprovadoCompetencia: periodoApuracao,
  };

  const estudoTexto = [
    resumo,
    '',
    sugestao.motivo || '',
    sugestao.baseLegal ? `\nBase legal: ${sugestao.baseLegal}` : '',
  ].join('\n');

  await salvarEstudoIa(empresaId, userId, {
    resumo,
    estudoTexto,
    estudoJson,
  });

  return confirmarPerfil(empresaId, userId, { linhas: [linha], resumo });
}

async function listarDeclaracoesAnteriores(cnpj) {
  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) return { disponivel: false, periodos: [], aviso: 'Serpro não configurado.' };

  const anoAtual = new Date().getFullYear();
  const anos = [String(anoAtual), String(anoAtual - 1)];
  const periodos = [];

  for (const ano of anos) {
    try {
      const res = await integraContador.consultarDeclaracoesPgdas(cnpj, ano);
      const dados = res.dados || {};
      const lista =
        dados.periodos ||
        dados.declaracoes ||
        dados.listaPeriodos ||
        (Array.isArray(dados) ? dados : []);
      if (Array.isArray(lista)) {
        lista.forEach((p) => {
          const pa = String(p.periodoApuracao || p.pa || p.periodo || '').replace(/\D/g, '').slice(0, 6);
          if (pa.length === 6) {
            periodos.push({
              periodoApuracao: pa,
              operacao: p.operacao || p.tipoOperacao || null,
              numeroDeclaracao: p.numeroDeclaracao || null,
              mock: !!res.mock,
            });
          }
        });
      }
    } catch (err) {
      logger.warn('PGDAS_PERFIL_DECL', `Ano ${ano}: ${err.message}`);
    }
  }

  periodos.sort((a, b) => b.periodoApuracao.localeCompare(a.periodoApuracao));
  return {
    disponivel: true,
    periodos: periodos.slice(0, 24),
    mock: periodos.some((p) => p.mock),
  };
}

function lerManualPgdas() {
  try {
    const parts = [];
    if (fs.existsSync(MANUAL_PATH)) {
      parts.push(fs.readFileSync(MANUAL_PATH, 'utf8'));
    }
    if (fs.existsSync(MANUAL_EXCERPT_PATH)) {
      parts.push('\n\n--- TRECHO OFICIAL MANUAL 6.5 ---\n\n');
      parts.push(fs.readFileSync(MANUAL_EXCERPT_PATH, 'utf8'));
    }
    if (parts.length) {
      return parts.join('').slice(0, 24000);
    }
  } catch {
    /* ignore */
  }
  return '(Manual PGDAS não disponível — rode: node backend/scripts/fetch-pgdas-manual.js)';
}

async function listarNotasRecentesEmpresa(empresaId, empresaCtx, limit = 30) {
  const r = await pool.query(
    `SELECT id, numero_nfse, competencia, origem, codigo_servico, descricao_servico,
            valor_servico, valor_iss, valor_liquido, aliquota_iss, tomador_doc, tomador_nome,
            data_emissao, situacao, xml_conteudo, dados_parseados
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND COALESCE(situacao, 'ativa') = 'ativa'
       AND origem IN ('xml', 'manual', 'adn')
       AND COALESCE(sentido, 'emitida') = 'emitida'
     ORDER BY competencia DESC, data_emissao DESC NULLS LAST, id DESC
     LIMIT $2`,
    [empresaId, limit]
  );
  return r.rows.map((row) => enriquecerNotaFaturamento(row, empresaCtx));
}

/**
 * Monta pacote completo de contexto para a IA.
 */
async function montarContextoConsultor(empresaId, userId) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const empresaCtx = {
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    municipio: empresa.municipio,
    uf: empresa.uf,
  };

  const [cnaes, anexosSimples, notasResumo, declaracoes, perfilAtual, notasDetalhadas] =
    await Promise.all([
      listarCnaesEmpresa(empresa),
      quadroService.getAnexosFromEmpresa(empresa),
      listarNotasResumo(empresaId),
      listarDeclaracoesAnteriores(empresa.cnpj),
      buscarPerfil(empresaId, userId),
      listarNotasRecentesEmpresa(empresaId, empresaCtx, 30),
    ]);

  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regime: empresa.regime_tributario,
      municipio: empresa.municipio,
      uf: empresa.uf,
      dataInicioAtividade: empresa.data_inicio_atividade,
    },
    cnaes,
    anexosSimples,
    notasResumo,
    notasDetalhadas,
    declaracoes,
    perfilAtual,
    manualPgdas: lerManualPgdas(),
  };
}

async function salvarEstudoIa(empresaId, userId, { resumo, estudoTexto, estudoJson }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const existente = await pool.query(
    `SELECT id FROM empresa_pgdas_perfil WHERE empresa_id = $1`,
    [empresaId]
  );

  if (existente.rows[0]) {
    const up = await pool.query(
      `UPDATE empresa_pgdas_perfil SET
         user_id = $2,
         resumo = $3,
         estudo_ia = $4,
         estudo_ia_json = $5,
         gerado_em = NOW(),
         confirmado_em = NULL,
         atualizado_em = NOW()
       WHERE empresa_id = $1
       RETURNING *`,
      [empresaId, userId, resumo || null, estudoTexto || null, JSON.stringify(estudoJson || {})]
    );
    await pool.query(`DELETE FROM empresa_pgdas_linha WHERE perfil_id = $1`, [up.rows[0].id]);
    return shapePerfil(up.rows[0], []);
  }

  const ins = await pool.query(
    `INSERT INTO empresa_pgdas_perfil (empresa_id, user_id, resumo, estudo_ia, estudo_ia_json, gerado_em)
     VALUES ($1, $2, $3, $4, $5, NOW())
     RETURNING *`,
    [empresaId, userId, resumo || null, estudoTexto || null, JSON.stringify(estudoJson || {})]
  );
  return shapePerfil(ins.rows[0], []);
}

async function confirmarPerfil(empresaId, userId, { linhas, resumo }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  let perfil = await pool.query(`SELECT * FROM empresa_pgdas_perfil WHERE empresa_id = $1`, [empresaId]);
  if (!perfil.rows[0]) {
    const ins = await pool.query(
      `INSERT INTO empresa_pgdas_perfil (empresa_id, user_id, resumo, confirmado_em)
       VALUES ($1, $2, $3, NOW()) RETURNING *`,
      [empresaId, userId, resumo || null]
    );
    perfil = ins;
  } else {
    await pool.query(
      `UPDATE empresa_pgdas_perfil SET resumo = COALESCE($3, resumo), confirmado_em = NOW(), user_id = $2, atualizado_em = NOW()
       WHERE empresa_id = $1`,
      [empresaId, userId, resumo || null]
    );
    perfil = await pool.query(`SELECT * FROM empresa_pgdas_perfil WHERE empresa_id = $1`, [empresaId]);
  }

  const perfilId = perfil.rows[0].id;
  await pool.query(`DELETE FROM empresa_pgdas_linha WHERE perfil_id = $1`, [perfilId]);

  const items = Array.isArray(linhas) ? linhas : [];
  for (let i = 0; i < items.length; i++) {
    const l = items[i];
    const idPadrao = Number(l.idAtividadePadrao || l.id_atividade_padrao);
    if (!validarIdAtividade(idPadrao)) {
      throw new Error(`idAtividade inválido: ${idPadrao}`);
    }
    const idFr = l.idAtividadeFatorR || l.id_atividade_fator_r;
    if (idFr != null && !validarIdAtividade(idFr)) {
      throw new Error(`idAtividade Fator R inválido: ${idFr}`);
    }
    await pool.query(
      `INSERT INTO empresa_pgdas_linha (
         perfil_id, ordem, rotulo, tipo_nota, codigos_servico, cnaes_vinculados,
         id_atividade_padrao, id_atividade_fator_r, regras, instrucao, quando_usar, confianca
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        perfilId,
        i,
        String(l.rotulo || `Linha ${i + 1}`).slice(0, 200),
        l.tipoNota || l.tipo_nota || null,
        JSON.stringify(l.codigosServico || l.codigos_servico || []),
        JSON.stringify(l.cnaesVinculados || l.cnaes_vinculados || []),
        idPadrao,
        idFr != null ? Number(idFr) : null,
        JSON.stringify(l.regras || {}),
        l.instrucao || null,
        l.quandoUsar || l.quando_usar || null,
        l.confianca || null,
      ]
    );
  }

  const lr = await pool.query(`SELECT * FROM empresa_pgdas_linha WHERE perfil_id = $1 ORDER BY ordem`, [perfilId]);
  return shapePerfil(perfil.rows[0], lr.rows);
}

/** Sugere idAtividade para apuração mensal com base no perfil salvo. */
function sugerirIdDoPerfil(perfil, opts = {}) {
  if (!perfil?.linhas?.length) return null;
  const linha =
    perfil.linhas.find((l) => {
      if (opts.tipoNota && l.tipoNota === opts.tipoNota) return true;
      if (opts.codigoServico && (l.codigosServico || []).includes(opts.codigoServico)) return true;
      return false;
    }) || perfil.linhas[0];

  if (opts.fatorRAtivo && linha.idAtividadeFatorR) return linha.idAtividadeFatorR;
  return linha.idAtividadePadrao;
}

module.exports = {
  buscarPerfil,
  montarContextoConsultor,
  salvarEstudoIa,
  confirmarPerfil,
  sugerirIdDoPerfil,
  shapePerfil,
  listarNotasCompetencia,
  avaliarRecorrenciaAtividade,
  aprovarAtividadeCompetencia,
  formatarNotasParaPromptIa,
  formatarEmpresaParaPromptIa,
};
