'use strict';

const { decryptFaturamentoRows } = require('../../../utils/encryptFields');
const { extrairItensCfopDoXml } = require('../../../utils/nfeMercadoriaXmlParse');
const { extrairItensCfopCfe } = require('../../../utils/cfeSatXmlParse');
const { normalizarDocumento } = require('./normalizar-documento');

async function enriquecerComponentesHistoricos(ctx, rows) {
  const preliminares = rows.map(normalizarDocumento);
  const ids = preliminares.filter((doc, indice) =>
    ['nfe', 'nfce', 'sat'].includes(doc.tipo) && rows[indice].tem_xml
    && (!doc.itens.length
      || doc.itens.some((item) => !item.csosn && !item.cstIcms)
      || doc.itens.every((item) => Object.values(item.componentesFinanceiros)
        .every((valor) => valor === 0))))
    .map((doc) => Number(doc.id)).filter(Number.isSafeInteger);
  if (!ids.length) return rows;

  const porId = new Map(rows.map((row) => [Number(row.id), row]));
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200);
    const resultado = await ctx.dbPool.query(
      'SELECT id, xml_conteudo FROM empresa_faturamento_notas WHERE empresa_id=$1 AND id=ANY($2::bigint[])',
      [ctx.empresaId, lote]
    );
    for (const xmlRow of decryptFaturamentoRows(resultado.rows || [])) {
      const row = porId.get(Number(xmlRow.id));
      const itens = row?.origem === 'sat'
        ? extrairItensCfopCfe(xmlRow.xml_conteudo)
        : extrairItensCfopDoXml(xmlRow.xml_conteudo);
      if (!row || !itens.length) continue;
      row.dados_parseados = { ...(row.dados_parseados || {}), itens };
      row.evidencia_componentes = 'xml_historico_reprocessado';
    }
  }
  return rows;
}

function exigirContexto({ dbPool, empresaId, tenantSlug, competencias } = {}) {
  if (!dbPool || typeof dbPool.query !== 'function') throw new Error('CAMADA_FISCAL_V3_POOL_AUSENTE');
  const id = Number(empresaId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('CAMADA_FISCAL_V3_EMPRESA_ID_INVALIDO');
  const tenant = String(tenantSlug || '').trim().toLowerCase();
  if (!tenant) throw new Error('CAMADA_FISCAL_V3_TENANT_AUSENTE');
  const comps = [...new Set((competencias || [])
    .map((v) => String(v == null ? '' : v).replace(/\D/g, ''))
    .filter((v) => /^\d{6}$/.test(v)))];
  if (!comps.length) throw new Error('CAMADA_FISCAL_V3_COMPETENCIAS_AUSENTES');
  return { dbPool, empresaId: id, tenantSlug: tenant, competencias: comps };
}

async function carregarDocumentos(opcoes = {}) {
  const ctx = exigirContexto(opcoes);
  const resultado = await ctx.dbPool.query(
    `SELECT id, empresa_id, competencia, origem, situacao, sentido, impacta_faturamento,
            numero_nfse, chave_acesso, data_emissao,
            tomador_doc, tomador_nome,
            descricao_servico, valor_servico, valor_receita,
            valor_iss, aliquota_iss, codigo_servico, dados_parseados,
            (xml_conteudo IS NOT NULL AND BTRIM(xml_conteudo::text) <> '') AS tem_xml
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1
        AND competencia = ANY($2::text[])
        AND situacao IS DISTINCT FROM 'cancelada'
        AND COALESCE(apenas_contabil, false) = false
      ORDER BY competencia, id`,
    [ctx.empresaId, ctx.competencias]
  );
  const rows = await enriquecerComponentesHistoricos(
    ctx, decryptFaturamentoRows(resultado.rows || [])
  );
  return Object.freeze({
    tenantSlug: ctx.tenantSlug,
    empresaId: ctx.empresaId,
    competencias: Object.freeze(ctx.competencias),
    documentos: Object.freeze(rows.map(normalizarDocumento)),
  });
}

module.exports = { carregarDocumentos, exigirContexto, enriquecerComponentesHistoricos };
