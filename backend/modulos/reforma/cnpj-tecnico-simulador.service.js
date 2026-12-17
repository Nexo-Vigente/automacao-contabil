'use strict';

const path = require('path');
const reforma = require('./reforma-simulacao.service');
const lucroPresumido = require('./lucro-presumido-v3/calculadora');

const DATA = path.join(__dirname, '..', '..', 'data', 'cnpj_tecnico');
const MEI = require(path.join(DATA, 'catalogo_mei.json'));
const NBS = require(path.join(DATA, 'catalogo_nbs.json'));
const CNAE = require(path.join(DATA, 'catalogo_cnae.json'));
const PARAMS = require(path.join(DATA, 'parametros.json'));

const meiPorId = new Map(MEI.ocupacoes.map((x) => [x.id, x]));
const nbsPorCodigo = new Map(NBS.itens.map((x) => [x.codigo, x]));

function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function centavos(n) { return Math.round((Number(n) || 0) * 100); }
function reais(n) { return round2((Number(n) || 0) / 100); }

function fatorTratamento(dados, nbs) {
  if (dados.profissao_regulamentada_id
    && PARAMS.profissoes_regulamentadas_reducao_30_art_127.includes(dados.profissao_regulamentada_id)) {
    return { fator: 0.7, origem: 'LC 214/2025, art. 127 — redução de 30%' };
  }
  const regra = nbs?.tratamento_lc214?.redutor || 'regra_geral';
  const reducao = Number(String(regra).match(/\d+/)?.[0] || 0);
  return { fator: reducao ? (100 - reducao) / 100 : 1, origem: reducao
    ? `Catálogo NBS — redução de ${reducao}%` : 'Regra geral do catálogo NBS' };
}

function calcularIrpf(dados, inss) {
  const p = PARAMS.irpf_mensal_2026;
  const rendimento = (dados.receita_mensal || 0) + (dados.outras_rendas_mensais || 0);
  const deducoesLegais = (dados.despesas_mensais || 0) + inss + ((dados.dependentes || 0) * p.deducao_dependente);
  const deducao = Math.max(deducoesLegais, p.desconto_simplificado_limite);
  const base = Math.max(0, rendimento - deducao);
  const faixa = p.faixas.find((x) => x.ate == null || base <= x.ate) || p.faixas[p.faixas.length - 1];
  const impostoTabela = Math.max(0, (base * faixa.aliquota / 100) - faixa.deducao);
  let reducao = 0;
  if (rendimento <= p.reducao.isento_ate) reducao = impostoTabela;
  else if (rendimento <= p.reducao.decrescente_ate) reducao = Math.max(0, p.reducao.formula_a - (p.reducao.formula_b * rendimento));
  return { valor: round2(Math.max(0, impostoTabela - reducao)), base: round2(base), deducao: round2(deducao), aliquota: faixa.aliquota };
}

function calcularInss(dados) {
  const p = PARAMS.inss_contribuinte_individual_2026;
  if (dados.contribui_inss === 'simplificado') return round2(p.salario_minimo * p.plano_simplificado_percentual / 100);
  if (dados.contribui_inss === 'normal') {
    const base = Math.min(p.teto, Math.max(p.salario_minimo, dados.inss_base_mensal || dados.receita_mensal || p.salario_minimo));
    return round2(base * p.plano_normal_percentual / 100);
  }
  return 0;
}

function card(id, nome, elegivel, mensal, detalhes, avisos = []) {
  const valor = Number.isFinite(mensal) ? round2(mensal) : null;
  return { id, nome, elegivel, total_mensal: valor, total_anual: valor == null ? null : round2(valor * 12), detalhes, avisos };
}

function simular(dados) {
  const receita = Number(dados.receita_mensal) || 0;
  if (!(receita > 0)) throw Object.assign(new Error('Informe a receita mensal para simular.'), { status: 400 });
  const ano = Number(dados.ano_simulacao) || 2027;
  const ocupacao = meiPorId.get(dados.mei_ocupacao_id) || null;
  const nbs = nbsPorCodigo.get(dados.nbs_codigo) || null;
  const tratamento = fatorTratamento(dados, nbs);
  const aliquotas = reforma.aliquotasIbsCbsPorAno({ fatorAliquota: tratamento.fator });
  const aliquotaAno = aliquotas.find((x) => x.ano === ano) || aliquotas[0];

  const limiteMeiAno = PARAMS.limites_receita_anual.mei[String(Math.min(2028, ano))];
  const receitaAnual = receita * 12;
  const meiElegivel = Boolean(ocupacao) && receitaAnual <= limiteMeiAno;
  const meiP = PARAMS.mei_das_2026;
  const meiMensal = (meiP.salario_minimo * meiP.inss_percentual / 100)
    + (ocupacao?.iss ? meiP.iss_fixo : 0) + (ocupacao?.icms ? meiP.icms_fixo : 0);
  const cMei = card('mei', 'MEI', meiElegivel, meiElegivel ? meiMensal : null, {
    das: round2(meiMensal), ocupacao: ocupacao?.ocupacao || null, limite_receita_anual: limiteMeiAno,
  }, [
    ...(!ocupacao ? ['Selecione uma ocupação exata do Anexo XI para confirmar a permissão.'] : []),
    ...(receitaAnual > limiteMeiAno ? [`Receita anual projetada acima do limite de R$ ${limiteMeiAno.toLocaleString('pt-BR')}.`] : []),
    'DAS estimado com salário mínimo e valores fixos vigentes em 2026; atualizar quando a tabela do ano estiver publicada.',
  ]);

  const inss = calcularInss(dados);
  const irpf = calcularIrpf(dados, inss);
  const baseConsumo = Math.max(0, receita - (Number(dados.despesas_creditaveis_mensais) || 0));
  const ibsCbs = round2(baseConsumo * (aliquotaAno?.ratePct || 0) / 100);
  const cTecnico = card('cnpj_tecnico', 'CNPJ Técnico', true, ibsCbs + irpf.valor + inss, {
    ibs_cbs: ibsCbs, aliquota_ibs_cbs: aliquotaAno?.ratePct || 0, base_consumo: round2(baseConsumo),
    irpf: irpf.valor, base_irpf: irpf.base, inss, tratamento: tratamento.origem,
  }, [
    'O CNPJ é cadastral: a tributação continua sendo da pessoa física.',
    'IRPF e INSS usam parâmetros oficiais de 2026 até a publicação das tabelas do ano simulado.',
    'ISS municipal não foi somado ao CNPJ Técnico: confirme a incidência e a transição no município.',
  ]);

  const anexoInformado = dados.anexo_simples || 'III';
  const fatorRAplicado = anexoInformado === 'V' && Number(dados.percentual_folha) >= 28;
  const anexo = fatorRAplicado ? 'III' : anexoInformado;
  const simples = reforma.aliquotaEfetivaSimples(receitaAnual, anexo);
  const dasMensal = round2(receita * simples.aliquotaEfetiva / 100);
  const cSimples = card('simples', 'Simples Nacional', receitaAnual <= 4800000, dasMensal, {
    anexo, anexo_informado: anexoInformado, fator_r_aplicado: fatorRAplicado,
    faixa: simples.faixa, aliquota_efetiva: simples.aliquotaEfetiva, das: dasMensal,
  }, [fatorRAplicado
    ? 'Folha igual ou superior a 28%: atividade informada no Anexo V foi projetada no Anexo III pelo fator R.'
    : 'Anexo informado pelo usuário; a atividade deve confirmar o enquadramento.']);

  const hib = reforma.simular({
    anexo, receitaBruta12m: receitaAnual, receitaMesReferencia: receita,
    dasMesReferencia: dasMensal, aliquotaEfetivaDAS: simples.aliquotaEfetiva,
    percB2B: dados.percentual_receita_pj || 0,
    percCredita: dados.percentual_receita_pj || 0,
    percInsumosCreditaveis: receita > 0 ? Math.min(100, ((dados.despesas_creditaveis_mensais || 0) / receita) * 100) : 0,
    fatorAliquota: tratamento.fator,
  });
  const linhaHib = hib.anos.find((x) => x.ano === ano);
  const cHibrido = card('simples_hibrido', 'Simples híbrido', Boolean(linhaHib?.hibridoDisponivel),
    linhaHib?.hibridoDisponivel ? linhaHib.custoHibridoAbsorve / 12 : null, {
      ano, das_sobra_mensal: linhaHib?.dasSobraAnual != null ? round2(linhaHib.dasSobraAnual / 12) : null,
      ibs_cbs_aliquota: linhaHib?.ibsCbsRatePct ?? null,
      custo_sem_credito_mensal: linhaHib?.custoHibridoAbsorve != null ? round2(linhaHib.custoHibridoAbsorve / 12) : null,
    }, ['Resultado consumido diretamente do motor existente da Reforma Tributária.']);

  const presIrpj = Number(dados.presuncao_irpj_percentual) || 32;
  const presCsll = Number(dados.presuncao_csll_percentual) || 32;
  const lpCalc = lucroPresumido.calcularTributosFederaisAtuais({
    parcelas: [{ receitaCentavos: centavos(receita), presuncaoIrpjBp: Math.round(presIrpj * 100), presuncaoCsllBp: Math.round(presCsll * 100) }],
    receitasMensaisCentavos: [centavos(receita)], mesesPeriodo: 1,
    competencia: `${ano}01`, aplicarModificadoresTemporais: true,
  });
  const rendaLp = reais(lpCalc.irpjCentavos + lpCalc.adicionalIrpjCentavos + lpCalc.csllCentavos);
  const iss = round2(receita * (Number(dados.iss_percentual) || 0) / 100);
  const pisCofins = reais(lpCalc.pisCentavos + lpCalc.cofinsCentavos);
  const consumoLp = ano === 2026 ? pisCofins : ibsCbs;
  const cLp = card('lucro_presumido', 'Lucro Presumido', true, rendaLp + consumoLp + iss, {
    irpj_csll: rendaLp, pis_cofins: ano === 2026 ? pisCofins : 0, ibs_cbs: ano === 2026 ? 0 : ibsCbs,
    iss, presuncao_irpj: presIrpj, presuncao_csll: presCsll,
  }, ['IRPJ, CSLL, PIS e Cofins vêm da calculadora existente do Lucro Presumido.',
    ...(ano > 2026 ? ['Na projeção pós-2026, PIS/Cofins foram substituídos por IBS/CBS; informe o ISS municipal.'] : [])]);

  const cenarios = [cMei, cTecnico, cSimples, cHibrido, cLp];
  const comparaveis = cenarios.filter((x) => x.elegivel && x.total_mensal != null);
  const melhor = [...comparaveis].sort((a, b) => a.total_mensal - b.total_mensal)[0] || null;
  return {
    schema: 'cnpj_tecnico_simulacao_v1', ano, receita_mensal: receita,
    selecoes: { ocupacao_mei: ocupacao, nbs, tratamento_lc214: tratamento },
    cenarios, melhor_cenario_id: melhor?.id || null,
    aviso: 'Estimativa comparativa. O enquadramento depende da operação real, município, conselho profissional e validação do contador.',
    fontes: PARAMS.fontes,
  };
}

function catalogos() {
  return {
    meta: { mei: MEI.totais, nbs: NBS.totais, cnae: CNAE.totais },
    ocupacoes_mei: MEI.ocupacoes,
    nbs: NBS.itens,
    cnaes: CNAE.itens,
    profissoes_regulamentadas: PARAMS.profissoes_regulamentadas_reducao_30_art_127,
    fontes: PARAMS.fontes,
  };
}

module.exports = { simular, catalogos, fatorTratamento, calcularIrpf, calcularInss };
