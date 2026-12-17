'use strict';

const crypto = require('crypto');
const { criarProjecaoFaturamento } = require('../contratos/projecao-faturamento');
const { criarManifestoProjecoes } = require('../contratos/manifesto-projecoes');
const {
  sentidoDocumento, competenciaDocumento, familiaBasica,
  ehDevolucaoVendaEmitida, fragmentosMercadoria,
} = require('./classificar-operacao');

function hashCurto(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24); }
function digitos(valor) { return String(valor || '').replace(/\D/g, ''); }

function validarEstabelecimento(estabelecimento) {
  const documentos = [...new Set((estabelecimento?.documentos || []).map(digitos).filter(Boolean))].sort();
  if (!documentos.length) throw new Error('IMPORTADOR_V2_PROJECAO_ESTABELECIMENTO_AUSENTE');
  return Object.freeze({
    documentoPrincipal: digitos(estabelecimento?.documentoPrincipal) || documentos[0],
    documentos: Object.freeze(documentos),
    criterio: estabelecimento?.criterio || 'documentos_explicitos_do_estabelecimento',
  });
}

function evidenciaGrupo(grupo, estado, documento) {
  return [{
    grupoId: grupo.id,
    estado: estado.estado,
    documentoId: documento?.id || null,
    arquivoId: documento?.arquivoId || null,
    sha256: documento?.sha256 || null,
    caminhoConteudo: documento?.caminhoConteudo || null,
    identidade: grupo.identidadeCanonica,
  }];
}

function raw(grupo, estado, documento, dados) {
  return {
    grupoId: grupo.id,
    documentoReferenciaId: documento?.id || null,
    sentido: dados.sentido,
    familia: dados.familia,
    competencia: dados.competencia,
    valorBaseCentavos: dados.valorBaseCentavos,
    valorProjetadoCentavos: dados.valorProjetadoCentavos,
    decisao: dados.decisao,
    regra: dados.regra,
    fragmento: dados.fragmento,
    itemNumeros: dados.itemNumeros || [],
    evidencias: [...evidenciaGrupo(grupo, estado, documento), ...(dados.evidencias || [])],
    pendencias: dados.pendencias || [],
  };
}

function revisao(grupo, estado, documento, contexto, codigo, detalhe = null) {
  return [raw(grupo, estado, documento, {
    ...contexto,
    decisao: 'revisar', familia: contexto.familia || 'indeterminada',
    valorProjetadoCentavos: null, fragmento: 'revisao', regra: codigo,
    pendencias: [{ codigo, detalhe }],
  })];
}

function exclusao(grupo, estado, documento, contexto, regra) {
  return [raw(grupo, estado, documento, {
    ...contexto, decisao: 'excluir', valorProjetadoCentavos: 0,
    fragmento: 'exclusao', regra, pendencias: [],
  })];
}

function inclusaoUnica(grupo, estado, documento, contexto, { familia, sinal, regra, fragmento }) {
  if (!contexto.competencia) return revisao(grupo, estado, documento, { ...contexto, familia }, 'COMPETENCIA_DOCUMENTAL_AUSENTE');
  if (contexto.valorBaseCentavos === 0) return exclusao(grupo, estado, documento, { ...contexto, familia }, 'VALOR_DOCUMENTAL_ZERO');
  return [raw(grupo, estado, documento, {
    ...contexto, familia, decisao: 'incluir',
    valorProjetadoCentavos: contexto.valorBaseCentavos * sinal,
    fragmento, regra, pendencias: [],
  })];
}

function inteiroNaoNegativo(valor) {
  return Number.isInteger(valor) && valor >= 0 ? valor : 0;
}

function componentesSemReceita(documento) {
  const valores = documento?.valores || {};
  if (String(documento?.tipo || '').startsWith('nfse')) {
    return [{
      codigo: 'desconto_incondicional',
      valorCentavos: inteiroNaoNegativo(valores.descontoIncondicionalCentavos),
      regra: 'DESCONTO_INCONDICIONAL_DOCUMENTADO',
    }];
  }
  if (['nfe', 'nfce'].includes(documento?.tipo)) {
    return [
      { codigo: 'icms_st_destacado', valorCentavos: inteiroNaoNegativo(valores.icmsStCentavos), regra: 'ICMS_ST_DO_SUBSTITUTO_NAO_E_RECEITA' },
      { codigo: 'fcp_st_destacado', valorCentavos: inteiroNaoNegativo(valores.fcpStCentavos), regra: 'FCP_ST_DO_SUBSTITUTO_NAO_E_RECEITA' },
      { codigo: 'ipi_destacado', valorCentavos: inteiroNaoNegativo(valores.ipiCentavos), regra: 'IPI_DESTACADO_NAO_E_RECEITA' },
    ];
  }
  return [];
}

function separarBaseReceita(documento, valorDocumentalCentavos) {
  const componentes = componentesSemReceita(documento).filter((item) => item.valorCentavos > 0);
  const totalExcluidoCentavos = componentes.reduce((soma, item) => soma + item.valorCentavos, 0);
  if (totalExcluidoCentavos > valorDocumentalCentavos) {
    return { erro: 'ABATIMENTOS_DOCUMENTAIS_SUPERAM_VALOR_DOCUMENTO', componentes, totalExcluidoCentavos };
  }
  return {
    componentes,
    totalExcluidoCentavos,
    baseReceitaCentavos: valorDocumentalCentavos - totalExcluidoCentavos,
  };
}

function projecoesComponentesExcluidos(grupo, estado, documento, contexto, componentes) {
  return componentes.map((item) => raw(grupo, estado, documento, {
    ...contexto,
    valorBaseCentavos: item.valorCentavos,
    valorProjetadoCentavos: 0,
    decisao: 'excluir',
    familia: 'nao_aplicavel',
    fragmento: item.codigo,
    regra: item.regra,
    evidencias: [{ campoFiscal: item.codigo, valorCentavos: item.valorCentavos }],
    pendencias: [],
  }));
}

function projetarGrupo(grupo, estado, documento, documentosEstabelecimento, devolucaoComprovada) {
  const valorOriginal = grupo.valorConsolidadoCentavos;
  const valorBaseCentavos = Number.isInteger(valorOriginal) ? Math.abs(valorOriginal) : null;
  const sentido = documento ? sentidoDocumento(documento, documentosEstabelecimento) : 'indeterminado';
  const familia = documento ? familiaBasica(documento) : 'indeterminada';
  const competencia = documento ? competenciaDocumento(documento) : null;
  const contexto = { sentido, familia, competencia, valorBaseCentavos };

  if (estado.estado === 'conflitante') return revisao(grupo, estado, documento, contexto, 'IDENTIDADE_CONFLITANTE');
  if (estado.estado === 'pendente') return revisao(grupo, estado, documento, contexto, 'ESTADO_DOCUMENTAL_PENDENTE');
  if (!documento) return revisao(grupo, estado, documento, contexto, 'DOCUMENTO_REFERENCIA_AUSENTE');
  if (valorBaseCentavos === null || valorOriginal < 0) return revisao(grupo, estado, documento, contexto, 'VALOR_DOCUMENTAL_INVALIDO');
  if (estado.estado === 'cancelado') return exclusao(grupo, estado, documento, contexto, 'DOCUMENTO_CANCELADO');
  if (estado.estado === 'substituido') return exclusao(grupo, estado, documento, contexto, 'DOCUMENTO_SUBSTITUIDO');
  if (sentido === 'indeterminado') return revisao(grupo, estado, documento, contexto, 'EMPRESA_NAO_IDENTIFICADA_NOS_PARTICIPANTES');
  if (sentido === 'interna') return exclusao(grupo, estado, documento, contexto, 'OPERACAO_ENTRE_ESTABELECIMENTOS_DA_EMPRESA');

  if (sentido === 'tomada') {
    if (!devolucaoComprovada) return exclusao(grupo, estado, documento, contexto, 'DOCUMENTO_TOMADO_SEM_IMPACTO_NO_FATURAMENTO');
    return inclusaoUnica(grupo, estado, documento, contexto, {
      familia: 'comercio', sinal: -1, fragmento: 'devolucao_recebida',
      regra: 'DEVOLUCAO_DE_VENDA_RECEBIDA_COM_VINCULO',
    });
  }

  if (documento.identidade?.tipoOperacao === '0') {
    if (ehDevolucaoVendaEmitida(documento)) {
      return inclusaoUnica(grupo, estado, documento, contexto, {
        familia: 'comercio', sinal: -1, fragmento: 'devolucao_emitida',
        regra: 'DEVOLUCAO_DE_VENDA_EMITIDA_POR_CFOP',
      });
    }
    return exclusao(grupo, estado, documento, contexto, 'NF_E_DE_ENTRADA_SEM_RECEITA');
  }

  const separacao = separarBaseReceita(documento, valorBaseCentavos);
  if (separacao.erro) return revisao(grupo, estado, documento, contexto, separacao.erro, {
    valorDocumentalCentavos: valorBaseCentavos,
    totalExcluidoCentavos: separacao.totalExcluidoCentavos,
    componentes: separacao.componentes,
  });
  const contextoReceita = { ...contexto, valorBaseCentavos: separacao.baseReceitaCentavos };
  const exclusoesDocumentais = projecoesComponentesExcluidos(
    grupo, estado, documento, contexto, separacao.componentes,
  );
  if (separacao.baseReceitaCentavos === 0 && exclusoesDocumentais.length) return exclusoesDocumentais;

  if (String(documento.tipo || '').startsWith('nfse') || documento.tipo === 'cte') {
    return [...inclusaoUnica(grupo, estado, documento, contextoReceita, {
      familia: 'servico', sinal: 1, fragmento: 'servico', regra: 'SERVICO_EMITIDO_ATIVO',
    }), ...exclusoesDocumentais];
  }

  if (!['nfe', 'nfce', 'cfe_sat'].includes(documento.tipo)) {
    return revisao(grupo, estado, documento, contexto, 'MODELO_SEM_REGRA_DE_RECEITA');
  }
  if (!competencia) return revisao(grupo, estado, documento, contexto, 'COMPETENCIA_DOCUMENTAL_AUSENTE');
  if (valorBaseCentavos === 0) return exclusao(grupo, estado, documento, contexto, 'VALOR_DOCUMENTAL_ZERO');

  const classificacao = fragmentosMercadoria(documento, separacao.baseReceitaCentavos);
  if (classificacao.erro) return revisao(grupo, estado, documento, contexto, classificacao.erro);
  return [...classificacao.fragmentos.map((fragmento) => {
    const base = {
      ...contexto,
      valorBaseCentavos: fragmento.valorCentavos,
      itemNumeros: fragmento.itemNumeros,
      evidencias: [{ cfops: fragmento.cfops }],
      fragmento: `itens_${fragmento.categoria}`,
    };
    if (fragmento.categoria === 'comercio' || fragmento.categoria === 'servico') {
      return raw(grupo, estado, documento, {
        ...base, decisao: 'incluir', familia: fragmento.categoria,
        valorProjetadoCentavos: fragmento.valorCentavos,
        regra: fragmento.categoria === 'comercio' ? 'CFOP_COM_RECEITA_DE_COMERCIO' : 'CFOP_COM_RECEITA_DE_SERVICO',
        pendencias: [],
      });
    }
    if (fragmento.categoria === 'nao_receita') {
      return raw(grupo, estado, documento, {
        ...base, decisao: 'excluir', familia: 'nao_aplicavel', valorProjetadoCentavos: 0,
        regra: 'CFOP_DOCUMENTADO_SEM_RECEITA', pendencias: [],
      });
    }
    return raw(grupo, estado, documento, {
      ...base, decisao: 'revisar', familia: 'indeterminada', valorProjetadoCentavos: null,
      regra: 'CFOP_SEM_CLASSIFICACAO_SEGURA', pendencias: fragmento.pendencias,
    });
  }), ...exclusoesDocumentais];
}

async function projetarFaturamento(identidades, estados, { estabelecimento, agora = () => new Date() } = {}) {
  if (identidades?.versaoContrato !== 'manifesto-identidades.v1') throw new Error('IMPORTADOR_V2_PROJECAO_IDENTIDADES_INVALIDAS');
  if (estados?.versaoContrato !== 'manifesto-estados.v1') throw new Error('IMPORTADOR_V2_PROJECAO_ESTADOS_INVALIDOS');
  if (estados.manifestoIdentidadesId !== identidades.id) throw new Error('IMPORTADOR_V2_PROJECAO_MANIFESTOS_DIVERGENTES');
  if (estados.tenantId !== identidades.tenantId || estados.empresaId !== identidades.empresaId) throw new Error('IMPORTADOR_V2_PROJECAO_ESCOPO_DIVERGENTE');
  const cadastro = validarEstabelecimento(estabelecimento);
  const documentosEstabelecimento = new Set(cadastro.documentos);
  const iniciadoEm = agora().toISOString();
  const documentoPorId = new Map(identidades.documentos.map((item) => [item.id, item]));
  const estadoPorGrupo = new Map(estados.estados.map((item) => [item.grupoId, item]));
  const idsGrupos = new Set(identidades.grupos.map((item) => item.id));
  if (estadoPorGrupo.size !== idsGrupos.size || [...estadoPorGrupo.keys()].some((id) => !idsGrupos.has(id))) {
    throw new Error('IMPORTADOR_V2_PROJECAO_ESTADOS_NAO_COBREM_IDENTIDADES');
  }
  // A relação documental, sozinha, prova que existe uma devolução; ela não
  // prova que o documento devolvido integrou a receita da empresa. Projetamos
  // primeiro todos os grupos sem dar efeito à devolução tomada e usamos a
  // própria projeção positiva do alvo como prova. Assim, devolução ligada a
  // compra tomada continua documentalmente relacionada, mas não reduz receita.
  const projecoesBase = new Map();
  for (const grupo of identidades.grupos) {
    const estado = estadoPorGrupo.get(grupo.id);
    const documento = documentoPorId.get(grupo.documentoReferenciaId) || documentoPorId.get(grupo.documentoIds[0]) || null;
    projecoesBase.set(grupo.id, projetarGrupo(
      grupo, estado, documento, documentosEstabelecimento, false,
    ));
  }
  const gruposComReceitaPositiva = new Set([...projecoesBase.entries()]
    .filter(([, itens]) => itens.some((item) => item.decisao === 'incluir' && item.valorProjetadoCentavos > 0))
    .map(([grupoId]) => grupoId));
  const gruposDevolucao = new Set();
  for (const estado of estados.estados) {
    if (!['devolvido_total', 'devolvido_parcial'].includes(estado.estado)) continue;
    if (!gruposComReceitaPositiva.has(estado.grupoId)) continue;
    for (const grupoOrigemId of estado.grupoIdsRelacionados) gruposDevolucao.add(grupoOrigemId);
  }
  for (const relacao of estados.relacoesExternas || []) {
    if (relacao?.tipo === 'devolucao' && relacao?.alvo?.comprovaReceita === true && relacao?.grupoOrigemId) {
      gruposDevolucao.add(relacao.grupoOrigemId);
    }
  }

  const brutas = [];
  for (const grupo of identidades.grupos) {
    const estado = estadoPorGrupo.get(grupo.id);
    const documento = documentoPorId.get(grupo.documentoReferenciaId) || documentoPorId.get(grupo.documentoIds[0]) || null;
    brutas.push(...(gruposDevolucao.has(grupo.id)
      ? projetarGrupo(grupo, estado, documento, documentosEstabelecimento, true)
      : projecoesBase.get(grupo.id)));
  }
  const projecoes = brutas.map((item) => criarProjecaoFaturamento({
    ...item,
    id: `prj_${hashCurto(`${item.grupoId}|${item.fragmento}|${item.decisao}|${item.familia}|${item.regra}`)}`,
  })).sort((a, b) => a.grupoId.localeCompare(b.grupoId) || a.id.localeCompare(b.id));

  const alocadoPorGrupo = new Map();
  for (const item of projecoes) {
    alocadoPorGrupo.set(item.grupoId, (alocadoPorGrupo.get(item.grupoId) || 0) + (item.valorBaseCentavos || 0));
  }
  for (const grupo of identidades.grupos) {
    if (!Number.isInteger(grupo.valorConsolidadoCentavos)) continue;
    const alocado = alocadoPorGrupo.get(grupo.id) || 0;
    if (alocado !== Math.abs(grupo.valorConsolidadoCentavos)) {
      throw new Error(`IMPORTADOR_V2_PROJECAO_GRUPO_NAO_CONSERVA:${grupo.id}:${alocado}:${grupo.valorConsolidadoCentavos}`);
    }
  }

  const incluir = projecoes.filter((item) => item.decisao === 'incluir');
  const porCompetencia = {};
  for (const item of incluir) {
    if (!porCompetencia[item.competencia]) porCompetencia[item.competencia] = { servicoCentavos: 0, comercioCentavos: 0, totalCentavos: 0 };
    porCompetencia[item.competencia][item.familia === 'servico' ? 'servicoCentavos' : 'comercioCentavos'] += item.valorProjetadoCentavos;
    porCompetencia[item.competencia].totalCentavos += item.valorProjetadoCentavos;
  }
  const valorDocumentalCentavos = identidades.grupos.reduce((soma, grupo) => soma + (Number.isInteger(grupo.valorConsolidadoCentavos) ? Math.abs(grupo.valorConsolidadoCentavos) : 0), 0);
  const valorAlocadoCentavos = projecoes.reduce((soma, item) => soma + (item.valorBaseCentavos || 0), 0);
  const totais = {
    grupos: identidades.grupos.length,
    projecoes: projecoes.length,
    incluidas: incluir.length,
    excluidas: projecoes.filter((item) => item.decisao === 'excluir').length,
    revisar: projecoes.filter((item) => item.decisao === 'revisar').length,
    valorDocumentalCentavos,
    valorAlocadoCentavos,
    receitaServicoCentavos: incluir.filter((item) => item.familia === 'servico').reduce((soma, item) => soma + item.valorProjetadoCentavos, 0),
    receitaComercioCentavos: incluir.filter((item) => item.familia === 'comercio').reduce((soma, item) => soma + item.valorProjetadoCentavos, 0),
    receitaLiquidaCentavos: incluir.reduce((soma, item) => soma + item.valorProjetadoCentavos, 0),
    baseExcluidaCentavos: projecoes.filter((item) => item.decisao === 'excluir').reduce((soma, item) => soma + (item.valorBaseCentavos || 0), 0),
    baseEmRevisaoCentavos: projecoes.filter((item) => item.decisao === 'revisar').reduce((soma, item) => soma + (item.valorBaseCentavos || 0), 0),
  };
  const pendencias = [
    ...estados.pendencias,
    ...estados.eventosPendentes,
    ...projecoes.filter((item) => item.decisao === 'revisar').map((item) => ({ projecaoId: item.id, grupoId: item.grupoId, pendencias: item.pendencias })),
  ];
  return criarManifestoProjecoes({
    id: `fat_${hashCurto(`${identidades.id}|${estados.id}|${iniciadoEm}`)}`,
    manifestoIdentidadesId: identidades.id, manifestoEstadosId: estados.id,
    tenantId: identidades.tenantId, empresaId: identidades.empresaId,
    iniciadoEm, concluidoEm: agora().toISOString(), estabelecimento: cadastro,
    totais, porCompetencia, projecoes, pendencias,
  });
}

module.exports = { projetarFaturamento };
