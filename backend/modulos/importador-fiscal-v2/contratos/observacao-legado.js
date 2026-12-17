'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const DECISOES = new Set(['incluir', 'excluir', 'revisar']);
const ESTADOS = new Set(['ativo', 'cancelado', 'conflitante', 'pendente']);

function criarObservacaoLegado(dados) {
  if (!DECISOES.has(dados.decisao)) throw new Error('IMPORTADOR_V2_SOMBRA_LEGADO_DECISAO_INVALIDA');
  if (!ESTADOS.has(dados.estado)) throw new Error('IMPORTADOR_V2_SOMBRA_LEGADO_ESTADO_INVALIDO');
  if (dados.decisao === 'incluir' && !Number.isInteger(dados.valorProjetadoCentavos)) throw new Error('IMPORTADOR_V2_SOMBRA_LEGADO_VALOR_INVALIDO');
  return congelarProfundo({
    versaoContrato: 'observacao-legado.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_SOMBRA_LEGADO_ID_AUSENTE'),
    identidade: congelarProfundo({
      tipo: exigirTexto(dados.identidade?.tipo, 'IMPORTADOR_V2_SOMBRA_LEGADO_IDENTIDADE_TIPO_AUSENTE'),
      valor: exigirTexto(dados.identidade?.valor, 'IMPORTADOR_V2_SOMBRA_LEGADO_IDENTIDADE_VALOR_AUSENTE'),
      alternativas: congelarProfundo([...(dados.identidade?.alternativas || [])]),
    }),
    estado: dados.estado,
    decisao: dados.decisao,
    sentido: dados.sentido || 'indeterminado',
    familia: dados.familia || 'indeterminada',
    competencia: dados.competencia || null,
    valorBaseCentavos: Number.isInteger(dados.valorBaseCentavos) ? dados.valorBaseCentavos : null,
    valorProjetadoCentavos: Number.isInteger(dados.valorProjetadoCentavos) ? dados.valorProjetadoCentavos : null,
    regra: exigirTexto(dados.regra, 'IMPORTADOR_V2_SOMBRA_LEGADO_REGRA_AUSENTE'),
    evidencias: congelarProfundo([...(dados.evidencias || [])]),
    avisos: congelarProfundo([...(dados.avisos || [])]),
  });
}

module.exports = { criarObservacaoLegado };
