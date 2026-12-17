/**
 * EFD-Contribuições — Lucro Presumido cumulativo (serviços).
 */
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const apuracaoLpService = require('./apuracao-lp.service');
const { isLucroPresumido } = require('../../utils/regimeTributario');
const { buildEfdContribuicoesLp, validarConferenciaMit } = require('../../utils/efdContribuicoesLp');

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || !m || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

async function listarNotasMes(empresaId, competencia) {
  const r = await pool.query(
    `SELECT id, competencia, situacao, numero_nfse, chave_acesso, data_emissao, data_competencia,
            tomador_doc, tomador_nome, descricao_servico, valor_servico
     FROM empresa_faturamento_notas
     WHERE empresa_id = $1 AND competencia = $2 AND situacao = 'ativa'
       AND COALESCE(apenas_contabil, false) = false
     ORDER BY data_emissao, id`,
    [empresaId, competencia]
  );
  return r.rows.map((row) => ({
    id: row.id,
    competencia: row.competencia,
    situacao: row.situacao,
    numeroNfse: row.numero_nfse,
    chaveAcesso: row.chave_acesso,
    dataEmissao: row.data_emissao,
    dataCompetencia: row.data_competencia,
    tomadorDoc: row.tomador_doc,
    tomadorNome: row.tomador_nome,
    descricaoServico: row.descricao_servico,
    valorServico: Number(row.valor_servico) || 0,
  }));
}

async function gerarEfd(userId, empresaId, ano, mes) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  if (!isLucroPresumido(empresa.regime_tributario)) {
    const err = new Error('EFD-Contribuições LP: empresa não está no Lucro Presumido.');
    err.status = 400;
    throw err;
  }

  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Ano/mês inválidos.');
    err.status = 400;
    throw err;
  }

  let apuracao = await apuracaoLpService.buscarSalva(userId, empresaId, ano, mes);
  if (!apuracao) {
    apuracao = await apuracaoLpService.apurar(userId, empresaId, ano, mes);
  }

  const notas = await listarNotasMes(empresaId, competencia);
  const {
    resolverContadorParaEfd,
    montarContadorEfdDaMarca,
  } = require('../cps/contador-escritorio.service');
  const contador = await resolverContadorParaEfd();
  const contadorOverride = montarContadorEfdDaMarca(contador, empresa);
  const efd = buildEfdContribuicoesLp({
    empresa,
    ano: Number(ano),
    mes: Number(mes),
    notas,
    totais: {
      receita: apuracao.receita?.mes || 0,
      pis: apuracao.impostos?.pis?.valor || 0,
      cofins: apuracao.impostos?.cofins?.valor || 0,
    },
    contadorOverride,
  });

  const conferencia = validarConferenciaMit(efd.totais, apuracao.impostos);

  return {
    empresa: {
      id: empresa.id,
      razaoSocial: empresa.razao_social,
      cnpj: empresa.cnpj,
      regimeTributario: empresa.regime_tributario,
    },
    competencia,
    ano: Number(ano),
    mes: Number(mes),
    apuracao: {
      receitaMes: apuracao.receita?.mes || 0,
      pis: apuracao.impostos?.pis?.valor || 0,
      cofins: apuracao.impostos?.cofins?.valor || 0,
    },
    efd: {
      conteudo: efd.conteudo,
      nomeArquivo: efd.nomeArquivo,
      semMovimento: efd.semMovimento,
      totais: efd.totais,
      versaoLeiaute: efd.versaoLeiaute,
    },
    conferencia,
    observacao: efd.semMovimento
      ? 'Sem movimento — registro 0120 (motivo 04). Jan–nov sem receita: entrega dispensada (IN 1.252); se transmitir mesmo assim, valide no PVA.'
      : 'Importe o TXT no Programa Validador (PVA) EFD-Contribuições, valide e transmita ao SPED.',
  };
}

module.exports = {
  gerarEfd,
};
