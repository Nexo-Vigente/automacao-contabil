/**
 * Importa faturamento mensal a partir das declarações PGDAS-D transmitidas (Serpro).
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const integraContador = require('../serpro/fiscal/integra-contador.service');
const {
  parseReceitaFromPgdasText,
  extrairReceitaPeriodoIndice,
} = require('../../utils/pgdasReceitaParser');
const logger = require('../../utils/logger');
const {
  encryptSensitiveFields,
  prepareFaturamentoJsonbForDb,
} = require('../../utils/encryptFields');
const { sanitizeText } = require('../../utils/sanitize');
const faturamentoImportLog = require('./faturamento-import-log.service');

/** Log é observação pura — nunca derruba nem altera a sincronização. */
async function safeLog(fn) {
  try {
    await fn();
  } catch (logErr) {
    console.warn('[pgdas-sync] log de importação falhou (ignorado):', logErr.message);
  }
}

/** Abre a sessão de log com rede de segurança extra (protege até throw síncrono). */
async function abrirSessaoLogSegura(args) {
  try {
    return await faturamentoImportLog.abrirSessao(args);
  } catch (err) {
    console.warn('[pgdas-sync] log de importação (abrirSessao) falhou (ignorado):', err.message);
    return null;
  }
}

/** Mapeia o status já computado pelo sync (mesmo texto mostrado no modal) pro resultado do log. */
function resultadoLogPorStatus(status) {
  if (status === 'importado') return 'salva';
  if (status === 'erro') return 'erro';
  return 'fora_faturamento'; // ignorado · sem_declaracao · sem_receita
}

let pdfParse;
try {
  pdfParse = require('pdf-parse');
} catch {
  pdfParse = null;
}

function normalizarPa(v) {
  const p = String(v ?? '').replace(/\D/g, '').slice(0, 6);
  return p.length === 6 ? p : null;
}

function paToDate(pa) {
  const y = Number(pa.slice(0, 4));
  const m = Number(pa.slice(4, 6));
  return new Date(y, m - 1, 1);
}

function addMeses(date, delta) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + delta);
  return d;
}

function dateToPa(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}${m}`;
}

function listarCompetenciasAlcance(alcance, dataInicioAtividade) {
  const hoje = new Date();
  const fim = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  let inicio;

  if (alcance === '12') {
    inicio = addMeses(fim, -11);
  } else if (alcance === '24') {
    inicio = addMeses(fim, -23);
  } else {
    inicio = new Date(2018, 0, 1);
    if (dataInicioAtividade) {
      const d = new Date(dataInicioAtividade);
      if (!Number.isNaN(d.getTime()) && d > inicio) inicio = new Date(d.getFullYear(), d.getMonth(), 1);
    }
  }

  const lista = [];
  for (let cur = new Date(inicio); cur <= fim; cur = addMeses(cur, 1)) {
    lista.push(dateToPa(cur));
  }
  return lista;
}

function anosParaCompetencias(competencias) {
  return [...new Set(competencias.map((c) => c.slice(0, 4)))].sort();
}

async function competenciaTemNotasReais(empresaId, competencia) {
  const r = await pool.query(
    `SELECT COUNT(*)::int AS qtd
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1
       AND competencia = $2
       AND origem IN ('xml', 'manual')
       AND COALESCE(situacao, 'ativa') = 'ativa'`,
    [empresaId, competencia]
  );
  return (r.rows[0]?.qtd || 0) > 0;
}

async function parsePdfBase64Receita(pdfBase64) {
  if (!pdfParse || !pdfBase64) return null;
  try {
    const buf = Buffer.from(String(pdfBase64), 'base64');
    const parsed = await pdfParse(buf);
    return parseReceitaFromPgdasText(parsed.text || '');
  } catch (err) {
    logger.warn('PGDAS_PDF_PARSE', err.message);
    return null;
  }
}

async function buscarReceitaPeriodo(cnpj, periodo, periodoRaw) {
  const doIndice = extrairReceitaPeriodoIndice(periodoRaw);
  if (doIndice?.receitaTotal > 0) return doIndice;

  try {
    const docs = await integraContador.consultarUltimaDeclaracaoReciboPgdas(cnpj, periodo);
    const interno = Number(docs.receitaPaCompetenciaInterno || 0);
    const externo = Number(docs.receitaPaCompetenciaExterno || 0);
    if (interno + externo > 0) {
      return {
        receitaInterno: interno,
        receitaExterno: externo,
        receitaTotal: interno + externo,
        fonte: 'serpro_json',
      };
    }
    const bruta = Number(docs.receitaBruta || 0);
    if (bruta > 0) {
      return {
        receitaInterno: bruta,
        receitaExterno: 0,
        receitaTotal: bruta,
        fonte: 'serpro_json',
      };
    }
    const pdf = docs.declaracao?.pdf || docs.declaracao;
    if (typeof pdf === 'string' && pdf.length > 100) {
      const parsed = await parsePdfBase64Receita(pdf);
      if (parsed?.receitaTotal > 0) return parsed;
    }
  } catch (err) {
    logger.warn('PGDAS_SYNC_DOCS', `${periodo}: ${err.message}`);
  }

  return null;
}

function indexarPeriodosDeclaracao(dadosPorAno) {
  const mapa = new Map();
  for (const { ano, dados } of dadosPorAno) {
    const lista =
      dados?.periodos ||
      dados?.declaracoes ||
      dados?.listaPeriodos ||
      (Array.isArray(dados) ? dados : []);
    if (!Array.isArray(lista)) continue;
    lista.forEach((p) => {
      const pa = normalizarPa(p.periodoApuracao ?? p.pa ?? p.periodo ?? p.competencia);
      if (pa) mapa.set(pa, { ...p, anoCalendario: ano });
    });
  }
  return mapa;
}

async function upsertNotaPgdas(userId, empresaId, item) {
  const chave = `PGDAS-SERPRO-${item.competencia}`;
  const descricao = `Receita declarada PGDAS-D — ${item.competencia.slice(4, 6)}/${item.competencia.slice(0, 4)}`;
  const dados = {
    provenienciaImportacao: { versao: 1, canal: 'pgdas', formato: 'json' },
    fonte: item.fonteReceita,
    numeroDeclaracao: item.numeroDeclaracao || null,
    receitaExterno: item.receitaExterno || 0,
    sincronizadoEm: new Date().toISOString(),
  };
  const enc = encryptSensitiveFields('empresa_faturamento_notas', {
    descricao_servico: sanitizeText(descricao, 4000),
    dados_parseados: JSON.stringify(dados),
  });
  enc.dados_parseados = prepareFaturamentoJsonbForDb(enc.dados_parseados);

  await pool.query(
    `DELETE FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND origem = 'pgdas' AND competencia = $2`,
    [empresaId, item.competencia]
  );

  const r = await pool.query(
    `INSERT INTO empresa_faturamento_notas (
       empresa_id, user_id, competencia, origem, situacao,
       chave_acesso, numero_nfse, descricao_servico,
       valor_servico, dados_parseados
     ) VALUES ($1,$2,$3,'pgdas','ativa',$4,$5,$6,$7,$8)
     RETURNING id, competencia, valor_servico, origem`,
    [
      empresaId,
      userId,
      item.competencia,
      chave,
      item.numeroDeclaracao ? String(item.numeroDeclaracao).slice(0, 64) : chave,
      enc.descricao_servico,
      item.receitaTotal,
      enc.dados_parseados,
    ]
  );
  return r.rows[0];
}

/**
 * @param {number} userId
 * @param {number} empresaId
 * @param {{ alcance?: '12'|'24'|'todos' }} opts
 */
async function sincronizarFaturamentoPgdas(userId, empresaId, opts = {}) {
  const alcance = opts.alcance || '12';
  if (!['12', '24', 'todos'].includes(alcance)) {
    const err = new Error('Alcance inválido. Use 12, 24 ou todos.');
    err.status = 400;
    throw err;
  }

  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) {
    const err = new Error('Empresa não encontrada.');
    err.status = 404;
    throw err;
  }

 // 1 clique em "Sincronizar PGDAS-D" = 1 sessão (1 linha por competência).
  const sessaoLogId = await abrirSessaoLogSegura({
    empresaId,
    userId,
    origem: 'pgdas',
    rotulo: `Sincronizar PGDAS-D — alcance ${alcance}`,
  });

  const competenciasAlvo = listarCompetenciasAlcance(alcance, empresa.data_inicio_atividade);
  const anos = anosParaCompetencias(competenciasAlvo);

  const dadosPorAno = [];
  for (const ano of anos) {
    try {
      const res = await integraContador.consultarDeclaracoesPgdas(empresa.cnpj, ano);
      dadosPorAno.push({ ano, dados: res.dados, mock: res.mock });
    } catch (err) {
      logger.warn('PGDAS_SYNC_ANO', `${ano}: ${err.message}`);
      dadosPorAno.push({ ano, dados: null, erro: err.message });
    }
  }

  const indicePeriodos = indexarPeriodosDeclaracao(dadosPorAno);
  const resultados = [];
  let importados = 0;
  let ignorados = 0;
  let semDeclaracao = 0;
  let semReceita = 0;
  let erros = 0;

  for (let i = 0; i < competenciasAlvo.length; i += 1) {
    const competencia = competenciasAlvo[i];
    const periodoRaw = indicePeriodos.get(competencia);

    if (await competenciaTemNotasReais(empresaId, competencia)) {
      ignorados += 1;
      resultados.push({
        competencia,
        status: 'ignorado',
        motivo: 'Competência já possui notas XML/manual — mantido faturamento operacional.',
      });
      continue;
    }

    if (!periodoRaw) {
      semDeclaracao += 1;
      resultados.push({
        competencia,
        status: 'sem_declaracao',
        motivo: 'Nenhuma declaração PGDAS encontrada no Serpro para este PA.',
      });
      continue;
    }

    const indice = integraContador.parseIndicePeriodoPgdas(periodoRaw);
    const numeroDeclaracao = indice?.numeroDeclaracao || periodoRaw.numeroDeclaracao || null;

    try {
      const receita = await buscarReceitaPeriodo(empresa.cnpj, competencia, periodoRaw);
      if (!receita || receita.receitaTotal <= 0) {
        semReceita += 1;
        resultados.push({
          competencia,
          status: 'sem_receita',
          numeroDeclaracao,
          motivo: 'Declaração encontrada, mas receita bruta não identificada (PDF/índice).',
        });
        continue;
      }

      await upsertNotaPgdas(userId, empresaId, {
        competencia,
        receitaTotal: Math.round(receita.receitaTotal * 100) / 100,
        receitaExterno: receita.receitaExterno || 0,
        fonteReceita: receita.fonte,
        numeroDeclaracao,
      });

      importados += 1;
      resultados.push({
        competencia,
        status: 'importado',
        valor: receita.receitaTotal,
        numeroDeclaracao,
        fonte: receita.fonte,
      });
    } catch (err) {
      erros += 1;
      resultados.push({
        competencia,
        status: 'erro',
        motivo: err.message || 'Falha ao importar PA.',
      });
    }
  }

 // 1 linha de log por competência, com o MESMO motivo já computado acima.
  for (const r of resultados) {
    await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
      nomeArquivo: `PGDAS ${r.competencia}`,
      docsNoArquivo: 1,
      notasGeradas: r.status === 'importado' ? 1 : 0,
      resultado: resultadoLogPorStatus(r.status),
      motivo: r.motivo || null,
      competencia: r.competencia,
      valor: r.valor != null ? r.valor : null,
    }));
  }
  await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));

  return {
    empresaId,
    cnpj: empresa.cnpj,
    razaoSocial: empresa.razao_social,
    alcance,
    competenciasAlvo: competenciasAlvo.length,
    importados,
    ignorados,
    semDeclaracao,
    semReceita,
    erros,
    mock: dadosPorAno.some((d) => d.mock),
    resultados,
    sincronizadoEm: new Date().toISOString(),
  };
}

async function removerPgdasCompetencias(empresaId, competencias, db = pool) {
  if (!competencias?.length) return 0;
  const r = await db.query(
    `DELETE FROM empresa_faturamento_notas
     WHERE empresa_id = $1
       AND origem = 'pgdas'
       AND competencia = ANY($2::text[])`,
    [empresaId, competencias]
  );
  return r.rowCount;
}

module.exports = {
  sincronizarFaturamentoPgdas,
  removerPgdasCompetencias,
  listarCompetenciasAlcance,
};
