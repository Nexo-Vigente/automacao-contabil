/**
 * Pipeline de Execução Mensal — classifica empresas nas colunas
 * FATURAMENTO → APURAÇÃO → ENTREGAS → CONCLUÍDO
 * a partir do status da auditoria fiscal (SN, LP, MEI).
 *
 * Fluxo real (confirmado no banco):
 *
 *  ┌─ FATURAMENTO ──────────────────────────────────────────────┐
 *  │  SN/LP: empresa_faturamento_importacao não tem registro    │
 *  │         do mês (XML/TXT não importado, mesmo que zerado).  │
 *  │  MEI:   pula esta etapa (não importa faturamento).         │
 *  └────────────────────────────────────────────────────────────-┘
 *  ┌─ APURAÇÃO ─────────────────────────────────────────────────┐
 *  │  SN: empresa_pgdas_transmissao sem registro (PGDAS-D não  │
 *  │      declarado/transmitido via Serpro).                     │
 *  │  LP: empresa_apuracao_lp sem transmitido_em (MIT não       │
 *  │      transmitido).                                          │
 *  │  MEI: guia DAS não gerada.                                 │
 *  └────────────────────────────────────────────────────────────-┘
 *  ┌─ ENTREGAS ─────────────────────────────────────────────────┐
 *  │  Apuração ok, mas faltam comprovantes em                   │
 *  │  empresa_obrigacao_entrega (e-Social, DCTFWeb, ISS, EFD,   │
 *  │  parcelamento, DAS guia etc.).                              │
 *  └────────────────────────────────────────────────────────────-┘
 *  ┌─ CONCLUÍDO ────────────────────────────────────────────────┐
 *  │  podeFechar === true (auditoria completa, tudo ok).        │
 *  └────────────────────────────────────────────────────────────-┘
 */
const empresasService = require('../../services/empresas.service');
const snEntrega = require('./sn-entrega.service');
const lpEntrega = require('./lp-entrega.service');
const meiEntrega = require('./mei-entrega.service');
const fatImportacao = require('../financeiro/faturamento-importacao.service');
const { isLucroPresumido, isSimplesNacional, isMei } = require('../../utils/regimeTributario');
const { isEmpresaSandbox } = require('../../utils/empresa-sandbox');

const COLUNAS = ['faturamento', 'apuracao', 'entregas', 'concluido'];

function competencia(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

/**
 * Tipos de documentos que pertencem à etapa de APURAÇÃO.
 * Se algum destes estiver pendente, a empresa ainda está em apuração.
 * Todos os outros tipos são ENTREGAS (comprovantes).
 */
const TIPOS_APURACAO = new Set([
  'pgdas_recibo',       // SN — recibo do PGDAS-D
  'pgdas_declaracao',   // SN — declaração do PGDAS-D
  'mit',                // LP — recibo do MIT
  'das_guia',           // SN/MEI — guia DAS
]);

/**
 * Classifica uma empresa na coluna correta do pipeline.
 *
 * @param {Object} auditoria - resposta de statusAuditoria* do regime
 * @param {boolean} fatOk - se o faturamento do mês foi importado (tabela empresa_faturamento_importacao)
 * @param {string} regime - regime_tributario
 * @returns {{ coluna: string, pendentes: string[], documentos: Object[] }}
 */
function classificar(auditoria, fatOk, regime) {
  if (!auditoria) {
    return { coluna: 'faturamento', pendentes: ['Auditoria indisponível'], documentos: [] };
  }

  // Tudo ok → concluído
  if (auditoria.podeFechar) {
    return { coluna: 'concluido', pendentes: [], documentos: auditoria.documentos || [] };
  }

  const docs = (auditoria.documentos || []).filter((d) => d.aplica);
  const pendentes = docs.filter((d) => !d.ok).map((d) => d.label || d.tipo);

  // SN e LP: sem faturamento importado → coluna FATURAMENTO
  if (!isMei(regime) && !fatOk) {
    return {
      coluna: 'faturamento',
      pendentes: ['Faturamento não importado', ...pendentes],
      documentos: docs,
    };
  }

  // SN: PGDAS não transmitido → coluna APURAÇÃO
  // LP: MIT não transmitido → coluna APURAÇÃO
  // MEI: guia DAS não gerada → coluna APURAÇÃO
  const apuracaoPendente = docs.some((d) => TIPOS_APURACAO.has(d.tipo) && !d.ok);
  if (apuracaoPendente) {
    return { coluna: 'apuracao', pendentes, documentos: docs };
  }

  // Apuração ok, sobram comprovantes → coluna ENTREGAS
  return { coluna: 'entregas', pendentes, documentos: docs };
}

/**
 * Busca o status de auditoria conforme o regime da empresa.
 */
async function auditoriaPorRegime(userId, empresa, ano, mes) {
  const regime = empresa.regime_tributario;
  try {
    if (isMei(regime)) {
      return await meiEntrega.statusAuditoria(userId, empresa.id, ano, mes);
    }
    if (isSimplesNacional(regime)) {
      return await snEntrega.statusAuditoria(userId, empresa.id, ano, mes);
    }
    if (isLucroPresumido(regime)) {
      return await lpEntrega.statusAuditoria(userId, empresa.id, ano, mes);
    }
  } catch (_) {
    return null;
  }
  return null;
}

/**
 * Ponto de entrada: retorna as 4 colunas do pipeline com dados reais.
 */
async function statusPipeline(userId, ano, mes) {
  const comp = competencia(ano, mes);
  if (!comp) {
    const err = new Error('Competência inválida.');
    err.status = 400;
    throw err;
  }

  const empresas = await empresasService.listarFiscais(userId);
  // Sem sandbox: MOCK SN/LP não entram no Pipeline operacional.
  const fiscais = empresas.filter((e) => {
    if (isEmpresaSandbox(e)) return false;
    const r = e.regime_tributario;
    return isSimplesNacional(r) || isLucroPresumido(r) || isMei(r);
  });

  const resultado = {
    faturamento: [],
    apuracao: [],
    entregas: [],
    concluido: [],
  };

  const promises = fiscais.map(async (emp) => {
    const regime = emp.regime_tributario;

    // SN e LP precisam de faturamento importado; MEI não
    const checaFat = !isMei(regime);

    const [aud, fatOk] = await Promise.all([
      auditoriaPorRegime(userId, emp, ano, mes),
      checaFat
        ? fatImportacao.importacaoConfirmada(emp.id, comp)
        : Promise.resolve(true),
    ]);

    const { coluna, pendentes, documentos } = classificar(aud, fatOk, regime);
    return {
      coluna,
      empresa: {
        id: emp.id,
        cnpj: emp.cnpj,
        razaoSocial: emp.razao_social,
        nomeFantasia: emp.nome_fantasia,
        regime,
        pendentes,
        totalDocs: documentos.filter((d) => d.aplica).length,
        docsOk: documentos.filter((d) => d.aplica && d.ok).length,
      },
    };
  });

  const resolvidos = await Promise.allSettled(promises);
  for (const r of resolvidos) {
    if (r.status === 'fulfilled' && r.value) {
      resultado[r.value.coluna].push(r.value.empresa);
    }
  }

  for (const col of COLUNAS) {
    resultado[col].sort((a, b) => (a.razaoSocial || '').localeCompare(b.razaoSocial || ''));
  }

  return { competencia: comp, colunas: resultado };
}

module.exports = { statusPipeline, COLUNAS };
