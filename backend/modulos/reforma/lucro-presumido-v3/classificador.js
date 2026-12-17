'use strict';

/**
 * Classificador de hipóteses do Lucro Presumido.
 *
 * Entrada: pacote completo e neutro produzido pelo Organizador LP.
 * Saída: hipóteses jurídicas por parcela de receita. Este módulo não calcula
 * tributo, não certifica condição e não altera o contexto do Documento V3.
 */

const path = require('path');
const fonteServicos = require('../identificacao-operacional-v3/fonte-servicos');

const BASE_DIR = path.resolve(__dirname, '../../../data/auditoria_fiscal/LP_V1');
// Fontes locais versionadas. Não há consulta a banco ou rede.
// eslint-disable-next-line import/no-dynamic-require
const INDEX = require(path.join(BASE_DIR, 'INDEX.json'));
// eslint-disable-next-line import/no-dynamic-require
const CATEGORIAS_DOC = require(path.join(BASE_DIR, 'categorias_presuncao.json'));
// eslint-disable-next-line import/no-dynamic-require
const MAPA_DOC = require(path.join(BASE_DIR, 'mapa_operacional.json'));
// eslint-disable-next-line import/no-dynamic-require
const CATALOGO_CNAE = require('../../../data/reforma_tributaria/cnae_ibge_catalogo.json');

const VERSAO = '1.0.0-classificador-hipoteses';
const categorias = new Map(CATEGORIAS_DOC.categorias.map((item) => [item.id, item]));
const regras = new Map(MAPA_DOC.regras.map((item) => [item.categoria_id, item]));
const cnaeCatalogo = new Map((CATALOGO_CNAE.subclasses || [])
  .map((item) => [digitos(item.id).slice(0, 7), item.descricao || '']));

function digitos(valor) {
  return String(valor == null ? '' : valor).replace(/\D/g, '');
}

function textoNormalizado(valor) {
  return String(valor == null ? '' : valor)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
}

function congelar(valor) {
  if (!valor || typeof valor !== 'object' || Object.isFrozen(valor)) return valor;
  Object.values(valor).forEach(congelar);
  return Object.freeze(valor);
}

function descricaoCnae(cnae, linha) {
  const codigo = digitos(cnae).slice(0, 7);
  const atividade = [...(linha.atividadesCompativeis || []), linha.atividadeReferencia]
    .find((item) => digitos(item?.codigo).slice(0, 7) === codigo);
  return atividade?.descricao || cnaeCatalogo.get(codigo) || '';
}

function descricaoPertenceFamilia(descricao, familia) {
  const t = textoNormalizado(descricao);
  const algum = (...padroes) => padroes.some((padrao) => padrao.test(t));
  switch (familia) {
    case 'transporte_de_carga':
      return algum(/TRANSPORTE .*CARGA/, /TRANSPORTE RODOVIARIO DE MUDANCA/);
    case 'transporte_exceto_carga':
      return algum(/TRANSPORTE .*PASSAGEIR/, /TRANSPORTE COLETIVO/, /SERVICO DE TAXI/,
        /TRANSPORTE ESCOLAR/, /FRETAMENTO/, /TELEFERIC/, /TREM TURISTICO/)
        && !/CARGA/.test(t);
    case 'hospitalar_diagnostico_terapia_enumerada':
      return algum(/ATENDIMENTO HOSPITALAR/, /PRONTO SOCORRO/, /LABORATOR/,
        /DIAGNOSTIC/, /PATOLOG/, /IMAGENOLOG/, /RADIOLOG/, /TOMOGRAF/,
        /RESSONANC/, /FISIOTERAP/, /TERAPIA OCUPACIONAL/, /FONOAUDIO/,
        /MEDICINA NUCLEAR/, /ENDOSCOP/, /RADIOTERAP/, /QUIMIOTERAP/,
        /DIALISE/, /OXIGENOTERAP/);
    case 'venda_incorporacao_loteamento_imobiliario':
      return algum(/INCORPORACAO DE EMPREENDIMENTO IMOBILIARIO/,
        /COMPRA E VENDA DE IMOVEIS PROPRIOS/, /LOTEAMENTO DE IMOVEIS PROPRIOS/);
    case 'construcao_por_empreitada':
    case 'construcao_por_administracao_ou_empreitada':
      return algum(/^CONSTRUCAO /, /^OBRAS? /, /ADMINISTRACAO DE OBRAS/,
        /EMPREITADA/, /TERRAPLENAGEM/, /INSTALACAO .*CONSTRUCOES/);
    case 'profissao_legalmente_regulamentada':
      return algum(/MEDIC/, /ODONTO/, /VETERIN/, /ADVOCAT/, /CONTABIL/,
        /AUDITORIA CONTABIL/, /ENGENH/, /ARQUITET/, /PSICOLOG/, /FISIOTERAP/,
        /TERAPIA OCUPACIONAL/, /FONOAUDIO/, /NUTRICION/, /FARMAC/,
        /QUIMIC/, /GEOLOG/, /ECONOM/, /SERVICO SOCIAL/);
    case 'intermediacao_de_negocios':
      return algum(/INTERMEDIACAO/, /CORRETAGEM/, /CORRETOR/, /AGENCIAMENTO/);
    case 'administracao_locacao_cessao':
      return algum(/ALUGUEL/, /LOCACAO/, /GESTAO E ADMINISTRACAO DA PROPRIEDADE IMOBILIARIA/,
        /CESSAO DE DIREITO/, /LICENCIAMENTO DE DIREITO/);
    case 'coleta_e_transporte_de_residuos':
      return algum(/COLETA .*RESIDU/, /TRANSPORTE .*RESIDU/, /ATERRO SANITARIO/);
    case 'abastecimento_agua_coleta_tratamento_esgoto':
      return algum(/CAPTACAO TRATAMENTO E DISTRIBUICAO DE AGUA/,
        /DISTRIBUICAO DE AGUA/, /ESGOTO/, /SANEAMENTO/);
    case 'instituicao_financeira_equiparada':
      return algum(/^BANCO /, /SOCIEDADE DE CREDITO/, /COOPERATIVA DE CREDITO/,
        /SEGUROS PRIVADOS/, /CAPITALIZACAO/, /PREVIDENCIA PRIVADA ABERTA/,
        /ARRENDAMENTO MERCANTIL/, /CORRETORA DE TITULOS/, /DISTRIBUIDORA DE TITULOS/);
    default:
      return false;
  }
}

function itemPertenceFamilia(itemLc116, familia) {
  const item = digitos(itemLc116).slice(0, 4);
  if (!item) return false;
  if (familia === 'hospitalar_diagnostico_terapia_enumerada') {
    return ['0402', '0403', '0408', '0409'].includes(item);
  }
  if (familia === 'profissao_legalmente_regulamentada') {
    return ['0401', '0404', '0406', '0407', '0412', '0413', '0414', '0415',
      '0416', '0420', '0421', '0422', '0423', '0501', '0701', '1714', '1719']
      .includes(item);
  }
  return false;
}

function itemLc116DaLinha(linha) {
  if (linha.fonte === 'Item LC 116') return fonteServicos.normalizarItemLc116(linha.codigo);
  if (!linha.codigo || linha.tipo !== 'servico') return null;
  return fonteServicos.buscar({ codigoServico: linha.codigo })?.itemLc116 || null;
}

function chaveItem(doc, item) {
  if (item?.ncm) return `ncm:${item.ncm}`;
  if (item?.codigoServico) return `servico:${item.codigoServico}`;
  if (item?.nbs) return `nbs:${item.nbs}`;
  if (item?.itemLc116) return `lc116:${item.itemLc116}`;
  const tipo = doc?.familia === 'servico' ? 'servico'
    : doc?.familia === 'mercadoria' ? 'mercadoria' : 'indeterminado';
  return `${tipo}:sem-codigo`;
}

function itensFiscaisPorLinha(pacote) {
  const mapa = new Map();
  const documentos = pacote?.fiscal?.fiscal?.periodoMesReferencia?.documentos || [];
  for (const doc of documentos.filter((item) => item?.sentido === 'saida')) {
    for (const item of doc.itens || []) {
      const chave = chaveItem(doc, item);
      if (!mapa.has(chave)) mapa.set(chave, []);
      mapa.get(chave).push({ doc, item });
    }
  }
  return mapa;
}

function naturezaCfop(registros) {
  const cfops = registros.map(({ item }) => digitos(item?.cfop)).filter(Boolean);
  if (cfops.some((cfop) => ['5102', '6102', '5108', '6108', '5115', '6115',
    '5405', '6403', '6404'].includes(cfop))) return 'revenda';
  if (cfops.some((cfop) => ['5101', '6101', '5109', '6109'].includes(cfop))) return 'producao';
  return null;
}

function produtoCombustivel(registros) {
  return registros.some(({ item }) => {
    const ncm = digitos(item?.ncm);
    const descricao = textoNormalizado(item?.descricao);
    return /^(271011|271012|2710192|271111|271121|220710|220720)/.test(ncm)
      || /\b(GASOLINA|ALCOOL ETILICO CARBURANTE|ETANOL HIDRATADO|GAS NATURAL)\b/.test(descricao);
  });
}

function cnaesOperacionais(linha) {
  return [...new Set((linha.cnaesOperacionais || []).map((item) => digitos(item).slice(0, 7))
    .filter(Boolean))];
}

function cnaesEstabelecimento(pacote) {
  const empresa = pacote?.identificacao?.empresa || {};
  const atividades = empresa.atividades || [];
  const principal = empresa.raw?.cnae_fiscal || empresa.raw?.cnae_principal;
  return [...new Set([principal, ...atividades.map((item) => item.codigo)]
    .map((item) => digitos(item).slice(0, 7)).filter(Boolean))];
}

function avaliarCondicao(condicao, contexto) {
  const valores = condicao.valores || [];
  switch (condicao.tipo) {
    case 'familia_operacao_documental':
      return valores.includes(contexto.linha.tipo)
        ? { tipo: condicao.tipo, valor: contexto.linha.tipo } : null;
    case 'identificacao_operacional_aplicada': {
      const aplicada = contexto.cnaes.length > 0;
      return valores.includes(aplicada) ? { tipo: condicao.tipo, valor: aplicada } : null;
    }
    case 'item_lc116': {
      const item = contexto.itemLc116;
      const exato = valores.map(digitos).includes(item);
      const prefixo = (condicao.prefixos || []).some((p) => item?.startsWith(digitos(p)));
      const adicional = (condicao.valores_adicionais || []).map(digitos).includes(item);
      const semantico = condicao.familia_semantica
        && itemPertenceFamilia(item, condicao.familia_semantica);
      return (exato || prefixo || adicional || semantico)
        ? { tipo: condicao.tipo, valor: item, criterio: exato || adicional ? 'exato' : prefixo ? 'prefixo' : 'familia_semantica' }
        : null;
    }
    case 'nbs': {
      const nbs = contexto.linha.fonte === 'NBS' ? digitos(contexto.linha.codigo) : null;
      const descricoes = contexto.cnaes.map((cnae) => descricaoCnae(cnae, contexto.linha));
      const semantico = condicao.familia_semantica
        && descricoes.some((d) => descricaoPertenceFamilia(d, condicao.familia_semantica));
      return nbs && semantico ? { tipo: condicao.tipo, valor: nbs, criterio: 'nbs_com_cnae_operacional' } : null;
    }
    case 'cnae_operacao_identificado': {
      const exato = contexto.cnaes.find((cnae) => valores.map(digitos).includes(cnae));
      const semantico = contexto.cnaes.find((cnae) => condicao.familia_semantica
        && descricaoPertenceFamilia(descricaoCnae(cnae, contexto.linha), condicao.familia_semantica));
      const valor = exato || semantico;
      return valor ? { tipo: condicao.tipo, valor,
        descricao: descricaoCnae(valor, contexto.linha), criterio: exato ? 'exato' : 'familia_semantica' } : null;
    }
    case 'cnae_estabelecimento': {
      const exato = contexto.cnaesEmpresa.find((cnae) => valores.map(digitos).includes(cnae));
      const semantico = contexto.cnaesEmpresa.find((cnae) => condicao.familia_semantica
        && descricaoPertenceFamilia(cnaeCatalogo.get(cnae), condicao.familia_semantica));
      const valor = exato || semantico;
      return valor ? { tipo: condicao.tipo, valor, descricao: cnaeCatalogo.get(valor) || null,
        criterio: exato ? 'exato' : 'familia_semantica' } : null;
    }
    case 'natureza_cfop': {
      const natureza = naturezaCfop(contexto.registrosFiscais);
      return valores.includes(natureza) ? { tipo: condicao.tipo, valor: natureza } : null;
    }
    case 'produto_combustivel':
      return produtoCombustivel(contexto.registrosFiscais)
        ? { tipo: condicao.tipo, valor: true, criterio: 'ncm_ou_descricao_item' } : null;
    case 'documento_fiscal': {
      const tipos = contexto.registrosFiscais.map(({ doc }) => String(doc?.tipo || '').toLowerCase());
      const alias = tipos.includes('cte') ? 'cte_carga' : null;
      const valor = valores.find((item) => tipos.includes(item) || item === alias);
      return valor ? { tipo: condicao.tipo, valor } : null;
    }
    case 'documento_operacional': {
      const presentes = contexto.fatos.documentosOperacionais || [];
      const valor = valores.find((item) => presentes.includes(item));
      return valor ? { tipo: condicao.tipo, valor } : null;
    }
    case 'tipo_entidade': {
      const tipo = contexto.fatos.tipoEntidade || null;
      if (valores.includes(tipo)) return { tipo: condicao.tipo, valor: tipo };
      if (condicao.familia_semantica && tipo === condicao.familia_semantica) {
        return { tipo: condicao.tipo, valor: tipo, criterio: 'familia_semantica' };
      }
      return null;
    }
    case 'registro_regulatorio': {
      const registros = contexto.fatos.registrosRegulatorios || [];
      const valor = valores.find((item) => registros.includes(item));
      return valor ? { tipo: condicao.tipo, valor } : null;
    }
    default:
      return null;
  }
}

function avaliarGatilho(gatilho, contexto) {
  if (gatilho.todos_de) {
    const evidencias = gatilho.todos_de.map((condicao) => avaliarCondicao(condicao, contexto));
    return evidencias.every(Boolean) ? evidencias : null;
  }
  if (gatilho.qualquer_de) {
    const evidencias = gatilho.qualquer_de
      .map((condicao) => avaliarCondicao(condicao, contexto)).filter(Boolean);
    return evidencias.length ? evidencias : null;
  }
  return null;
}

function hipotese(categoriaId, evidencias, papel = 'hipotese') {
  const categoria = categorias.get(categoriaId);
  const regra = regras.get(categoriaId);
  return {
    categoriaId,
    nome: categoria.nome,
    modo: regra.modo,
    papel,
    presuncaoBaseBp: categoria.presuncao_base_bp,
    elegibilidadeLucroPresumido: categoria.elegibilidade_lucro_presumido || 'possivel',
    evidencias,
    condicoes: categoria.condicoes,
    situacoesQueAfastam: categoria.situacoes_que_afastam,
    documentosParaConfirmacao: categoria.documentos_para_confirmacao,
    fundamentos: categoria.fundamentos,
    apresentacaoCliente: categoria.apresentacao_cliente,
    decisaoAutomatica: false,
  };
}

function deduplicarHipoteses(lista) {
  const mapa = new Map();
  for (const item of lista) {
    if (!mapa.has(item.categoriaId)) mapa.set(item.categoriaId, item);
  }
  return [...mapa.values()];
}

function desambiguarTransporte(lista, contexto) {
  const ids = new Set(lista.map((item) => item.categoriaId));
  if (!ids.has('transporte_carga') || !ids.has('transporte_passageiros_outros')) return lista;
  const carga = contexto.cnaes.some((cnae) => descricaoPertenceFamilia(
    descricaoCnae(cnae, contexto.linha), 'transporte_de_carga'));
  const passageiros = contexto.cnaes.some((cnae) => descricaoPertenceFamilia(
    descricaoCnae(cnae, contexto.linha), 'transporte_exceto_carga'));
  if (carga && !passageiros) return lista.filter((item) => item.categoriaId !== 'transporte_passageiros_outros');
  if (passageiros && !carga) return lista.filter((item) => item.categoriaId !== 'transporte_carga');
  return lista;
}

function classificarLinha(linha, pacote, indiceFiscal, fatos) {
  const contexto = {
    linha,
    itemLc116: itemLc116DaLinha(linha),
    cnaes: cnaesOperacionais(linha),
    cnaesEmpresa: cnaesEstabelecimento(pacote),
    registrosFiscais: indiceFiscal.get(linha.chave) || [],
    fatos,
  };
  let hipoteses = [];
  for (const regra of MAPA_DOC.regras) {
    if (regra.modo === 'residual_de_familia') continue;
    if (!regra.familias_documentais.includes(linha.tipo)) continue;
    for (const gatilho of regra.gatilhos || []) {
      const evidencias = avaliarGatilho(gatilho, contexto);
      if (evidencias) hipoteses.push(hipotese(regra.categoria_id, evidencias));
    }
  }
  hipoteses = desambiguarTransporte(deduplicarHipoteses(hipoteses), contexto);

  // A hipótese hospitalar já carrega o cenário de serviço geral; a categoria
  // profissional duplicaria o mesmo 32% sem acrescentar outra possibilidade.
  if (hipoteses.some((item) => item.categoriaId === 'hospitalar_diagnostico_terapia')) {
    hipoteses = hipoteses.filter((item) => item.categoriaId !== 'profissao_legalmente_regulamentada');
  }

  const alternativas = [];
  for (const item of hipoteses) {
    const semHipotese = item.apresentacaoCliente?.cenario_sem_hipotese;
    if (semHipotese?.categoria_id && categorias.has(semHipotese.categoria_id)) {
      alternativas.push(hipotese(semHipotese.categoria_id,
        [{ tipo: 'cenario_sem_hipotese', valor: item.categoriaId }], 'alternativa_sem_condicao'));
    }
  }
  if (hipoteses.some((item) => item.categoriaId === 'combustivel_revenda_consumo')) {
    alternativas.push(hipotese('venda_industria_rural_regra_geral',
      [{ tipo: 'cenario_sem_confirmacao_combustivel', valor: true }], 'alternativa_sem_condicao'));
  }
  hipoteses = deduplicarHipoteses([...hipoteses, ...alternativas]);

  if (!hipoteses.length) {
    if (linha.tipo === 'mercadoria') {
      hipoteses.push(hipotese('venda_industria_rural_regra_geral',
        [{ tipo: 'familia_operacao_documental', valor: 'mercadoria' }], 'residual_documental'));
    } else if (linha.tipo === 'servico') {
      hipoteses.push(hipotese('outros_servicos',
        [{ tipo: 'familia_operacao_documental', valor: 'servico' }], 'residual_documental'));
    }
  }

  const alertas = hipoteses.filter((item) => item.modo === 'alerta_impedimento').length;
  const condicionadas = hipoteses.filter((item) => item.modo === 'hipotese_condicionada').length;
  const status = !hipoteses.length ? 'pendente_dados'
    : alertas ? 'alerta_impedimento'
      : hipoteses.length > 1 || condicionadas ? 'cenarios_para_confirmacao'
        : hipoteses[0].papel === 'residual_documental' ? 'residual_documental'
          : 'hipotese_para_confirmacao';

  return congelar({
    chave: linha.chave,
    tipo: linha.tipo,
    codigo: linha.codigo,
    fonte: linha.fonte,
    valorCentavos: linha.valorCentavos,
    percentual: linha.percentual,
    itemLc116: contexto.itemLc116,
    cnaesOperacionais: contexto.cnaes,
    atividadeStatus: linha.atividadeStatus || null,
    descricoes: linha.descricoes || [],
    status,
    hipoteses,
    observacao: status === 'pendente_dados'
      ? 'A receita permaneceu sem natureza suficiente; nenhum percentual foi presumido.'
      : 'Hipóteses para simulação; cliente e contador confirmam condições e documentos.',
  });
}

function validarPacote(pacote) {
  if (!pacote || pacote.tipo !== 'pacote_completo_documento_v3') {
    throw new Error('REFORMA_LP_CLASSIFICADOR_PACOTE_INVALIDO');
  }
  if (!pacote.auditoria?.contextoCompleto) {
    throw new Error('REFORMA_LP_CLASSIFICADOR_CONTEXTO_INCOMPLETO');
  }
  const emissao = pacote?.fiscal?.emissaoMesAtividade;
  if (!emissao || !Array.isArray(emissao.linhas)) {
    throw new Error('REFORMA_LP_CLASSIFICADOR_EMISSAO_MES_AUSENTE');
  }
  return emissao;
}

function classificarReceitas(pacote, fatosComplementares = {}) {
  const emissao = validarPacote(pacote);
  const fatos = {
    documentosOperacionais: [...new Set(fatosComplementares.documentosOperacionais || [])],
    registrosRegulatorios: [...new Set(fatosComplementares.registrosRegulatorios || [])],
    tipoEntidade: fatosComplementares.tipoEntidade || null,
  };
  const indiceFiscal = itensFiscaisPorLinha(pacote);
  const linhas = emissao.linhas.map((linha) => classificarLinha(
    linha, pacote, indiceFiscal, fatos
  ));
  const totalLinhasCentavos = linhas.reduce((total, linha) => total + linha.valorCentavos, 0);
  if (totalLinhasCentavos !== emissao.totalDocumentalCentavos) {
    throw new Error(`REFORMA_LP_CLASSIFICADOR_NAO_CONSERVA: ${totalLinhasCentavos} != ${emissao.totalDocumentalCentavos}`);
  }
  const contagemStatus = linhas.reduce((acc, linha) => {
    acc[linha.status] = (acc[linha.status] || 0) + 1;
    return acc;
  }, {});
  return congelar({
    schema: 'lucro_presumido_classificacao_hipoteses_v1',
    versaoClassificador: VERSAO,
    baseAuditada: { schema: INDEX.schema, versao: INDEX.versao,
      categoriasVersao: CATEGORIAS_DOC.versao, mapaVersao: MAPA_DOC.versao },
    tenantSlug: pacote.identificacao.tenantSlug,
    competencia: pacote.identificacao.competencia,
    empresa: pacote.identificacao.empresa,
    politica: {
      unidadeDecisao: MAPA_DOC.unidade_decisao,
      decisaoAutomatica: false,
      calculoAplicado: false,
      descricao: 'Classifica hipóteses por parcela de receita; não certifica enquadramento.',
    },
    linhas,
    resumo: {
      quantidadeLinhas: linhas.length,
      totalDocumentalCentavos: emissao.totalDocumentalCentavos,
      totalLinhasCentavos,
      conservado: totalLinhasCentavos === emissao.totalDocumentalCentavos,
      contagemStatus,
      hipotesesExibidas: linhas.reduce((total, linha) => total + linha.hipoteses.length, 0),
      linhasPendentes: linhas.filter((linha) => linha.status === 'pendente_dados').length,
      alertasImpedimento: linhas.filter((linha) => linha.status === 'alerta_impedimento').length,
    },
  });
}

module.exports = {
  VERSAO,
  classificarReceitas,
  descricaoPertenceFamilia,
  itemPertenceFamilia,
  itemLc116DaLinha,
};
