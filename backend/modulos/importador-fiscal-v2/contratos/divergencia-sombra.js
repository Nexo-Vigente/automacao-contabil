'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

const CLASSIFICACOES = new Set([
  'correcao_comprovada_v2', 'defeito_v2', 'limitacao_legado',
  'diferenca_da_fonte', 'decisao_profissional_pendente',
]);

function criarDivergenciaSombra(dados) {
  if (!CLASSIFICACOES.has(dados.classificacao)) throw new Error('IMPORTADOR_V2_SOMBRA_CLASSIFICACAO_INVALIDA');
  const campos = [...(dados.camposDivergentes || [])];
  if (!campos.length) throw new Error('IMPORTADOR_V2_SOMBRA_DIVERGENCIA_SEM_CAMPO');
  return congelarProfundo({
    versaoContrato: 'divergencia-sombra.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_SOMBRA_DIVERGENCIA_ID_AUSENTE'),
    identidade: congelarProfundo({ ...(dados.identidade || {}) }),
    camposDivergentes: congelarProfundo(campos),
    classificacao: dados.classificacao,
    motivo: exigirTexto(dados.motivo, 'IMPORTADOR_V2_SOMBRA_DIVERGENCIA_MOTIVO_AUSENTE'),
    v2: dados.v2 ? congelarProfundo({ ...dados.v2 }) : null,
    legado: dados.legado ? congelarProfundo({ ...dados.legado }) : null,
    evidencias: congelarProfundo([...(dados.evidencias || [])]),
  });
}

module.exports = { criarDivergenciaSombra, CLASSIFICACOES };
