'use strict';

function normalizar(valor) {
  const texto = String(valor ?? '').trim().toUpperCase().replace(/\s+/g, '');
  return texto || null;
}

function dia(valor) {
  const texto = String(valor || '');
  return /^\d{4}-\d{2}-\d{2}/.test(texto) ? texto.slice(0, 10) : null;
}

function inteiroIdentidade(valor) {
  const texto = String(valor ?? '').trim();
  if (!/^\d+$/.test(texto)) return null;
  const numero = Number(texto);
  return Number.isSafeInteger(numero) ? numero : null;
}

function esqueletoDescricao(documento) {
  const descricao = (documento?.itens || []).map((item) => item?.descricao).filter(Boolean).join('|');
  return String(descricao || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/gi, '').toUpperCase().replace(/[AEIOU]/g, '') || null;
}

function fatosSequenciaisCompativeis(a, b) {
  const emitenteA = normalizar(a.emitente?.documento);
  const emitenteB = normalizar(b.emitente?.documento);
  const dataA = dia(a.datas?.competencia) || dia(a.datas?.emissao);
  const dataB = dia(b.datas?.competencia) || dia(b.datas?.emissao);
  const brutoA = a.valores?.documentoCentavos;
  const brutoB = b.valores?.documentoCentavos;
  const liquidoA = a.valores?.liquidoCentavos;
  const liquidoB = b.valores?.liquidoCentavos;
  return !!emitenteA && emitenteA === emitenteB
    && !!dataA && dataA === dataB
    && Number.isInteger(brutoA) && brutoA === brutoB
    && Number.isInteger(liquidoA) && liquidoA === liquidoB;
}

/**
 * Alguns provedores entregam a mesma NFS-e em duas representações: a
 * municipal usa uma sequência local e a nacional usa outra. A diferença entre
 * as sequências só é aceita quando ao menos três pares independentes, unidos
 * por fatos fortes e descrição unívoca, provam o mesmo deslocamento. Depois
 * disso, cada par ainda precisa fechar emitente, competência, bruto e líquido.
 */
function tokensSequenciaNfseCruzada(documentos) {
  const tokensPorId = new Map();
  const emitentes = new Set(documentos.map((item) => normalizar(item.emitente?.documento)).filter(Boolean));
  for (const emitente of emitentes) {
    const municipais = documentos.filter((item) => item.tipo === 'nfse_municipal'
      && normalizar(item.emitente?.documento) === emitente
      && inteiroIdentidade(item.identidade?.numero) !== null);
    const nacionais = documentos.filter((item) => item.tipo === 'nfse_nacional'
      && normalizar(item.emitente?.documento) === emitente
      && inteiroIdentidade(item.identidade?.numero) !== null);
    if (municipais.length < 3 || nacionais.length < 3) continue;

    const candidatosPorMunicipal = new Map();
    for (const municipal of municipais) {
      const descricao = esqueletoDescricao(municipal);
      if (!descricao) continue;
      const candidatos = nacionais.filter((nacional) => fatosSequenciaisCompativeis(municipal, nacional)
        && esqueletoDescricao(nacional) === descricao);
      if (candidatos.length === 1) candidatosPorMunicipal.set(municipal.id, candidatos[0]);
    }
    const usosNacionais = new Map();
    for (const nacional of candidatosPorMunicipal.values()) {
      usosNacionais.set(nacional.id, (usosNacionais.get(nacional.id) || 0) + 1);
    }
    const ancoras = municipais.map((municipal) => ({ municipal, nacional: candidatosPorMunicipal.get(municipal.id) }))
      .filter((item) => item.nacional && usosNacionais.get(item.nacional.id) === 1);
    if (ancoras.length < 3) continue;
    const deslocamentos = new Set(ancoras.map(({ municipal, nacional }) => (
      inteiroIdentidade(municipal.identidade.numero) - inteiroIdentidade(nacional.identidade.numero)
    )));
    if (deslocamentos.size !== 1) continue;
    const [deslocamento] = deslocamentos;
    const nacionalPorNumero = new Map(nacionais.map((item) => [inteiroIdentidade(item.identidade.numero), item]));
    const pares = [];
    const usados = new Set();
    for (const municipal of municipais) {
      const numeroMunicipal = inteiroIdentidade(municipal.identidade.numero);
      const nacional = nacionalPorNumero.get(numeroMunicipal - deslocamento);
      if (!nacional || usados.has(nacional.id) || !fatosSequenciaisCompativeis(municipal, nacional)) continue;
      usados.add(nacional.id);
      pares.push({ municipal, nacional, numeroMunicipal, numeroNacional: inteiroIdentidade(nacional.identidade.numero) });
    }
    for (const par of pares) {
      const token = `nfse-sequencia-cruzada:${emitente}|${deslocamento}|${par.numeroMunicipal}|${par.numeroNacional}`;
      for (const documento of [par.municipal, par.nacional]) {
        if (!tokensPorId.has(documento.id)) tokensPorId.set(documento.id, []);
        tokensPorId.get(documento.id).push(token);
      }
    }
  }
  return tokensPorId;
}

function chavesAcesso(documento) {
  return [...new Set([
    documento.identidade?.chave,
    ...(documento.identidade?.chavesAlternativas || []),
    documento.identidade?.chaveXml,
    documento.identidade?.chaveProtocolo,
  ].map(normalizar).filter(Boolean))].sort();
}

function chavePrimaria(documento) {
  return normalizar(documento.identidade?.chaveXml)
    || normalizar(documento.identidade?.chave)
    || normalizar(documento.identidade?.chaveProtocolo);
}

function fatosFortesIguais(a, b) {
  const campos = [
    [normalizar(a.emitente?.documento), normalizar(b.emitente?.documento)],
    [normalizar(a.modelo), normalizar(b.modelo)],
    [normalizar(a.identidade?.numero), normalizar(b.identidade?.numero)],
    [normalizar(a.identidade?.serie), normalizar(b.identidade?.serie)],
    [dia(a.datas?.emissao), dia(b.datas?.emissao)],
  ];
  if (campos.some(([va, vb]) => !va || !vb || va !== vb)) return false;
  const valorA = a.valores?.documentoCentavos;
  const valorB = b.valores?.documentoCentavos;
  return Number.isInteger(valorA) && Number.isInteger(valorB) && valorA === valorB;
}

function podemUnirPorChave(documentoA, documentoB, token) {
  const chaveToken = token.slice('chave:'.length);
  const primariaA = chavePrimaria(documentoA);
  const primariaB = chavePrimaria(documentoB);
  if (primariaA === chaveToken && primariaB === chaveToken) return true;
  return fatosFortesIguais(documentoA, documentoB);
}

function tokensIdentidade(documento) {
  const tokens = chavesAcesso(documento).map((chave) => `chave:${chave}`);
  if (String(documento.tipo || '').startsWith('nfse')) {
    const emitente = normalizar(documento.emitente?.documento);
    const numero = normalizar(documento.identidade?.numero);
    const verificacao = normalizar(documento.identidade?.codigoVerificacao);
    if (emitente && numero && verificacao) tokens.push(`nfse-verificacao:${emitente}|${numero}|${verificacao}`);
    const data = dia(documento.datas?.competencia) || dia(documento.datas?.emissao);
    const destinatario = normalizar(documento.destinatario?.documento);
    const valor = documento.valores?.documentoCentavos;
    if (emitente && numero && data && destinatario && Number.isInteger(valor)) {
      tokens.push(`nfse-fatos:${emitente}|${numero}|${data}|${destinatario}|${valor}`);
    }
  }
  tokens.push(`binario:${documento.sha256}|${documento.caminhoConteudo}`);
  return [...new Set(tokens)].sort();
}

function formarIdentidades(documentos) {
  const pais = documentos.map((_, indice) => indice);
  const achar = (indice) => {
    let atual = indice;
    while (pais[atual] !== atual) atual = pais[atual];
    while (pais[indice] !== indice) {
      const proximo = pais[indice]; pais[indice] = atual; indice = proximo;
    }
    return atual;
  };
  const unir = (a, b) => {
    const pa = achar(a); const pb = achar(b);
    if (pa !== pb) pais[Math.max(pa, pb)] = Math.min(pa, pb);
  };
  const indicesPorToken = new Map();
  const tokensCruzados = tokensSequenciaNfseCruzada(documentos);
  documentos.forEach((documento, indice) => {
    for (const token of [...tokensIdentidade(documento), ...(tokensCruzados.get(documento.id) || [])]) {
      if (!indicesPorToken.has(token)) indicesPorToken.set(token, []);
      indicesPorToken.get(token).push(indice);
    }
  });
  for (const [token, indices] of indicesPorToken) {
    if (!token.startsWith('chave:')) {
      for (let i = 1; i < indices.length; i += 1) unir(indices[0], indices[i]);
      continue;
    }
    const primarios = indices.filter((indice) => chavePrimaria(documentos[indice]) === token.slice('chave:'.length));
    const conjuntoPrimarios = new Set(primarios);
    for (let i = 1; i < primarios.length; i += 1) unir(primarios[0], primarios[i]);
    for (const indice of indices) {
      if (conjuntoPrimarios.has(indice)) continue;
      const referencia = primarios.find((candidato) => podemUnirPorChave(documentos[candidato], documentos[indice], token));
      if (referencia !== undefined) unir(referencia, indice);
    }
    if (!primarios.length) {
      const representantes = [];
      for (const indice of indices) {
        const referencia = representantes.find((candidato) => podemUnirPorChave(documentos[candidato], documentos[indice], token));
        if (referencia === undefined) representantes.push(indice);
        else unir(referencia, indice);
      }
    }
  }
  const componentes = new Map();
  documentos.forEach((documento, indice) => {
    const raiz = achar(indice);
    if (!componentes.has(raiz)) componentes.set(raiz, []);
    componentes.get(raiz).push(documento);
  });
  const criteriosPorRaiz = new Map();
  for (const [token, indices] of indicesPorToken) {
    if (indices.length > 1) {
      const indicesPorRaiz = new Map();
      for (const indice of indices) {
        const raiz = achar(indice);
        if (!indicesPorRaiz.has(raiz)) indicesPorRaiz.set(raiz, []);
        indicesPorRaiz.get(raiz).push(indice);
      }
      for (const [raiz, indicesUnidos] of indicesPorRaiz) {
        if (indicesUnidos.length < 2) continue;
        if (!criteriosPorRaiz.has(raiz)) criteriosPorRaiz.set(raiz, []);
        const unidos = indicesUnidos.map((indice) => documentos[indice]);
        criteriosPorRaiz.get(raiz).push({
          codigo: token.startsWith('chave:') ? 'CHAVE_DOCUMENTAL_COMUM'
            : token.startsWith('nfse-verificacao:') ? 'NFSE_PRESTADOR_NUMERO_VERIFICACAO'
              : token.startsWith('nfse-fatos:') ? 'NFSE_FATOS_DOCUMENTAIS_COMPLETOS'
                : token.startsWith('nfse-sequencia-cruzada:') ? 'NFSE_SEQUENCIA_CRUZADA_COMPROVADA'
                  : 'CONTEUDO_BINARIO_REPETIDO',
          identidade: token,
          documentoIds: unidos.map((item) => item.id).sort(),
        });
      }
    }
  }
  return [...componentes.entries()].map(([raiz, grupo]) => {
    const criterios = criteriosPorRaiz.get(raiz) || [];
    return { documentos: grupo, criterios: criterios.sort((a, b) => a.identidade.localeCompare(b.identidade)) };
  });
}

module.exports = {
  formarIdentidades, tokensIdentidade, tokensSequenciaNfseCruzada,
  chavesAcesso, chavePrimaria, fatosFortesIguais, podemUnirPorChave, normalizar, dia,
};
