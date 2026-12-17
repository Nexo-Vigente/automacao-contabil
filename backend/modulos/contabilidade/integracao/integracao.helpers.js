/**
 * Helpers compartilhados — motor de lançamentos (regime-agnóstico).
 */
const { pool } = require('../../../config/database');
const { competenciaFromDate, round2 } = require('../contabilidade.helpers');
const { dataIso, normalizarDatasDaLinha } = require('../data-contabil');
const { decryptFaturamentoRow } = require('../../../utils/encryptFields');
const planoContasService = require('../plano-contas.service');
const { SPED_REF } = require('../sped-referencial.constants');

function parseJsonField(val, fallback = null) {
  if (val == null) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

/** Colunas `DATE` de `empresa_faturamento_notas` — o driver devolve objeto Date. */
const DATAS_NOTA = Object.freeze(['data_emissao', 'data_competencia']);

/**
 * Porta de entrada única da nota fiscal no motor contábil: decifra os campos
 * sensíveis e converte as colunas `DATE` para texto ISO. Todo consumidor do
 * módulo (razão, subledger, estoque, calibração) deve usar isto em vez de
 * `decryptFaturamentoRow` cru — assim nenhum motor precisa adivinhar formato.
 * @param {object} raw Linha do `SELECT`
 * @returns {object}
 */
function notaDoBanco(raw) {
  return normalizarDatasDaLinha(decryptFaturamentoRow(raw), DATAS_NOTA);
}

function ultimoDiaCompetencia(comp) {
  const y = Number(comp.slice(0, 4));
  const m = Number(comp.slice(4, 6));
  return new Date(y, m, 0).toISOString().slice(0, 10);
}

function normalizarData(val, comp) {
  return dataIso(val) || ultimoDiaCompetencia(comp);
}

/** Data do fato contábil — emissão da nota; nunca data do sistema. */
function dataFromRow(row, comp) {
  return normalizarData(row.data_emissao || row.transmitido_em, comp);
}

async function resolveBancoPrincipal(empresaId, client) {
  const bancoRow = await client.query(
    `SELECT * FROM conta_bancaria
     WHERE empresa_id = $1 AND ativo = true
     ORDER BY id LIMIT 1`,
    [empresaId]
  );
  const row = bancoRow.rows[0];
  if (row?.conta_plano_id) return row.conta_plano_id;
  if (row) {
    const conta = await planoContasService.ensureContaBanco(empresaId, row, client);
    await client.query('UPDATE conta_bancaria SET conta_plano_id = $1 WHERE id = $2', [conta.id, row.id]);
    return conta.id;
  }
  const conta = await planoContasService.resolveContaPorReferencial(empresaId, SPED_REF.BANCO_MOVIMENTO, {
    slug: 'banco:principal',
    descricao: 'Conta bancária principal',
    client,
  });
  return conta.id;
}

async function mapContas(empresaId, client = pool) {
  await planoContasService.inicializarPlanoEmpresa(empresaId);
  const resolve = async (refCodigo, opts = {}) => {
    const c = await planoContasService.resolveContaPorReferencial(empresaId, refCodigo, { ...opts, client });
    return c.id;
  };
  return {
    clientes: await resolve(SPED_REF.CLIENTES, { slug: 'ativo:clientes', descricao: 'Clientes' }),
    banco: await resolveBancoPrincipal(empresaId, client),
    receitaServicos: await resolve(SPED_REF.RECEITA_SERVICOS, { slug: 'rec:servicos:geral', descricao: 'Receita de serviços' }),
    receitaMercadorias: await resolve(SPED_REF.RECEITA_MERCADORIAS, { slug: 'rec:mercadorias:geral', descricao: 'Receita de mercadorias' }),
    fornecedores: await resolve(SPED_REF.FORNECEDORES, { slug: 'passivo:fornecedores', descricao: 'Fornecedores' }),
    estoqueMercadorias: await resolve(SPED_REF.ESTOQUE_MERCADORIAS, { slug: 'ativo:estoque-mercadorias', descricao: 'Estoque de mercadorias para revenda' }),
    cmv: await resolve(SPED_REF.CMV, { slug: 'custo:cmv', descricao: 'Custo das mercadorias vendidas' }),
    servicosTerceirosPj: await resolve(SPED_REF.DESP_SERVICOS_PJ, { slug: 'despesa:servicos-terceiros-pj', descricao: 'Serviços de terceiros — pessoa jurídica' }),
    deducaoIss: await resolve(SPED_REF.DED_ISS, { slug: 'ded:iss', descricao: '(-) ISS' }),
    deducaoPis: await resolve(SPED_REF.DED_PIS, { slug: 'ded:pis', descricao: '(-) PIS' }),
    deducaoCofins: await resolve(SPED_REF.DED_COFINS, { slug: 'ded:cofins', descricao: '(-) COFINS' }),
    deducaoDas: await resolve(SPED_REF.DED_DAS, { slug: 'ded:das', descricao: '(-) DAS sobre faturamento' }),
    provisaoIrpj: await resolve(SPED_REF.PROVISAO_IRPJ, { slug: 'prov:irpj', descricao: 'Provisão IRPJ' }),
    provisaoCsll: await resolve(SPED_REF.PROVISAO_CSLL, { slug: 'prov:csll', descricao: 'Provisão CSLL' }),
    dasRecolher: await resolve(SPED_REF.DAS_RECOLHER || SPED_REF.TRIBUTOS_FEDERAIS, { slug: 'passivo:das', descricao: 'DAS a recolher' }),
    irpjRecolher: await resolve(SPED_REF.TRIBUTOS_FEDERAIS, { slug: 'passivo:irpj-csll', descricao: 'IRPJ/CSLL a recolher' }),
    csllRecolher: await resolve(SPED_REF.TRIBUTOS_FEDERAIS, { slug: 'passivo:csll', descricao: 'CSLL a recolher' }),
    irpjLpRecolher: await resolve(SPED_REF.TRIBUTOS_FEDERAIS, { slug: 'passivo:irpj', descricao: 'IRPJ a recolher' }),
    pisCofinsRecolher: await resolve(SPED_REF.TRIBUTOS_FEDERAIS, { slug: 'passivo:pis-cofins', descricao: 'PIS/COFINS a recolher' }),
    issRecolher: await resolve(SPED_REF.TRIBUTOS_MUNICIPAIS, { slug: 'passivo:iss', descricao: 'ISS a recolher' }),
    salariosPagar: await resolve(SPED_REF.SALARIOS_PAGAR, { slug: 'passivo:salarios', descricao: 'Salários a pagar' }),
    prolaborePagar: await resolve(SPED_REF.PROLABORE_PAGAR, { slug: 'passivo:prolabore', descricao: 'Pró-labore a pagar' }),
    inssRecolher: await resolve(SPED_REF.INSS_RECOLHER, { slug: 'passivo:inss', descricao: 'INSS a recolher' }),
    inssPatronal: await resolve(SPED_REF.DESP_PESSOAL, { slug: 'despesa:inss-patronal', descricao: 'INSS patronal — contribuintes individuais' }),
    despTributaria: await resolve(SPED_REF.DESP_TRIBUTARIAS, { slug: 'despesa:tributaria', descricao: 'Despesas tributárias' }),
    prolabore: await resolve(SPED_REF.PROLABORE, { slug: 'despesa:prolabore', descricao: 'Pró-labore' }),
    socios: await resolve(SPED_REF.SOCIOS_CC, { slug: 'socio:cc', descricao: 'Sócios – conta corrente' }),
  };
}

function partidasProvisaoDas(contas, valor) {
  const v = round2(valor);
  return [
    { contaId: contas.deducaoDas, debito: v, credito: 0 },
    { contaId: contas.dasRecolher, debito: 0, credito: v },
  ];
}

function partidasProvisaoProlabore(contas, valorBruto, inssRetido = 0) {
  const bruto = round2(valorBruto);
  const inss = round2(inssRetido);
  const liquido = round2(bruto - inss);
  if (bruto <= 0 || inss < 0 || liquido < 0) {
    throw new Error('Valores inválidos para provisão de pró-labore.');
  }
  return [
    { contaId: contas.prolabore, debito: bruto, credito: 0 },
    ...(liquido > 0 ? [{ contaId: contas.prolaborePagar, debito: 0, credito: liquido }] : []),
    ...(inss > 0 ? [{ contaId: contas.inssRecolher, debito: 0, credito: inss }] : []),
  ];
}

function somarImportacaoAno(porMes, campo) {
  return (porMes || []).reduce((acc, m) => acc + Number(m?.[campo] || 0), 0);
}

async function importarPeriodo(fn, userId, empresaId, ano, mes) {
  if (mes === 'todos') {
    const porMes = [];
    for (let m = 1; m <= 12; m += 1) {
      porMes.push(await fn(userId, empresaId, ano, m));
    }
    return {
      periodo: 'ano',
      ano: Number(ano),
      porMes,
      gerados: somarImportacaoAno(porMes, 'gerados'),
      substituidos: somarImportacaoAno(porMes, 'substituidos'),
      estornados: somarImportacaoAno(porMes, 'estornados'),
      lancamentosReceita: somarImportacaoAno(porMes, 'lancamentosReceita'),
      lancamentosEntrada: somarImportacaoAno(porMes, 'lancamentosEntrada'),
      ignorados: somarImportacaoAno(porMes, 'ignorados'),
      corrigidos: somarImportacaoAno(porMes, 'corrigidos'),
      registros: somarImportacaoAno(porMes, 'registros'),
      notas: somarImportacaoAno(porMes, 'notas'),
      notasCanonicas: somarImportacaoAno(porMes, 'notasCanonicas'),
      valorDocumentos: somarImportacaoAno(porMes, 'valorDocumentos'),
      valorDocumentado: somarImportacaoAno(porMes, 'valorDocumentado'),
      valor: somarImportacaoAno(porMes, 'valor'),
      dasEstimado: somarImportacaoAno(porMes, 'dasEstimado'),
      documentosConsiderados: somarImportacaoAno(porMes, 'documentosConsiderados'),
      documentosBaseRbt12: somarImportacaoAno(porMes, 'documentosBaseRbt12'),
      duplicidadesContidas: somarImportacaoAno(porMes, 'duplicidadesContidas'),
      duplicidadesBaseRbt12: somarImportacaoAno(porMes, 'duplicidadesBaseRbt12'),
      documentosValidos: somarImportacaoAno(porMes, 'documentosValidos'),
      duplicadosDocumento: somarImportacaoAno(porMes, 'duplicadosDocumento'),
      semDocumentoConfiavel: somarImportacaoAno(porMes, 'semDocumentoConfiavel'),
    };
  }
  return fn(userId, empresaId, ano, mes);
}

module.exports = {
  parseJsonField,
  notaDoBanco,
  ultimoDiaCompetencia,
  normalizarData,
  dataFromRow,
  mapContas,
  partidasProvisaoDas,
  partidasProvisaoProlabore,
  somarImportacaoAno,
  importarPeriodo,
};
