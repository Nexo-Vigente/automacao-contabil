/**
 * Regime de apuração de receitas (Simples Nacional) — somente consulta Serpro.
 * Não altera opção (EFETUAROPCAOREGIME101 fica fora do escopo).
 */
const empresasService = require('../../services/empresas.service');
const integraContador = require('./fiscal/integra-contador.service');
const { getConfig, onlyDigits } = require('./fiscal/serpro-config');

async function assertEmpresa(userId, empresaId) {
  return empresasService.buscarPorId(empresaId, userId);
}

function assertSerproReady() {
  const cfg = getConfig();
  if (!cfg.ready && !cfg.mock) {
    const err = new Error('Integração Serpro não configurada.');
    err.status = 503;
    throw err;
  }
}

async function obterPainel(userId, empresaId, anoCalendarioParam) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  const anosResp = await integraContador.consultarAnosCalendariosRegimeApuracao(empresa.cnpj);
  const anos = anosResp.anos || [];

  let anoConsulta = onlyDigits(String(anoCalendarioParam || new Date().getFullYear())).slice(0, 4);
  if (anos.length && !anos.some((a) => String(a.anoCalendario) === anoConsulta)) {
    anoConsulta = String(anos[0].anoCalendario);
  }

  let opcao = null;
  let opcaoErro = null;
  try {
    const opResp = await integraContador.consultarOpcaoRegimeApuracao(empresa.cnpj, anoConsulta);
    opcao = opResp.opcao;
  } catch (err) {
    opcaoErro = err.message || 'Não foi possível consultar a opção vigente.';
  }

  return {
    empresaId: empresa.id,
    razaoSocial: empresa.razao_social,
    cnpj: empresa.cnpj,
    mock: !!anosResp.mock,
    anos,
    anoSelecionado: Number(anoConsulta),
    opcao,
    opcaoErro,
    somenteConsulta: true,
    avisoAlteracao:
      'A alteração do regime de apuração (competência ou caixa) só pode ser feita no portal e-CAC da Receita Federal. Este painel não envia opção ao Serpro.',
    procuracao: '00060 — Simples Nacional · Opção pelo Regime de Apuração de Receitas',
  };
}

async function consultarAno(userId, empresaId, anoCalendario) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;

  assertSerproReady();

  const ano = onlyDigits(String(anoCalendario)).slice(0, 4);
  if (ano.length !== 4) {
    const err = new Error('Ano-calendário inválido (use AAAA).');
    err.status = 400;
    throw err;
  }

  const resp = await integraContador.consultarOpcaoRegimeApuracao(empresa.cnpj, ano);
  return {
    empresaId: empresa.id,
    cnpj: empresa.cnpj,
    mock: !!resp.mock,
    somenteConsulta: true,
    ...resp.opcao,
    mensagens: resp.mensagens || [],
  };
}

module.exports = {
  obterPainel,
  consultarAno,
};
