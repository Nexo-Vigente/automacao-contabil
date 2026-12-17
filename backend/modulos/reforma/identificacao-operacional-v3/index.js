'use strict';

const fonteServicos = require('./fonte-servicos');

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function cnaesAtivos(empresa = {}) {
  const valores = Array.isArray(empresa.atividades)
    ? empresa.atividades.map((atividade) => atividade?.codigo || atividade?.cnae || atividade)
    : [];
  valores.push(empresa.cnae);
  return [...new Set(valores.map((valor) => digitos(valor).slice(0, 7)).filter(Boolean))];
}

function identificarItem({ item = {}, empresa = {} } = {}) {
  const nbs = digitos(item.nbs);
  const codigoDocumental = digitos(item.itemLc116 || item.codigoServico);
  const ativos = cnaesAtivos(empresa);
  const registro = fonteServicos.buscar({
    itemLc116: item.itemLc116,
    codigoServico: item.codigoServico,
  });
  const candidatosFonte = registro ? registro.cnaes.map((entrada) => entrada.codigo) : [];
  const conjuntoFonte = new Set(candidatosFonte);
  const compativeis = ativos.filter((cnae) => conjuntoFonte.has(cnae));

  let status;
  let estrategia;
  if (nbs) {
    status = 'nbs_prioritario';
    estrategia = 'nbs_documental';
  } else if (!registro) {
    status = 'sem_mapeamento';
    estrategia = 'codigo_servico_x_cnae_ativo';
  } else if (!compativeis.length) {
    status = 'sem_intersecao';
    estrategia = 'codigo_servico_x_cnae_ativo';
  } else if (compativeis.length === 1) {
    status = 'identificado_unico';
    estrategia = 'codigo_servico_x_cnae_ativo';
  } else {
    status = 'identificado_multiplo';
    estrategia = 'codigo_servico_x_cnae_ativo';
  }

  return Object.freeze({
    versao: '1.0.0',
    aplicada: Boolean(nbs || codigoDocumental),
    status,
    estrategia,
    nbs: nbs || null,
    codigoServico: digitos(item.codigoServico) || null,
    itemLc116: registro?.itemLc116 || fonteServicos.normalizarItemLc116(item.itemLc116 || item.codigoServico),
    descricaoItemLc116: registro?.descricao || null,
    cnaesAtivos: Object.freeze(ativos),
    cnaesPossiveisNaFonte: Object.freeze(candidatosFonte),
    /* NBS documental já identifica o serviço em granularidade própria. Nesse
       caso o cruzamento cadastral fica visível para auditoria, mas não concorre
       como outra chave de seleção jurídica. */
    cnaesIdentificados: Object.freeze(nbs ? [] : compativeis),
    municipiosFonte: Object.freeze(registro?.municipios || []),
    fonte: Object.freeze({
      arquivo: fonteServicos.ARQUIVO,
      tema: fonteServicos.carregar().tema,
      versao: fonteServicos.carregar().versao,
    }),
  });
}

function prepararDocumentos({ documentos = [], empresa = {} } = {}) {
  return Object.freeze(documentos.map((entrada) => Object.freeze({
    ...entrada,
    itens: Object.freeze((entrada.itens || []).map((item) => {
      const identificacaoOperacional = identificarItem({ item, empresa });
      return Object.freeze({ ...item, identificacaoOperacional });
    })),
  })));
}

module.exports = { identificarItem, prepararDocumentos, cnaesAtivos };
