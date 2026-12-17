'use strict';

const crypto = require('crypto');
const { criarGrupoIdentidade } = require('../contratos/grupo-identidade');
const { chavesAcesso, chavePrimaria, normalizar, dia } = require('./formar-identidades');

function serializarEstavel(valor) {
  if (Array.isArray(valor)) return `[${valor.map(serializarEstavel).join(',')}]`;
  if (valor && typeof valor === 'object') return `{${Object.keys(valor).sort().map((chave) => `${JSON.stringify(chave)}:${serializarEstavel(valor[chave])}`).join(',')}}`;
  return JSON.stringify(valor);
}

function hashCurto(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24);
}

function familiaTipo(tipo) {
  return String(tipo || '').startsWith('nfse') ? 'nfse' : String(tipo || '');
}

function assinaturaFactual(documento) {
  return serializarEstavel({
    tipo: documento.tipo, modelo: documento.modelo, identidade: documento.identidade,
    emitente: documento.emitente, destinatario: documento.destinatario,
    datas: documento.datas, valores: documento.valores, itens: documento.itens,
    situacaoDeclarada: documento.situacaoDeclarada, referencias: documento.referencias,
  });
}

function valoresDistintos(documentos, obter) {
  const mapa = new Map();
  for (const documento of documentos) {
    const valor = obter(documento);
    if (valor === null || valor === undefined || valor === '') continue;
    const chave = typeof valor === 'string' ? normalizar(valor) : String(valor);
    if (!mapa.has(chave)) mapa.set(chave, { valor, documentoIds: [] });
    mapa.get(chave).documentoIds.push(documento.id);
  }
  return [...mapa.values()].map((item) => ({ ...item, documentoIds: item.documentoIds.sort() }));
}

function escolherIdentidade(documentos, criterios) {
  const contagem = new Map();
  const primarias = new Map();
  for (const documento of documentos) {
    for (const chave of chavesAcesso(documento)) contagem.set(chave, (contagem.get(chave) || 0) + 1);
    const primaria = chavePrimaria(documento);
    if (primaria) primarias.set(primaria, (primarias.get(primaria) || 0) + 1);
  }
  const chaves = [...contagem.entries()].sort((a, b) => b[1] - a[1]
    || (primarias.get(b[0]) || 0) - (primarias.get(a[0]) || 0)
    || a[0].localeCompare(b[0]));
  if (chaves.length) return { tipo: 'chave_documental', valor: chaves[0][0], alternativas: chaves.map(([valor]) => valor) };
  const tokensNfse = [...new Set(documentos.map((documento) => {
    if (!String(documento.tipo || '').startsWith('nfse')) return null;
    const emitente = normalizar(documento.emitente?.documento);
    const numero = normalizar(documento.identidade?.numero);
    const verificacao = normalizar(documento.identidade?.codigoVerificacao);
    return emitente && numero && verificacao ? `${emitente}|${numero}|${verificacao}` : null;
  }).filter(Boolean))];
  if (tokensNfse.length === 1) {
    return { tipo: 'identidade_composta_nfse', valor: tokensNfse[0], alternativas: [] };
  }
  const composta = criterios.find((item) => item.codigo.startsWith('NFSE_'));
  if (composta) return { tipo: 'identidade_composta_nfse', valor: composta.identidade.split(':').slice(1).join(':'), alternativas: [] };
  const binaria = criterios.find((item) => item.codigo === 'CONTEUDO_BINARIO_REPETIDO');
  if (binaria) return { tipo: 'conteudo_binario', valor: binaria.identidade.split(':').slice(1).join(':'), alternativas: [] };
  return { tipo: 'identidade_parcial', valor: `fato_${hashCurto(assinaturaFactual(documentos[0]))}`, alternativas: [] };
}

function pontuar(documento, { preferirNacional = false } = {}) {
  const valor = documento.valores?.documentoCentavos;
  const preenchidos = (objeto) => Object.values(objeto || {}).filter((item) => item !== null && item !== undefined && item !== '').length;
  return (Number.isInteger(valor) && valor !== 0 ? 20 : 0)
    + (preferirNacional && documento.tipo === 'nfse_nacional' ? 30 : 0)
    + (documento.identidade?.tipoEmissao === '1' ? 10 : 0)
    + preenchidos(documento.identidade) + preenchidos(documento.emitente)
    + preenchidos(documento.destinatario) + preenchidos(documento.datas) + preenchidos(documento.valores)
    + (documento.itens || []).length;
}

function escolherReferencia(documentos, opcoes = {}) {
  return [...documentos].sort((a, b) => pontuar(b, opcoes) - pontuar(a, opcoes)
    || assinaturaFactual(a).localeCompare(assinaturaFactual(b))
    || a.id.localeCompare(b.id))[0];
}

function reconciliarRepresentacoes({ documentos, criterios }) {
  const ordenados = [...documentos].sort((a, b) => assinaturaFactual(a).localeCompare(assinaturaFactual(b)) || a.id.localeCompare(b.id));
  const conflitos = [];
  // Alguns provedores municipais gravam a competência no campo que funciona
  // como data de emissão, enquanto a representação nacional traz as duas datas.
  // Só aceitamos essa diferença quando os mesmos fatos completos de NFS-e
  // (prestador, número, competência efetiva, tomador e valor) unem TODO o grupo.
  const fatosNfseCobremGrupo = criterios.some((item) => item.codigo === 'NFSE_FATOS_DOCUMENTAIS_COMPLETOS'
    && item.documentoIds.length === ordenados.length
    && ordenados.every((documento) => item.documentoIds.includes(documento.id)));
  const datasEfetivasNfse = valoresDistintos(ordenados, (d) => dia(d.datas?.competencia) || dia(d.datas?.emissao));
  const emissaoDivergenteEsperada = fatosNfseCobremGrupo
    && ordenados.every((d) => String(d.tipo || '').startsWith('nfse'))
    && datasEfetivasNfse.length === 1;
  const sequenciaNfseComprovada = criterios.some((item) => item.codigo === 'NFSE_SEQUENCIA_CRUZADA_COMPROVADA'
    && item.documentoIds.length === ordenados.length
    && ordenados.every((documento) => item.documentoIds.includes(documento.id)))
    && ordenados.some((documento) => documento.tipo === 'nfse_municipal')
    && ordenados.some((documento) => documento.tipo === 'nfse_nacional');
  const campos = [
    ['tipo_fiscal', (d) => familiaTipo(d.tipo)],
    ['emitente_documento', (d) => d.emitente?.documento],
    ['numero', (d) => d.identidade?.numero],
    ['serie', (d) => d.identidade?.serie],
    ['emissao', (d) => dia(d.datas?.emissao)],
  ];
  for (const [campo, obter] of campos) {
    const valores = valoresDistintos(ordenados, obter);
    if (valores.length > 1
      && !(campo === 'emissao' && emissaoDivergenteEsperada)
      && !(campo === 'numero' && sequenciaNfseComprovada)) conflitos.push({ campo, valores });
  }
  const valoresDocumento = valoresDistintos(ordenados, (d) => d.valores?.documentoCentavos);
  const valoresNaoZero = valoresDocumento.filter((item) => Number(item.valor) !== 0);
  if (valoresNaoZero.length > 1) conflitos.push({ campo: 'valor_documento_centavos', valores: valoresDocumento });
  for (const [campo, chave] of [
    ['desconto_incondicional_centavos', 'descontoIncondicionalCentavos'],
    ['icms_st_centavos', 'icmsStCentavos'],
    ['fcp_st_centavos', 'fcpStCentavos'],
    ['ipi_centavos', 'ipiCentavos'],
  ]) {
    const valores = valoresDistintos(ordenados, (d) => d.valores?.[chave]);
    if (valores.length > 1 && !sequenciaNfseComprovada) conflitos.push({ campo, valores });
  }

  const identidadeCanonica = escolherIdentidade(ordenados, criterios);
  const repeticoesBinarias = criterios.filter((item) => item.codigo === 'CONTEUDO_BINARIO_REPETIDO');
  const todosMesmoBinario = ordenados.length > 1 && repeticoesBinarias.some((item) => item.documentoIds.length === ordenados.length);
  const temValorAusenteOuZero = ordenados.some((d) => d.valores?.documentoCentavos === null || d.valores?.documentoCentavos === 0);
  const temValorPreenchido = ordenados.some((d) => Number.isInteger(d.valores?.documentoCentavos) && d.valores.documentoCentavos !== 0);
  let estado;
  if (conflitos.length) estado = 'conflitante';
  else if (ordenados.length === 1) estado = identidadeCanonica.tipo === 'identidade_parcial' ? 'identidade_parcial' : 'unico';
  else if (todosMesmoBinario) estado = 'repeticao_binaria';
  else if (temValorAusenteOuZero && temValorPreenchido) estado = 'representacoes_complementares';
  else estado = 'representacoes_equivalentes';

  const valorConsolidadoCentavos = conflitos.some((item) => item.campo === 'valor_documento_centavos')
    ? null
    : (valoresNaoZero[0]?.valor ?? valoresDocumento[0]?.valor ?? null);
  const referencia = estado === 'conflitante' ? null : escolherReferencia(ordenados, {
    preferirNacional: sequenciaNfseComprovada,
  });
  // Duas notas sem chave podem ter exatamente os mesmos fatos fiscais e ainda
  // serem documentos independentes. A evidência binária diferencia esses
  // componentes sem depender da ordem de chegada e evita IDs de grupo iguais.
  const evidenciasGrupo = ordenados.map((item) => `${item.sha256}|${item.caminhoConteudo}`).sort().join('|');
  const identidadeGrupo = `${identidadeCanonica.tipo}:${identidadeCanonica.valor}|${ordenados.map((item) => hashCurto(assinaturaFactual(item))).sort().join('|')}|${evidenciasGrupo}`;
  return criarGrupoIdentidade({
    id: `gid_${hashCurto(identidadeGrupo)}`,
    identidadeCanonica,
    documentoIds: ordenados.map((item) => item.id),
    estado,
    criteriosUniao: criterios,
    repeticoesBinarias,
    valorConsolidadoCentavos,
    documentoReferenciaId: referencia?.id || null,
    conflitos,
    evidencias: ordenados.map((item) => ({ documentoId: item.id, arquivoId: item.arquivoId, sha256: item.sha256, caminhoConteudo: item.caminhoConteudo, chaves: chavesAcesso(item) })),
  });
}

module.exports = { reconciliarRepresentacoes, assinaturaFactual, serializarEstavel };
