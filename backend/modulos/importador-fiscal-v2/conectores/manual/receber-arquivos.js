'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { criarArquivoRecebido } = require('../../contratos/arquivo-recebido');
const { criarManifestoRecebimento } = require('../../contratos/manifesto-recebimento');
const { expandirZip, pareceZip, lerEntradaZip } = require('./expandir-pacote');

const LIMITES_PADRAO = Object.freeze({
  maxArquivos: 500000,
  maxBytesExpandidos: 12 * 1024 * 1024 * 1024,
  maxBytesArquivo: 512 * 1024 * 1024,
  maxProfundidadeZip: 4,
});

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function slugId(texto) {
  return crypto.createHash('sha256').update(String(texto)).digest('hex').slice(0, 20);
}

function mimeBruto(nome, bytes) {
  if (pareceZip(nome, bytes)) return 'application/zip';
  const inicio = Buffer.from(bytes).subarray(0, 256).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  if (inicio.startsWith('<')) return 'application/xml';
  if (/\.json$/i.test(nome)) return 'application/json';
  if (/\.(txt|csv)$/i.test(nome)) return 'text/plain';
  return 'application/octet-stream';
}

function criarLeitorDuravel(lerBytes, codigoErro = null) {
  if (codigoErro) {
    return async () => { throw new Error(`IMPORTADOR_V2_ARQUIVO_REJEITADO:${codigoErro}`); };
  }
  return async () => lerBytes();
}

function listarFisicos(caminhos) {
  const saida = [];
  const ocorrencias = [];
  caminhos.forEach((informado, indiceRaiz) => {
    const absoluto = path.resolve(informado);
    const alias = `${String(indiceRaiz + 1).padStart(3, '0')}-${path.basename(absoluto) || 'raiz'}`;
    if (!fs.existsSync(absoluto)) {
      ocorrencias.push({ codigo: 'CAMINHO_NAO_ENCONTRADO', raiz: alias });
      return;
    }
    const raizStat = fs.lstatSync(absoluto);
    const base = raizStat.isDirectory() ? absoluto : path.dirname(absoluto);
    const pilha = [absoluto];
    while (pilha.length) {
      const atual = pilha.pop();
      const stat = fs.lstatSync(atual);
      if (stat.isSymbolicLink()) {
        ocorrencias.push({ codigo: 'LINK_SIMBOLICO_NAO_SEGUIDO', caminhoRelativo: `${alias}/${path.relative(base, atual)}` });
        continue;
      }
      if (stat.isDirectory()) {
        const filhos = fs.readdirSync(atual).sort().reverse();
        for (const filho of filhos) pilha.push(path.join(atual, filho));
        continue;
      }
      if (!stat.isFile()) {
        ocorrencias.push({ codigo: 'TIPO_FS_NAO_SUPORTADO', caminhoRelativo: `${alias}/${path.relative(base, atual)}` });
        continue;
      }
      const relInterno = raizStat.isDirectory() ? path.relative(base, atual) : path.basename(atual);
      saida.push({
        absoluto: atual,
        nome: path.basename(atual),
        caminhoRelativo: `${alias}/${relInterno}`.replace(/\\/g, '/'),
        raiz: alias,
      });
    }
  });
  return { arquivos: saida, ocorrencias };
}

async function receberArquivosManuais({
  tenantId,
  empresaId,
  caminhos,
  agora = () => new Date(),
  limites = {},
} = {}) {
  if (!Array.isArray(caminhos) || caminhos.length === 0) {
    throw new Error('IMPORTADOR_V2_MANUAL_CAMINHOS_AUSENTES');
  }
  const cfg = { ...LIMITES_PADRAO, ...limites };
  const inicio = agora().toISOString();
  const caminhosResolvidos = caminhos.map((item) => path.resolve(item));
  const manifestoId = `man_${slugId(`${tenantId}|${empresaId}|${inicio}|${caminhosResolvidos.join('|')}`)}`;
  const fisicos = listarFisicos(caminhos);
  const arquivos = [];
  const pacotes = [];
  const ocorrencias = [...fisicos.ocorrencias];
  const primeiroPorHash = new Map();
  // O hash é calculado sobre estes bytes no recebimento. As etapas seguintes
  // devem ler exatamente o mesmo conteúdo, sem reabrir um ZIP inteiro para
  // cada entrada nem correr o risco de o arquivo físico mudar no meio do lote.
  // Conteúdos binariamente repetidos compartilham o mesmo Buffer imutável por
  // convenção; ArquivoRecebido sempre devolve uma cópia ao consumidor.
  const conteudoPorHash = new Map();
  let bytesExpandidos = 0;

  async function registrar({ nome, caminhoRelativo, fonte, lerBytes, bytesLidos = null, erroTecnico = null }) {
    if (arquivos.length >= cfg.maxArquivos) throw new Error('IMPORTADOR_V2_LIMITE_ARQUIVOS');
    let bytes = bytesLidos == null ? null : Buffer.from(bytesLidos);
    let erro = erroTecnico;
    if (bytes == null) {
      try {
        bytes = Buffer.from(await lerBytes());
      } catch (falha) {
        if (!erro) erro = { codigo: falha.code || 'ARQUIVO_ILEGIVEL', detalhe: String(falha.message || falha) };
      }
    }
    if (bytes && bytes.length > cfg.maxBytesArquivo) erro = { codigo: 'ARQUIVO_MUITO_GRANDE' };
    else if (bytes && bytes.length === 0) erro = { codigo: 'ARQUIVO_VAZIO' };
    const tamanhoBytes = bytes ? bytes.length : Number(fonte.tamanhoDeclarado) || 0;
    const hash = bytes ? sha256(bytes) : null;
    const posicao = arquivos.length;
    const id = `arq_${String(posicao + 1).padStart(8, '0')}_${(hash || slugId(caminhoRelativo)).slice(0, 12)}`;
    let estado = 'rejeitado_tecnico';
    let repeticaoDeId = null;
    if (!erro) {
      repeticaoDeId = primeiroPorHash.get(hash) || null;
      estado = repeticaoDeId ? 'repetido' : 'unico';
      if (!repeticaoDeId) primeiroPorHash.set(hash, id);
      if (!conteudoPorHash.has(hash)) conteudoPorHash.set(hash, bytes);
    }
    const bytesDuraveis = hash ? conteudoPorHash.get(hash) : null;
    const leitorDuravel = criarLeitorDuravel(bytesDuraveis ? async () => bytesDuraveis : lerBytes, erro?.codigo || null);
    const arquivo = criarArquivoRecebido({
      id, tenantId, empresaId, manifestoId, nome, caminhoRelativo,
      mime: bytes ? mimeBruto(nome, bytes) : 'application/octet-stream',
      tamanhoBytes, sha256: hash, posicao, fonte,
      recebidoEm: inicio,
      resultadoTecnico: erro
        ? { estado, codigo: erro.codigo, detalhe: erro.detalhe || null }
        : { estado, codigo: estado === 'unico' ? 'RECEBIDO' : 'CONTEUDO_REPETIDO' },
      repeticaoDeId,
    }, leitorDuravel);
    arquivos.push(arquivo);
    bytesExpandidos += tamanhoBytes;
    if (bytesExpandidos > cfg.maxBytesExpandidos) throw new Error('IMPORTADOR_V2_LIMITE_BYTES_EXPANDIDOS');
    return { arquivo, bytes, erro };
  }

  async function processar({ nome, caminhoRelativo, fonte, lerBytes, profundidade, bytesLidos = null }) {
    let bytes = bytesLidos == null ? null : Buffer.from(bytesLidos);
    try {
      if (bytes == null) bytes = Buffer.from(await lerBytes());
    } catch (erro) {
      await registrar({ nome, caminhoRelativo, fonte, lerBytes, erroTecnico: { codigo: erro.code || 'ARQUIVO_ILEGIVEL', detalhe: erro.message } });
      return;
    }
    if (!pareceZip(nome, bytes)) {
      await registrar({ nome, caminhoRelativo, fonte, lerBytes, bytesLidos: bytes });
      return;
    }
    if (profundidade > cfg.maxProfundidadeZip) {
      await registrar({ nome, caminhoRelativo, fonte, lerBytes, bytesLidos: bytes, erroTecnico: { codigo: 'ZIP_PROFUNDIDADE_EXCEDIDA' } });
      return;
    }
    let expansao;
    try { expansao = await expandirZip(bytes); } catch (erro) {
      await registrar({ nome, caminhoRelativo, fonte, lerBytes, bytesLidos: bytes, erroTecnico: { codigo: erro.code || 'ZIP_CORROMPIDO', detalhe: erro.message } });
      pacotes.push({ caminhoRelativo, estado: 'falhou', codigo: erro.code || 'ZIP_CORROMPIDO', entradas: 0 });
      return;
    }
    const { entradas, prefixBytesIgnorados } = expansao;
    const container = await registrar({ nome, caminhoRelativo, fonte, lerBytes, bytesLidos: bytes });
    pacotes.push({
      caminhoRelativo,
      arquivoId: container.arquivo.id,
      estado: 'expandido',
      entradas: entradas.length,
      profundidade,
      prefixBytesIgnorados,
    });
    for (const entrada of entradas) {
      const entradaNome = entrada.caminhoSeguro || path.basename(String(entrada.nomeOriginal || 'entrada')) || 'entrada';
      const nomeEntradaOriginal = String(entrada.nomeOriginal || '');
      const rel = `${caminhoRelativo}!/${entradaNome}`;
      const fonteEntrada = {
        tipo: 'entrada_zip',
        pacoteId: container.arquivo.id,
        entrada: nomeEntradaOriginal,
        profundidade,
        tamanhoDeclarado: entrada.tamanhoDeclarado,
      };
      const lerBytesEntrada = async () => lerEntradaZip(await lerBytes(), nomeEntradaOriginal);
      let bytesEntrada = null;
      try { bytesEntrada = await entrada.lerBytes(); } catch { /* o receptor registrará a falha */ }
      if (!entrada.caminhoSeguro) {
        await registrar({
          nome: entradaNome,
          caminhoRelativo: rel,
          fonte: fonteEntrada,
          lerBytes: lerBytesEntrada,
          bytesLidos: bytesEntrada,
          erroTecnico: { codigo: 'ZIP_CAMINHO_INSEGURO' },
        });
        continue;
      }
      await processar({
        nome: path.basename(entradaNome),
        caminhoRelativo: rel,
        fonte: fonteEntrada,
        lerBytes: lerBytesEntrada,
        profundidade: profundidade + 1,
        bytesLidos: bytesEntrada,
      });
    }
  }

  for (const item of fisicos.arquivos) {
    await processar({
      nome: item.nome,
      caminhoRelativo: item.caminhoRelativo,
      fonte: { tipo: 'arquivo_fs', raiz: item.raiz, profundidade: 0 },
      lerBytes: () => fs.promises.readFile(item.absoluto),
      profundidade: 1,
    });
  }

  const totais = {
    fontesRaiz: caminhos.length,
    arquivosFisicos: fisicos.arquivos.length,
    arquivosBrutos: arquivos.length,
    unicos: arquivos.filter((item) => item.resultadoTecnico.estado === 'unico').length,
    repetidos: arquivos.filter((item) => item.resultadoTecnico.estado === 'repetido').length,
    rejeitadosTecnicos: arquivos.filter((item) => item.resultadoTecnico.estado === 'rejeitado_tecnico').length,
    bytesBrutos: arquivos.reduce((total, item) => total + item.tamanhoBytes, 0),
    pacotes: pacotes.length,
    entradasPacote: arquivos.filter((item) => item.fonte.tipo === 'entrada_zip').length,
  };
  const estado = ocorrencias.some((item) => item.codigo === 'CAMINHO_NAO_ENCONTRADO')
    || pacotes.some((item) => item.estado === 'falhou') ? 'incompleto' : 'completo';
  return criarManifestoRecebimento({
    id: manifestoId,
    tenantId,
    empresaId,
    origem: 'manual',
    iniciadoEm: inicio,
    concluidoEm: agora().toISOString(),
    estado,
    solicitacao: { raizes: caminhos.map((item, i) => `${String(i + 1).padStart(3, '0')}-${path.basename(path.resolve(item)) || 'raiz'}`) },
    totais,
    pacotes,
    ocorrencias,
    arquivos,
  });
}

module.exports = { receberArquivosManuais, listarFisicos, LIMITES_PADRAO };
