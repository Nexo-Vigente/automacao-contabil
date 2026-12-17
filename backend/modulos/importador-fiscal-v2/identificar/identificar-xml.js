'use strict';

const { DOMParser } = require('@xmldom/xmldom');

function decodificarXml(bytes) {
  const bruto = Buffer.from(bytes || []);
  if (bruto.length >= 2 && bruto[0] === 0xff && bruto[1] === 0xfe) {
    return { texto: bruto.subarray(2).toString('utf16le'), codificacao: 'UTF-16LE' };
  }
  if (bruto.length >= 2 && bruto[0] === 0xfe && bruto[1] === 0xff) {
    const invertido = Buffer.from(bruto.subarray(2));
    for (let i = 0; i + 1 < invertido.length; i += 2) [invertido[i], invertido[i + 1]] = [invertido[i + 1], invertido[i]];
    return { texto: invertido.toString('utf16le'), codificacao: 'UTF-16BE' };
  }
  // Alguns provedores municipais prefixam BOM UTF-8 mesmo quando o corpo
  // declara ISO-8859-1. O BOM identifica apenas os três bytes iniciais; ele
  // precisa sair antes de decodificar o corpo conforme a declaração XML.
  const corpo = bruto.length >= 3 && bruto[0] === 0xef && bruto[1] === 0xbb && bruto[2] === 0xbf
    ? bruto.subarray(3)
    : bruto;
  const declaracao = corpo.subarray(0, 256).toString('latin1');
  const informadaBruta = (declaracao.match(/<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']/i) || [])[1] || null;
  const informada = informadaBruta || 'UTF-8';
  const normalizada = informada.trim().toUpperCase().replace(/_/g, '-');
  if (['ISO-8859-1', 'ISO8859-1', 'LATIN1'].includes(normalizada)) {
    return { texto: corpo.toString('latin1'), codificacao: normalizada };
  }
  if (['WINDOWS-1252', 'CP1252'].includes(normalizada)) {
    return { texto: new TextDecoder('windows-1252').decode(corpo), codificacao: normalizada };
  }
  if (!informadaBruta) {
    try {
      return { texto: new TextDecoder('utf-8', { fatal: true }).decode(corpo), codificacao: 'UTF-8-INFERIDA' };
    } catch {
      return { texto: new TextDecoder('windows-1252').decode(corpo), codificacao: 'WINDOWS-1252-INFERIDA' };
    }
  }
  return { texto: corpo.toString('utf8'), codificacao: normalizada };
}

function nomeLocal(no) {
  return String(no?.localName || no?.nodeName || '').split(':').pop();
}

function executarParserXml(texto) {
  const erros = [];
  let documento = null;
  try {
    documento = new DOMParser({
      onError: (nivel, mensagem) => erros.push(`${nivel}:${mensagem}`),
    }).parseFromString(texto, 'application/xml');
  } catch (erro) {
    erros.push(`fatal:${erro.message || erro}`);
  }
  return { documento, erros };
}

function avisoNaoEstrutural(erro) {
  return /^warning:Unicode replacement character detected, source encoding issues\?/i.test(erro);
}

function parsearXmlRecuperavel(textoOriginal) {
  const original = String(textoOriginal || '').replace(/^\uFEFF/, '').trim();
  let texto = original;
  let tentativa = executarParserXml(texto);
  const reparos = [];

  const bloqueantes = () => tentativa.erros.filter((erro) => !avisoNaoEstrutural(erro));

  if (texto.includes('<(><)>') && bloqueantes().length > 0) {
    const somenteArtefatoComercial = bloqueantes().every((erro) =>
      /element parse error:\s*Error:\s*invalid tagName:[()]/i.test(erro));
    if (somenteArtefatoComercial) {
      const candidata = texto.replaceAll('<(><)>', '&amp;');
      const reparada = executarParserXml(candidata);
      if (reparada.documento && reparada.erros.every(avisoNaoEstrutural)) {
        texto = candidata;
        tentativa = reparada;
        reparos.push('ARTEFATO_TEXTO_E_COMERCIAL');
      }
    }
  }

  const raiz = (texto.match(/^\s*(?:<\?xml[^>]*>\s*)?<([A-Za-z_][\w:.-]*)\b/) || [])[1] || null;

  if (raiz && bloqueantes().length > 0) {
    const nomeEscapado = raiz.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const somenteRaizAberta = bloqueantes().every((erro) =>
      new RegExp(`(?:unclosed xml tag\\(s\\):\\s*${nomeEscapado}|unclosed xml tag:\\s*${nomeEscapado})`, 'i').test(erro));
    const jaFechaRaiz = new RegExp(`<\\/${nomeEscapado}\\s*>\\s*$`).test(texto);
    if (somenteRaizAberta && !jaFechaRaiz) {
      const candidata = `${texto}</${raiz}>`;
      const reparada = executarParserXml(candidata);
      if (reparada.documento && reparada.erros.every(avisoNaoEstrutural)) {
        texto = candidata;
        tentativa = reparada;
        reparos.push('FECHAMENTO_RAIZ_AUSENTE');
      }
    }
  }

  if (raiz && bloqueantes().some((erro) => /NamespaceError: prefix is non-null and namespace is null/i.test(erro))) {
    const prefixosNil = [...texto.matchAll(/\s([A-Za-z_][\w.-]*):nil\s*=/g)].map((item) => item[1]);
    const ausentes = [...new Set(prefixosNil)].filter((prefixo) =>
      !new RegExp(`\\sxmlns:${prefixo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`, 'i').test(texto));
    if (ausentes.length) {
      const declaracoes = ausentes.map((prefixo) => ` xmlns:${prefixo}="http://www.w3.org/2001/XMLSchema-instance"`).join('');
      const candidata = texto.replace(new RegExp(`(<${raiz.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b)`), `$1${declaracoes}`);
      const reparada = executarParserXml(candidata);
      if (reparada.documento && reparada.erros.every(avisoNaoEstrutural)) {
        texto = candidata;
        tentativa = reparada;
        reparos.push('NAMESPACE_NIL_AUSENTE');
      }
    }
  }

  return {
    texto,
    documento: tentativa.documento,
    erros: tentativa.erros,
    avisos: tentativa.erros.filter(avisoNaoEstrutural),
    bloqueantes: tentativa.erros.filter((erro) => !avisoNaoEstrutural(erro)),
    reparos,
  };
}

function elementos(documento) {
  const lista = documento.getElementsByTagName('*');
  return Array.from({ length: lista.length }, (_, indice) => lista.item(indice));
}

function contar(nos, nome, exato = false) {
  return nos.filter((no) => exato
    ? nomeLocal(no) === nome
    : nomeLocal(no).toLowerCase() === nome.toLowerCase()).length;
}

function temAncestral(no, nome) {
  const alvo = String(nome).toLowerCase();
  for (let atual = no?.parentNode; atual; atual = atual.parentNode) {
    if (nomeLocal(atual).toLowerCase() === alvo) return true;
  }
  return false;
}

function primeiroTexto(nos, nome) {
  const no = nos.find((item) => nomeLocal(item).toLowerCase() === nome.toLowerCase());
  return String(no?.textContent || '').trim() || null;
}

function temIdComecando(nos, nome, prefixo) {
  return nos.some((no) => nomeLocal(no).toLowerCase() === nome.toLowerCase()
    && String(no.getAttribute?.('Id') || no.getAttribute?.('ID') || '').toUpperCase().startsWith(prefixo));
}

function resultadoBase(documento, nos) {
  const raiz = documento.documentElement;
  return {
    formato: 'xml',
    raiz: { nome: nomeLocal(raiz), namespace: raiz.namespaceURI || null },
    evidencias: [],
    conteudos: {},
    modelo: null,
    pendencia: null,
  };
}

function identificarEstrutura(documento) {
  const nos = elementos(documento);
  const base = resultadoBase(documento, nos);
  const raiz = base.raiz.nome;
  const raizMin = raiz.toLowerCase();
  const nfseMunicipalInf = contar(nos, 'InfNfse', true);
  // Há provedores que entregam `<NFSE><Nfse>...</Nfse>...</NFSE>` sem a
  // camada ABRASF `InfNfse`. Cada filho `Nfse` é um documento independente.
  const nfseMunicipalDireta = nfseMunicipalInf === 0 ? contar(nos, 'Nfse', true) : 0;
  const nfseMunicipalNotasFiscais = contar(nos, 'NOTA_FISCAL', true);
  const cancelamentosCfe = Math.max(raizMin === 'cfecanc' ? 1 : 0, contar(nos, 'CFeCanc', true));
  const quantidades = {
    nfe: contar(nos, 'infNFe', true),
    nfseNacional: contar(nos, 'infNFSe', true),
    nfseMunicipal: nfseMunicipalInf + nfseMunicipalDireta + nfseMunicipalNotasFiscais,
    cfe: nos.filter((no) => nomeLocal(no).toLowerCase() === 'infcfe' && !temAncestral(no, 'CFeCanc')).length,
    cte: contar(nos, 'infCte'),
  };
  const quantidadeDocumentos = Object.values(quantidades).reduce((total, valor) => total + valor, 0);
  const temRetEvento = contar(nos, 'retEvento') > 0;
  const raizEnvelope = ['pacote', 'listanfse', 'lotecfe', 'lote'].includes(raizMin);

  if (cancelamentosCfe > 0 && quantidadeDocumentos === 0) {
    return {
      ...base, classe: cancelamentosCfe > 1 ? 'envelope' : 'evento', tipo: 'evento_cfe_cancelamento',
      conteudos: { eventos: cancelamentosCfe, totalDocumentos: 0 },
      evidencias: [`raiz:${raiz}`, `eventos:${cancelamentosCfe}`],
    };
  }

  const quantidadeRetEventos = contar(nos, 'retEvento');
  if (raizMin === 'retenvevento' && quantidadeRetEventos > 0) {
    return {
      ...base, classe: 'envelope', tipo: 'envelope_eventos_fiscais',
      conteudos: { eventos: quantidadeRetEventos, totalDocumentos: 0 },
      evidencias: [`raiz:${raiz}`, `eventos:${quantidadeRetEventos}`],
    };
  }

  if (raizMin === 'retenvinfe') {
    return {
      ...base, classe: 'envelope', tipo: 'resposta_tecnica_lote_nfe',
      conteudos: { protocolos: contar(nos, 'protNFe'), totalDocumentos: 0 },
      evidencias: [`raiz:${raiz}`, `protocolos:${contar(nos, 'protNFe')}`],
    };
  }

  if (['procinutnfe', 'inutnfe', 'retinutnfe'].includes(raizMin)) {
    return {
      ...base, classe: 'evento', tipo: 'evento_nfe_inutilizacao',
      conteudos: { eventos: 1 }, evidencias: [`raiz:${raiz}`, 'evento:inutilizacao'],
    };
  }

  if (raizEnvelope || quantidadeDocumentos > 1 || cancelamentosCfe > 0 || (quantidadeDocumentos > 0 && temRetEvento && raizMin === 'pacote')) {
    return {
      ...base,
      classe: 'envelope',
      tipo: raizMin === 'listanfse' ? 'envelope_nfse'
        : raizMin === 'lotecfe' ? 'envelope_cfe' : 'envelope_fiscal',
      conteudos: { ...quantidades, eventos: cancelamentosCfe + (temRetEvento ? 1 : 0), totalDocumentos: quantidadeDocumentos },
      evidencias: [`raiz:${raiz}`, `documentos:${quantidadeDocumentos}`, `eventos:${cancelamentosCfe + (temRetEvento ? 1 : 0)}`],
    };
  }

  if (raizMin === 'cfecanc') {
    return { ...base, classe: 'evento', tipo: 'evento_cfe_cancelamento', conteudos: { eventos: 1 }, evidencias: ['raiz:CFeCanc'] };
  }

  const temInfEvento = contar(nos, 'infEvento') > 0;
  const temChNfe = contar(nos, 'chNFe') > 0;
  const temChNfse = contar(nos, 'chNFSe') > 0;
  const temChCte = contar(nos, 'chCTe') > 0;
  const idEventoNfse = temIdComecando(nos, 'infEvento', 'EVT');
  const raizEvento = ['proceventonfe', 'proceventocte', 'proceventonfse', 'evento', 'infevento', 'retevento', 'resevento'].includes(raizMin);
  const temBlocoEvento = temInfEvento || ['infevento', 'retevento', 'resevento'].includes(raizMin);
  if (raizEvento && temBlocoEvento && (temChNfe || temChNfse || temChCte || idEventoNfse)) {
    const nfse = temChNfse || idEventoNfse;
    const tipoEvento = temChCte ? 'evento_cte' : (nfse ? 'evento_nfse' : 'evento_nfe');
    return {
      ...base,
      classe: 'evento',
      tipo: tipoEvento,
      conteudos: { eventos: 1 },
      evidencias: [`raiz:${raiz}`, temChCte ? 'alvo:CTe' : (nfse ? 'alvo:NFSe' : 'alvo:NFe')],
    };
  }

  if (quantidades.cte === 1) {
    return { ...base, classe: 'documento', tipo: 'cte', modelo: primeiroTexto(nos, 'mod') || '57', conteudos: { documentos: 1 }, evidencias: ['tag:infCte'] };
  }
  if (quantidades.cfe === 1) {
    return { ...base, classe: 'documento', tipo: 'cfe_sat', modelo: '59', conteudos: { documentos: 1 }, evidencias: ['tag:infCFe'] };
  }
  if (quantidades.nfe === 1) {
    const modelo = primeiroTexto(nos, 'mod');
    if (modelo === '65') return { ...base, classe: 'documento', tipo: 'nfce', modelo, conteudos: { documentos: 1 }, evidencias: ['tag:infNFe', 'mod:65'] };
    if (modelo === '55') return { ...base, classe: 'documento', tipo: 'nfe', modelo, conteudos: { documentos: 1 }, evidencias: ['tag:infNFe', 'mod:55'] };
    return {
      ...base, classe: 'documento', tipo: 'nfe_modelo_nao_identificado', modelo,
      conteudos: { documentos: 1 }, evidencias: ['tag:infNFe'],
      pendencia: { codigo: 'MODELO_NFE_AUSENTE_OU_NAO_SUPORTADO', detalhe: modelo },
    };
  }
  if (quantidades.nfseNacional === 1) {
    return { ...base, classe: 'documento', tipo: 'nfse_nacional', conteudos: { documentos: 1 }, evidencias: ['tag:infNFSe'] };
  }
  const valorServicos = contar(nos, 'ValorServicos') > 0
    || contar(nos, 'ValorServico') > 0
    || contar(nos, 'VALOR_SERVICO', true) > 0;
  const estruturaServicoMunicipal = valorServicos && (
    contar(nos, 'PrestadorServico') > 0
    || contar(nos, 'DadosPrestador') > 0
    || contar(nos, 'IdentificacaoNfse') > 0
    || contar(nos, 'NfeCabecario') > 0
    || (contar(nos, 'CPFCNPJPrestador') > 0 && contar(nos, 'NumeroNFe') > 0)
  );
  const marcadorMunicipal = quantidades.nfseMunicipal === 1
    || raizMin === 'compnfse'
    || ((raizMin === 'nfe' || raizMin === 'nfse') && estruturaServicoMunicipal)
    || (valorServicos && (contar(nos, 'InscricaoPrestador') > 0 || contar(nos, 'CodigoServico') > 0));
  if (marcadorMunicipal) {
    return {
      ...base, classe: 'documento', tipo: 'nfse_municipal', conteudos: { documentos: 1 },
      evidencias: quantidades.nfseMunicipal ? ['tag:InfNfse'] : [`raiz:${raiz}`, 'tag:ValorServicos'],
    };
  }

  return {
    ...base,
    classe: 'desconhecido',
    tipo: 'xml_desconhecido',
    evidencias: [`raiz:${raiz}`],
    pendencia: { codigo: 'XML_VALIDO_NAO_SUPORTADO', detalhe: `Raiz ${raiz}` },
  };
}

function identificarXml(bytes) {
  const bruto = Buffer.from(bytes || []);
  if (bruto.length === 0) {
    return { classe: 'pendencia', tipo: 'arquivo_vazio', formato: null, modelo: null, raiz: null, conteudos: {}, evidencias: [], pendencia: { codigo: 'ARQUIVO_VAZIO' } };
  }
  const decodificado = decodificarXml(bruto);
  const texto = decodificado.texto.replace(/^\uFEFF/, '').trim();
  if (!texto) {
    return { classe: 'pendencia', tipo: 'arquivo_vazio', formato: null, modelo: null, raiz: null, conteudos: {}, evidencias: [], pendencia: { codigo: 'ARQUIVO_VAZIO' } };
  }
  if (!texto.startsWith('<')) {
    return { classe: 'desconhecido', tipo: 'conteudo_nao_xml', formato: 'binario_ou_texto', modelo: null, raiz: null, conteudos: {}, evidencias: [], pendencia: { codigo: 'CONTEUDO_NAO_XML' } };
  }
  const parseado = parsearXmlRecuperavel(texto);
  const { documento, bloqueantes: erros } = parseado;
  const raiz = documento?.documentElement;
  if (!raiz || nomeLocal(raiz).toLowerCase() === 'parsererror' || erros.length) {
    return {
      classe: 'pendencia', tipo: 'xml_malformado', formato: 'xml', modelo: null,
      raiz: raiz ? { nome: nomeLocal(raiz), namespace: raiz.namespaceURI || null } : null,
      conteudos: {}, evidencias: [],
      pendencia: { codigo: 'XML_MALFORMADO', detalhe: erros.slice(0, 3).join(' | ') || 'Falha de estrutura XML' },
    };
  }
  const identificado = identificarEstrutura(documento);
  identificado.evidencias = [...identificado.evidencias, `encoding:${decodificado.codificacao}`];
  identificado.evidencias.push(...parseado.avisos.map(() => 'aviso:unicode_replacement_character'));
  identificado.evidencias.push(...parseado.reparos.map((reparo) => `reparo:${reparo}`));
  return identificado;
}

module.exports = { identificarXml, decodificarXml, parsearXmlRecuperavel };
