'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarRelatorioSombra(dados) {
  const divergencias = [...(dados.divergencias || [])];
  const comparacoes = [...(dados.comparacoes || [])];
  if (comparacoes.length !== Number(dados.totais?.identidadesComparadas)) throw new Error('IMPORTADOR_V2_SOMBRA_COMPARACOES_NAO_FECHAM');
  if (divergencias.length !== Number(dados.totais?.divergencias)) throw new Error('IMPORTADOR_V2_SOMBRA_DIVERGENCIAS_NAO_FECHAM');
  const pendentes = divergencias.filter((item) => item.classificacao === 'decisao_profissional_pendente').length;
  const estado = !divergencias.length ? 'sem_divergencias' : pendentes ? 'com_pendencias' : 'explicado';
  return congelarProfundo({
    versaoContrato: 'relatorio-sombra.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_SOMBRA_RELATORIO_ID_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_SOMBRA_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_SOMBRA_EMPRESA_AUSENTE'),
    estado,
    geradoEm: exigirTexto(dados.geradoEm, 'IMPORTADOR_V2_SOMBRA_DATA_AUSENTE'),
    totais: congelarProfundo({ ...dados.totais, pendentes }),
    totaisV2: congelarProfundo({ ...(dados.totaisV2 || {}) }),
    totaisLegado: congelarProfundo({ ...(dados.totaisLegado || {}) }),
    comparacoes: congelarProfundo(comparacoes),
    divergencias: congelarProfundo(divergencias),
  });
}

module.exports = { criarRelatorioSombra };
