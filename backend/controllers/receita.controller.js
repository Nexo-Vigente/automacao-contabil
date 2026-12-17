/**
 * Controller: rotas da Receita Federal (consulta CNPJ).
 */
const receitaService = require('../services/receita.service');
const receitaPdfService = require('../modulos/financeiro/receita-pdf.service');
const { validarPdf } = require('../nucleo/seguranca/arquivo-seguro');
const logger = require('../utils/logger');

const LINE = logger.LINE_THICK;

/**
 * Formata dados do CNPJ em linhas para o log (sem JSON bruto).
 */
function formatarDadosCnpjParaLog(data) {
  if (!data) return ['  (sem dados)'];
  const linhas = [];
  linhas.push(`  CNPJ: ${data.cnpj || '—'}`);
  linhas.push(`  Razão Social: ${data.razao_social || '—'}`);
  linhas.push(`  Nome Fantasia: ${data.nome_fantasia || '—'}`);
  linhas.push(`  Porte: ${data.porte || '—'}`);
  linhas.push(`  Município/UF: ${data.municipio || '—'} / ${data.uf || '—'}`);
  linhas.push(`  Situação: ${data.descricao_situacao_cadastral || data.situacao_cadastral || '—'}`);
  linhas.push(`  CNAE Fiscal: ${data.cnae_fiscal || '—'} - ${(data.cnae_fiscal_descricao || '').substring(0, 50)}${(data.cnae_fiscal_descricao || '').length > 50 ? '...' : ''}`);
  linhas.push(`  Regime: ${Array.isArray(data.regime_tributario) ? data.regime_tributario.join(', ') || '—' : data.regime_tributario || '—'}`);
  linhas.push(`  Opção Simples: ${data.opcao_pelo_simples != null ? data.opcao_pelo_simples : '—'}`);
  linhas.push(`  Opção MEI: ${data.opcao_pelo_mei != null ? data.opcao_pelo_mei : '—'}`);
  linhas.push(`  Data Início: ${data.data_inicio_atividade || '—'}`);
  linhas.push(`  Natureza Jurídica: ${data.natureza_juridica || '—'}`);
  linhas.push(`  Capital Social: ${data.capital_social != null ? data.capital_social : '—'}`);
  if (data.qsa && data.qsa.length > 0) {
    linhas.push(`  QSA: ${data.qsa.length} sócio(s)`);
    data.qsa.slice(0, 3).forEach((s, i) => {
      linhas.push(`    ${i + 1}. ${s.nome_socio || '—'} (${s.qualificacao_socio || '—'})`);
    });
    if (data.qsa.length > 3) linhas.push(`    ... e mais ${data.qsa.length - 3}`);
  }
  if (data.cnaes_secundarios && data.cnaes_secundarios.length > 0) {
    linhas.push(`  CNAEs Secundários: ${data.cnaes_secundarios.length}`);
  }
  return linhas;
}

/**
 * GET /api/receita/cnpj/:cnpj
 * Retorna dados cadastrais da empresa na Receita Federal.
 */
async function consultarCnpj(req, res) {
  const cnpj = (req.params.cnpj || '').replace(/\D/g, '');

  if (cnpj.length !== 14) {
    logger.request(req, 'RECEITA_CNPJ', ['❌ CNPJ inválido (não tem 14 dígitos)', `  CNPJ informado: ${cnpj || '(vazio)'}`]);
    return res.status(400).json({ error: 'CNPJ deve ter 14 dígitos.' });
  }

  const fonte = receitaService.normalizarFonte(req.query?.fonte || req.query?.fonte_cnpj);

  try {
    const data = await receitaService.consultarCnpj(cnpj, { fonte });

    const logLines = [
      `🔍 CNPJ pesquisado: ${cnpj}`,
      `📡 Fonte: ${fonte}`,
      LINE,
      `📋 Dados retornados:`,
      ...formatarDadosCnpjParaLog(data),
    ];
    logger.request(req, 'RECEITA_CNPJ', logLines);

    return res.json(data);
  } catch (err) {
    logger.request(req, 'RECEITA_CNPJ_ERRO', [
      `🔍 CNPJ: ${cnpj}`,
      `📡 Fonte: ${fonte}`,
      `❌ Erro: ${err.message}`,
    ]);
    const status = err.status || 500;
    const message = err.message || 'Erro ao consultar Receita Federal.';
    return res.status(status).json({ error: message, detail: err.detail });
  }
}

/**
 * POST /api/receita/cnpj-pdf  (JSON: { arquivoBase64, nome })
 * Empresa recém-aberta que ainda não aparece na consulta: sobe o Comprovante de Inscrição.
 */
async function consultarCnpjPdf(req, res) {
  const b64 = req.body && req.body.arquivoBase64;
  if (!b64 || typeof b64 !== 'string') {
    return res.status(400).json({ error: 'Envie o PDF do comprovante (arquivoBase64).' });
  }
  let buffer;
  try {
    buffer = Buffer.from(b64.replace(/^data:[^,]*,/, ''), 'base64');
  } catch (_) {
    return res.status(400).json({ error: 'Arquivo inválido.' });
  }
  try {
    validarPdf(buffer);
    const data = await receitaPdfService.extrair(buffer, { slug: req.tenant && req.tenant.slug });

    logger.request(req, 'RECEITA_CNPJ_PDF', [
      `📄 Comprovante (PDF ${Math.round(buffer.length / 1024)}KB): ${(req.body.nome || '—').toString().slice(0, 80)}`,
      LINE,
      '📋 Extraído:',
      ...formatarDadosCnpjParaLog(data),
    ]);
    return res.json(data);
  } catch (err) {
    logger.request(req, 'RECEITA_CNPJ_PDF_ERRO', [`❌ ${err.message}`]);
    return res.status(err.status || 500).json({ error: err.message || 'Não consegui ler o PDF.' });
  }
}

module.exports = {
  consultarCnpj,
  consultarCnpjPdf,
};
