'use strict';

/**
 * Organizador de dados do Lucro Presumido.
 *
 * Recebe o contexto base já concluído pelo Documento V3 e apenas o reorganiza
 * por assunto. Não classifica receita, não escolhe presunção e não calcula
 * tributo. Os objetos originais são preservados por referência, sem tradução.
 */

const VERSAO = '2.0.0-organizador-v3';
const classificador = require('./classificador');
const calculadora = require('./calculadora');

const CAMPOS_POR_GRUPO = Object.freeze({
  identificacao: Object.freeze([
    'tenantSlug', 'versao', 'empresa', 'competencia',
  ]),
  fiscal: Object.freeze([
    'fiscal', 'emissao', 'emissaoMes', 'emissaoAtividade', 'emissaoMesAtividade',
    'rbt12', 'topTomadores', 'topFornecedores',
  ]),
  simples: Object.freeze([
    'situacaoAtual', 'composicaoDas', 'tabelasSimples',
  ]),
  reforma: Object.freeze([
    'baseSimulacao', 'enquadramentoLegal', 'simulacao', 'transicao',
    'creditoCompras', 'resolucao', 'resolucaoMes', 'resumo',
    'provasPendentes', 'estudo', '_trace', '_traceMesReferencia',
  ]),
});

const CAMPOS_ESPERADOS = Object.freeze(Object.values(CAMPOS_POR_GRUPO).flat());

function selecionar(contexto, campos) {
  return Object.freeze(Object.fromEntries(campos.map((campo) => [campo, contexto[campo]])));
}

function validarContexto(contextoV3) {
  if (!contextoV3 || typeof contextoV3 !== 'object' || Array.isArray(contextoV3)) {
    throw new Error('REFORMA_LP_ORGANIZADOR_CONTEXTO_V3_AUSENTE');
  }

  const recebidos = Object.keys(contextoV3).sort();
  const esperados = [...CAMPOS_ESPERADOS].sort();
  const naoMapeados = recebidos.filter((campo) => !CAMPOS_ESPERADOS.includes(campo));
  const ausentes = esperados.filter((campo) => !Object.hasOwn(contextoV3, campo));

  if (naoMapeados.length) {
    throw new Error(`REFORMA_LP_ORGANIZADOR_CAMPOS_NAO_MAPEADOS: ${naoMapeados.join(',')}`);
  }
  if (ausentes.length) {
    throw new Error(`REFORMA_LP_ORGANIZADOR_CAMPOS_AUSENTES: ${ausentes.join(',')}`);
  }

  return Object.freeze({ recebidos: Object.freeze(recebidos), esperados: Object.freeze(esperados) });
}

function organizarDadosV3(contextoV3) {
  const conferencia = validarContexto(contextoV3);
  const grupos = Object.fromEntries(Object.entries(CAMPOS_POR_GRUPO)
    .map(([grupo, campos]) => [grupo, selecionar(contextoV3, campos)]));

  const pacote = Object.freeze({
    versaoOrganizador: VERSAO,
    tipo: 'pacote_completo_documento_v3',
    ...grupos,
    auditoria: Object.freeze({
      camposRecebidos: conferencia.recebidos,
      camposOrganizados: conferencia.esperados,
      quantidadeCampos: conferencia.recebidos.length,
      contextoCompleto: conferencia.recebidos.length === conferencia.esperados.length,
      classificacaoLpAplicada: false,
      calculoLpAplicado: false,
    }),
  });

  return pacote;
}

module.exports = {
  VERSAO,
  CAMPOS_POR_GRUPO,
  CAMPOS_ESPERADOS,
  organizarDadosV3,
  validarContexto,
  classificarReceitas: classificador.classificarReceitas,
  VERSAO_CLASSIFICADOR: classificador.VERSAO,
  calcularSituacaoAtualProjetada: calculadora.calcularSituacaoAtualProjetada,
  calcularReformaProjetada: calculadora.calcularReformaProjetada,
  VERSAO_CALCULADORA: calculadora.VERSAO,
};
