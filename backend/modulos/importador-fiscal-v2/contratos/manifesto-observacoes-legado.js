'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoObservacoesLegado(dados) {
  const observacoes = [...(dados.observacoes || [])];
  const pendencias = [...(dados.pendencias || [])];
  if (observacoes.some((item) => item?.versaoContrato !== 'observacao-legado.v1')) throw new Error('IMPORTADOR_V2_SOMBRA_OBSERVACAO_INVALIDA');
  if (new Set(observacoes.map((item) => item.id)).size !== observacoes.length) throw new Error('IMPORTADOR_V2_SOMBRA_OBSERVACAO_REPETIDA');
  if (observacoes.length !== Number(dados.totais?.observacoes) || pendencias.length !== Number(dados.totais?.pendencias)) {
    throw new Error('IMPORTADOR_V2_SOMBRA_OBSERVACOES_NAO_FECHAM');
  }
  return congelarProfundo({
    versaoContrato: 'manifesto-observacoes-legado.v1',
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_SOMBRA_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_SOMBRA_EMPRESA_AUSENTE'),
    observacoes: congelarProfundo(observacoes),
    pendencias: congelarProfundo(pendencias),
    totais: congelarProfundo({ ...dados.totais }),
  });
}

module.exports = { criarManifestoObservacoesLegado };
