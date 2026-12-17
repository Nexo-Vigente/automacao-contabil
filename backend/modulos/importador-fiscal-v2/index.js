'use strict';

const { receberArquivosManuais } = require('./conectores/manual/receber-arquivos');
const { receberConteudosManuais } = require('./conectores/manual/receber-conteudos');
const { prepararImportacaoHttp, prepararDeRecebimento } = require('./integracao/preparar-importacao-http');
const { receberArquivosSieg } = require('./conectores/sieg/montar-manifesto');
const { criarTransporteHttpSieg } = require('./conectores/sieg/transporte-http');
const { identificarManifesto } = require('./identificar/identificar-manifesto');
const { normalizarManifesto } = require('./normalizar/normalizar-manifesto');
const { consolidarIdentidades } = require('./consolidar/consolidar-identidades');
const { resolverEstados } = require('./estados/resolver-estados');
const { projetarFaturamento } = require('./projetar/projetar-faturamento');
const { prepararStaging, promoverStaging, reverterStaging } = require('./staging/staging-service');
const { criarRepositorioStagingMemoria } = require('./staging/repositorio-memoria');
const { criarRepositorioStagingPostgres } = require('./staging/repositorio-postgres');
const { observarLegado } = require('./sombra/observar-legado');
const { compararSombra } = require('./sombra/comparar-resultados');
const { criarSeletorLiberacao } = require('./liberacao/seletor-liberacao');
const { criarTelemetriaLiberacao } = require('./liberacao/telemetria');
const { executarImportacaoControlada } = require('./liberacao/executor-controlado');
const { criarArquivoRecebido } = require('./contratos/arquivo-recebido');
const { criarManifestoRecebimento } = require('./contratos/manifesto-recebimento');
const { criarDocumentoFiscal } = require('./contratos/documento-fiscal');
const { criarEventoFiscal } = require('./contratos/evento-fiscal');
const { criarGrupoIdentidade } = require('./contratos/grupo-identidade');
const { criarManifestoIdentidades } = require('./contratos/manifesto-identidades');
const { criarEstadoDocumento } = require('./contratos/estado-documento');
const { criarManifestoEstados } = require('./contratos/manifesto-estados');
const { criarProjecaoFaturamento } = require('./contratos/projecao-faturamento');
const { criarManifestoProjecoes } = require('./contratos/manifesto-projecoes');
const { criarLoteStaging } = require('./contratos/lote-staging');
const { criarReciboPromocao } = require('./contratos/recibo-promocao');
const { criarObservacaoLegado } = require('./contratos/observacao-legado');
const { criarManifestoObservacoesLegado } = require('./contratos/manifesto-observacoes-legado');
const { criarDivergenciaSombra } = require('./contratos/divergencia-sombra');
const { criarRelatorioSombra } = require('./contratos/relatorio-sombra');

module.exports = {
  receberManual: receberArquivosManuais,
  receberConteudosManuais,
  prepararImportacaoHttp,
  prepararDeRecebimento,
  receberSieg: receberArquivosSieg,
  criarTransporteSieg: criarTransporteHttpSieg,
  identificar: identificarManifesto,
  normalizar: normalizarManifesto,
  consolidarIdentidades,
  resolverEstados,
  projetarFaturamento,
  prepararStaging,
  promoverStaging,
  reverterStaging,
  criarRepositorioStagingMemoria,
  criarRepositorioStagingPostgres,
  observarLegado,
  compararSombra,
  criarSeletorLiberacao,
  criarTelemetriaLiberacao,
  executarImportacaoControlada,
  contratos: Object.freeze({
    criarArquivoRecebido, criarManifestoRecebimento,
    criarDocumentoFiscal, criarEventoFiscal,
    criarGrupoIdentidade, criarManifestoIdentidades,
    criarEstadoDocumento, criarManifestoEstados,
    criarProjecaoFaturamento, criarManifestoProjecoes,
    criarLoteStaging, criarReciboPromocao,
    criarObservacaoLegado, criarManifestoObservacoesLegado,
    criarDivergenciaSombra, criarRelatorioSombra,
  }),
};
