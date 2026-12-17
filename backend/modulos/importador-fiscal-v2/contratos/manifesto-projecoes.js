'use strict';

const { exigirTexto, congelarProfundo } = require('./comum');

function criarManifestoProjecoes(dados) {
  const projecoes = [...(dados.projecoes || [])];
  const pendencias = [...(dados.pendencias || [])];
  if (projecoes.length !== Number(dados.totais?.projecoes)) throw new Error('IMPORTADOR_V2_PROJECOES_TOTAL_NAO_FECHA');
  if (new Set(projecoes.map((item) => item.id)).size !== projecoes.length) throw new Error('IMPORTADOR_V2_PROJECAO_ID_REPETIDO');
  const grupos = new Set(projecoes.map((item) => item.grupoId));
  if (grupos.size !== Number(dados.totais?.grupos)) throw new Error('IMPORTADOR_V2_PROJECOES_GRUPOS_NAO_FECHAM');
  if (Number(dados.totais?.valorDocumentalCentavos) !== Number(dados.totais?.valorAlocadoCentavos)) {
    throw new Error('IMPORTADOR_V2_PROJECOES_CENTAVOS_NAO_FECHAM');
  }
  return congelarProfundo({
    versaoContrato: 'manifesto-projecoes.v1',
    id: exigirTexto(dados.id, 'IMPORTADOR_V2_PROJECOES_ID_AUSENTE'),
    manifestoIdentidadesId: exigirTexto(dados.manifestoIdentidadesId, 'IMPORTADOR_V2_PROJECOES_IDENTIDADES_AUSENTE'),
    manifestoEstadosId: exigirTexto(dados.manifestoEstadosId, 'IMPORTADOR_V2_PROJECOES_ESTADOS_AUSENTE'),
    tenantId: exigirTexto(dados.tenantId, 'IMPORTADOR_V2_PROJECOES_TENANT_AUSENTE'),
    empresaId: exigirTexto(dados.empresaId, 'IMPORTADOR_V2_PROJECOES_EMPRESA_AUSENTE'),
    iniciadoEm: exigirTexto(dados.iniciadoEm, 'IMPORTADOR_V2_PROJECOES_INICIO_AUSENTE'),
    concluidoEm: exigirTexto(dados.concluidoEm, 'IMPORTADOR_V2_PROJECOES_FIM_AUSENTE'),
    estado: projecoes.some((item) => item.decisao === 'revisar') || pendencias.length ? 'com_pendencias' : 'completo',
    estabelecimento: congelarProfundo({ ...(dados.estabelecimento || {}) }),
    totais: congelarProfundo({ ...dados.totais }),
    porCompetencia: congelarProfundo({ ...(dados.porCompetencia || {}) }),
    projecoes: congelarProfundo(projecoes),
    pendencias: congelarProfundo(pendencias),
  });
}

module.exports = { criarManifestoProjecoes };
