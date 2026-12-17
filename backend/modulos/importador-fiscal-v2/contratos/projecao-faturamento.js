'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const DECISOES = new Set(['incluir', 'excluir', 'revisar']);
const SENTIDOS = new Set(['emitida', 'tomada', 'interna', 'indeterminado']);
const FAMILIAS = new Set(['servico', 'comercio', 'mista', 'nao_aplicavel', 'indeterminada']);

function inteiroOuNulo(valor, codigo, { naoNegativo = false } = {}) {
  if (valor === null || valor === undefined) return null;
  if (!Number.isInteger(valor) || (naoNegativo && valor < 0)) throw new Error(codigo);
  return valor;
}

function criarProjecaoFaturamento(dados) {
  if (!DECISOES.has(dados.decisao)) throw new Error('IMPORTADOR_V2_PROJECAO_DECISAO_INVALIDA');
  if (!SENTIDOS.has(dados.sentido)) throw new Error('IMPORTADOR_V2_PROJECAO_SENTIDO_INVALIDO');
  if (!FAMILIAS.has(dados.familia)) throw new Error('IMPORTADOR_V2_PROJECAO_FAMILIA_INVALIDA');
  const valorBaseCentavos = inteiroOuNulo(dados.valorBaseCentavos, 'IMPORTADOR_V2_PROJECAO_BASE_INVALIDA', { naoNegativo: true });
  const valorProjetadoCentavos = inteiroOuNulo(dados.valorProjetadoCentavos, 'IMPORTADOR_V2_PROJECAO_VALOR_INVALIDO');
  const pendencias = [...(dados.pendencias || [])];
  const evidencias = [...(dados.evidencias || [])];
  if (dados.decisao === 'incluir') {
    if (!['servico', 'comercio'].includes(dados.familia)) throw new Error('IMPORTADOR_V2_PROJECAO_INCLUSAO_SEM_FAMILIA');
    if (!dados.competencia || valorProjetadoCentavos === null || valorProjetadoCentavos === 0) throw new Error('IMPORTADOR_V2_PROJECAO_INCLUSAO_INCOMPLETA');
  }
  if (dados.decisao === 'excluir' && valorProjetadoCentavos !== 0) throw new Error('IMPORTADOR_V2_PROJECAO_EXCLUSAO_COM_VALOR');
  if (dados.decisao === 'revisar' && (!pendencias.length || valorProjetadoCentavos !== null)) throw new Error('IMPORTADOR_V2_PROJECAO_REVISAO_INVALIDA');
  if (!evidencias.length) throw new Error('IMPORTADOR_V2_PROJECAO_SEM_EVIDENCIA');
  return congelarProfundo({
    versaoContrato: 'projecao-faturamento.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_PROJECAO_ID_AUSENTE'),
    grupoId: exigirTexto(dados.grupoId, 'IMPORTADOR_V2_PROJECAO_GRUPO_AUSENTE'),
    fragmento: exigirTexto(dados.fragmento, 'IMPORTADOR_V2_PROJECAO_FRAGMENTO_AUSENTE'),
    documentoReferenciaId: dados.documentoReferenciaId || null,
    decisao: dados.decisao,
    sentido: dados.sentido,
    familia: dados.familia,
    competencia: dados.competencia || null,
    valorBaseCentavos,
    valorProjetadoCentavos,
    regra: exigirTexto(dados.regra, 'IMPORTADOR_V2_PROJECAO_REGRA_AUSENTE'),
    versaoRegra: 'receita-v1',
    itemNumeros: congelarProfundo([...(dados.itemNumeros || [])]),
    evidencias: congelarProfundo(evidencias),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarProjecaoFaturamento, DECISOES, SENTIDOS, FAMILIAS };
