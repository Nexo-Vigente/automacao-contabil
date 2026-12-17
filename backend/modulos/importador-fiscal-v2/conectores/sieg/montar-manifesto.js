'use strict';

const crypto = require('crypto');
const { criarArquivoRecebido } = require('../../contratos/arquivo-recebido');
const { criarManifestoRecebimento } = require('../../contratos/manifesto-recebimento');
const { TIPOS, consultarContagem } = require('./consultar-contagem');
const { baixarPaginas, interromperSePedido, TAKE_MAXIMO } = require('./baixar-paginas');
const { baixarEventos } = require('./baixar-eventos');
const { fatiarJanelas } = require('./fatiar-janelas');

const MAX_VARREDURAS_COBERTURA = 3;
const LIMITE_SUBDIVISAO_PRIORITARIA = 1000;
const MAX_PROFUNDIDADE_SUBJANELAS = 6;

function sha256(bytes) { return crypto.createHash('sha256').update(bytes).digest('hex'); }
function slugId(texto) { return sha256(Buffer.from(String(texto))).slice(0, 20); }

function ehAbort(erro) {
  return erro?.message === 'IMPORTADOR_V2_IMPORTACAO_ABORTADA';
}

function avisar(observar, evento) {
  if (typeof observar !== 'function') return;
  try { observar(evento); } catch { /* observação da tela */ }
}

function coberturaExata(cobertura) {
  return !!cobertura?.encerrou
    && Number(cobertura?.ausentes || 0) === 0
    && Number(cobertura?.excedentes || 0) === 0
    && Number(cobertura?.rejeitadosTecnicos || 0) === 0;
}

function mesclarVarreduras(primeira, adicional, esperado) {
  const itens = [...primeira.itens];
  const hashes = new Set();
  let rejeitadosTecnicos = 0;
  for (const item of itens) {
    const bytes = item.arquivo?.bytes;
    if (!bytes) { rejeitadosTecnicos += 1; continue; }
    const hash = sha256(Buffer.from(bytes));
    hashes.add(hash);
  }
  for (const item of adicional.itens) {
    const bytes = item.arquivo?.bytes;
    if (!bytes) { itens.push(item); rejeitadosTecnicos += 1; continue; }
    const hash = sha256(Buffer.from(bytes));
    if (hashes.has(hash)) continue;
    hashes.add(hash);
    itens.push(item);
  }
  const esperadoInteiro = Math.max(0, Math.trunc(Number(esperado) || 0));
  const cobertura = {
    esperado: esperadoInteiro,
    recebidosBrutos: itens.length,
    unicos: hashes.size,
    repetidos: itens.filter((item) => item.arquivo?.bytes).length - hashes.size,
    rejeitadosTecnicos,
    ausentes: Math.max(0, esperadoInteiro - hashes.size),
    excedentes: Math.max(0, hashes.size - esperadoInteiro),
    encerrou: hashes.size >= esperadoInteiro
      || (primeira.cobertura.encerrou && adicional.cobertura.encerrou),
  };
  const recuperouCobertura = coberturaExata(cobertura);
  const ocorrencias = [...primeira.ocorrencias, ...adicional.ocorrencias]
    .filter((item) => !(
      recuperouCobertura
      && [
        'SIEG_CONTAGEM_DIVERGENTE',
        'SIEG_PAGINA_REPETIDA',
        'SIEG_LIMITE_PAGINAS',
        'SIEG_FALHA_REQUISICAO',
      ].includes(item.codigo)
    ));
  if (cobertura.ausentes || cobertura.excedentes) {
    ocorrencias.push({ codigo: 'SIEG_CONTAGEM_DIVERGENTE', ...cobertura });
  }
  return {
    itens,
    tentativas: [...primeira.tentativas, ...adicional.tentativas],
    ocorrencias,
    cobertura,
  };
}

function dataIsoUtc(valor) {
  const data = new Date(`${String(valor || '').slice(0, 10)}T00:00:00.000Z`);
  return Number.isNaN(data.getTime()) ? null : data;
}

function isoDia(data) {
  return data.toISOString().slice(0, 10);
}

function janelaMesSeguinte(fim) {
  const data = dataIsoUtc(fim);
  if (!data) throw new Error('IMPORTADOR_V2_SIEG_FIM_INVALIDO');
  const inicio = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 1, 1));
  const fimMes = new Date(Date.UTC(data.getUTCFullYear(), data.getUTCMonth() + 2, 0));
  return { inicio: isoDia(inicio), fim: isoDia(fimMes), escopoEvento: 'posterior' };
}

function dividirJanela(janela) {
  const inicio = dataIsoUtc(janela?.inicio);
  const fim = dataIsoUtc(janela?.fim);
  if (!inicio || !fim || inicio.getTime() >= fim.getTime()) return null;
  const dias = Math.floor((fim.getTime() - inicio.getTime()) / 86400000);
  const fimEsquerda = new Date(inicio.getTime() + Math.floor(dias / 2) * 86400000);
  const inicioDireita = new Date(fimEsquerda.getTime() + 86400000);
  return [
    { inicio: isoDia(inicio), fim: isoDia(fimEsquerda) },
    { inicio: isoDia(inicioDireita), fim: isoDia(fim) },
  ];
}

function recalcularCobertura(resultado, esperado) {
  const hashes = resultado.itens
    .filter((item) => item.arquivo?.bytes)
    .map((item) => sha256(Buffer.from(item.arquivo.bytes)));
  const unicos = new Set(hashes).size;
  const esperadoInteiro = Math.max(0, Math.trunc(Number(esperado) || 0));
  return {
    ...resultado,
    cobertura: {
      ...resultado.cobertura,
      esperado: esperadoInteiro,
      recebidosBrutos: resultado.itens.length,
      unicos,
      repetidos: hashes.length - unicos,
      rejeitadosTecnicos: resultado.itens.length - hashes.length,
      ausentes: Math.max(0, esperadoInteiro - unicos),
      excedentes: Math.max(0, unicos - esperadoInteiro),
      encerrou: unicos >= esperadoInteiro,
    },
  };
}

async function baixarPorSubjanelas({
  transporte, tipo, cnpj, sentido, janela, esperado, take, maxPaginas,
  deveAbortar, profundidade = 0,
} = {}) {
  const partes = dividirJanela(janela);
  if (!partes || profundidade >= MAX_PROFUNDIDADE_SUBJANELAS) return null;
  let combinado = null;
  const partesContadas = [];

  // Primeiro reconciliamos as contagens das duas metades. Se a soma já não
  // fecha com a janela-pai, aprofundar a árvore só multiplica chamadas sobre
  // uma fotografia mutável da fonte e não produz prova de cobertura.
  for (const parte of partes) {
    interromperSePedido(deveAbortar);
    const contagem = await consultarContagem({
      transporte, cnpj, sentido, inicio: parte.inicio, fim: parte.fim,
    });
    partesContadas.push({
      parte,
      esperadoParte: contagem.contagens[TIPOS[tipo]] || 0,
      tentativas: (contagem.tentativas || [contagem.tentativa]).filter(Boolean),
    });
  }
  const somaEsperados = partesContadas.reduce((soma, item) => soma + item.esperadoParte, 0);
  const esperadoInteiro = Math.max(0, Math.trunc(Number(esperado) || 0));
  if (somaEsperados !== esperadoInteiro) {
    return {
      itens: [],
      tentativas: partesContadas.flatMap((item) => item.tentativas),
      ocorrencias: [{
        codigo: 'SIEG_CONTAGEM_SUBJANELAS_DIVERGENTE',
        esperadoOriginal: esperadoInteiro,
        esperadoSubjanelas: somaEsperados,
        tipo: Number(tipo), sentido, janela,
      }],
      cobertura: {
        esperado: esperadoInteiro, recebidosBrutos: 0, unicos: 0, repetidos: 0,
        rejeitadosTecnicos: 0, ausentes: esperadoInteiro, excedentes: 0, encerrou: false,
        criterioCobertura: 'subjanelas_rejeitadas_por_contagem', subjanelas: partes.length,
      },
      quantidadeSubjanelas: partes.length,
      somaEsperadosSubjanelas: somaEsperados,
    };
  }

  let quantidadeSubjanelas = partes.length;

  for (const { parte, esperadoParte, tentativas } of partesContadas) {
    interromperSePedido(deveAbortar);
    let resultado = await baixarPaginas({
      transporte, tipo, cnpj, sentido, inicio: parte.inicio, fim: parte.fim,
      esperado: esperadoParte, take, maxPaginas, deveAbortar,
    });
    resultado.tentativas = [
      ...tentativas,
      ...resultado.tentativas,
    ];

    if (resultado.cobertura.ausentes > 0 && resultado.cobertura.rejeitadosTecnicos === 0) {
      const menor = await baixarPorSubjanelas({
        transporte, tipo, cnpj, sentido, janela: parte, esperado: esperadoParte,
        take, maxPaginas, deveAbortar, profundidade: profundidade + 1,
      });
      if (menor) {
        resultado = mesclarVarreduras(resultado, menor, esperadoParte);
        resultado.quantidadeSubjanelas = (menor.quantidadeSubjanelas || 0) + 1;
      }
    }

    combinado = combinado
      ? mesclarVarreduras(combinado, resultado, somaEsperados)
      : resultado;
    quantidadeSubjanelas += resultado.quantidadeSubjanelas || 0;
  }

  combinado = recalcularCobertura(combinado, esperado);
  combinado.quantidadeSubjanelas = quantidadeSubjanelas;
  combinado.somaEsperadosSubjanelas = somaEsperados;
  combinado.cobertura = {
    ...combinado.cobertura,
    criterioCobertura: 'subjanelas_reconciliadas',
    subjanelas: quantidadeSubjanelas,
  };
  if (combinado.cobertura.ausentes || combinado.cobertura.excedentes) {
    combinado.ocorrencias.push({
      codigo: 'SIEG_CONTAGEM_DIVERGENTE', tipo: Number(tipo), sentido,
      ...combinado.cobertura,
    });
  }
  return combinado;
}

async function receberArquivosSieg({
  tenantId, empresaId, cnpj, inicio, fim, transporte,
  tipos = [1, 2, 3, 4, 5], sentidos = ['saida', 'entrada'], consultasEventos = [],
  take = TAKE_MAXIMO, maxPaginas, agora = () => new Date(),
  observar = null, deveAbortar = null,
  limiteSubdivisaoPrioritaria = LIMITE_SUBDIVISAO_PRIORITARIA,
} = {}) {
  if (!String(tenantId || '').trim()) throw new Error('IMPORTADOR_V2_TENANT_AUSENTE');
  if (!String(empresaId || '').trim()) throw new Error('IMPORTADOR_V2_EMPRESA_AUSENTE');
  const janelas = fatiarJanelas(inicio, fim);
  if (!Array.isArray(tipos) || !tipos.length || tipos.some((tipo) => !TIPOS[Number(tipo)])) {
    throw new Error('IMPORTADOR_V2_SIEG_TIPOS_INVALIDOS');
  }
  if (!Array.isArray(sentidos) || !sentidos.length) throw new Error('IMPORTADOR_V2_SIEG_SENTIDOS_AUSENTES');
  if (sentidos.some((sentido) => !['saida', 'entrada'].includes(sentido))) throw new Error('IMPORTADOR_V2_SIEG_SENTIDOS_INVALIDOS');
  if (!Array.isArray(consultasEventos) || consultasEventos.some((item) => !TIPOS[Number(item?.tipo)] || !['saida', 'entrada'].includes(item?.sentido || 'saida'))) {
    throw new Error('IMPORTADOR_V2_SIEG_EVENTOS_INVALIDOS');
  }

  const iniciadoEm = agora().toISOString();
  const manifestoId = `sieg_${slugId(`${tenantId}|${empresaId}|${cnpj}|${inicio}|${fim}|${iniciadoEm}`)}`;
  const arquivos = [];
  const ocorrencias = [];
  const tentativas = [];
  const coberturas = [];
  const primeiroPorHash = new Map();

  function registrar(item, contexto) {
    const bytes = item.arquivo.bytes ? Buffer.from(item.arquivo.bytes) : null;
    const hash = bytes ? sha256(bytes) : null;
    const posicao = arquivos.length;
    const id = `arq_${String(posicao + 1).padStart(8, '0')}_${(hash || slugId(`${contexto.endpoint}|${contexto.skip}|${item.indice}`)).slice(0, 12)}`;
    const repeticaoDeId = hash ? (primeiroPorHash.get(hash) || null) : null;
    const estado = !bytes ? 'rejeitado_tecnico' : (repeticaoDeId ? 'repetido' : 'unico');
    if (hash && !repeticaoDeId) primeiroPorHash.set(hash, id);
    const caminhoRelativo = [
      'sieg', `${contexto.inicio}_${contexto.fim}`, contexto.sentido, `tipo-${contexto.tipo}`, contexto.endpoint,
      `skip-${String(item.skip).padStart(8, '0')}`,
      `${String(item.indice + 1).padStart(3, '0')}-${item.arquivo.nome}`,
    ].join('/');
    const arquivo = criarArquivoRecebido({
      id, tenantId, empresaId, manifestoId, origem: 'sieg',
      nome: item.arquivo.nome, caminhoRelativo,
      mime: 'application/xml', tamanhoBytes: bytes?.length || 0, sha256: hash, posicao,
      fonte: {
        tipo: 'api_sieg', endpoint: contexto.endpoint, tipoXml: Number(contexto.tipo), sentido: contexto.sentido,
        escopoEvento: contexto.escopoEvento || null,
      },
      requisicao: {
        endpoint: contexto.endpoint, tipoXml: Number(contexto.tipo), sentido: contexto.sentido,
        escopoEvento: contexto.escopoEvento || null,
      },
      janela: { inicio: contexto.inicio, fim: contexto.fim }, pagina: item.pagina, take: item.take, skip: item.skip,
      recebidoEm: iniciadoEm,
      resultadoTecnico: bytes
        ? { estado, codigo: repeticaoDeId ? 'CONTEUDO_REPETIDO' : 'RECEBIDO' }
        : { estado, codigo: item.arquivo.erro || 'SIEG_ITEM_SEM_BYTES' },
      repeticaoDeId,
    }, bytes
      ? async () => Buffer.from(bytes)
      : async () => { throw new Error(`IMPORTADOR_V2_ARQUIVO_REJEITADO:${item.arquivo.erro || 'SIEG_ITEM_SEM_BYTES'}`); });
    arquivos.push(arquivo);
  }

  const janelasEventos = consultasEventos.length
    ? [
      ...janelas.map((janela) => ({ ...janela, escopoEvento: 'principal' })),
      janelaMesSeguinte(fim),
    ]
    : [];
  for (const janela of janelas) {
    for (const sentido of sentidos) {
      interromperSePedido(deveAbortar);
      let contagem;
      try {
        avisar(observar, { fase: 'contagem', estado: 'procurando', sentido, inicio: janela.inicio, fim: janela.fim });
        contagem = await consultarContagem({ transporte, cnpj, sentido, inicio: janela.inicio, fim: janela.fim });
        tentativas.push(...(contagem.tentativas || [contagem.tentativa]).filter(Boolean));
        const totalContagem = Object.values(contagem.contagens).reduce((soma, valor) => soma + valor, 0);
        avisar(observar, { fase: 'contagem', estado: 'ok', sentido, inicio: janela.inicio, fim: janela.fim, totalContagem });
      } catch (erro) {
        if (ehAbort(erro)) throw erro;
        if (Array.isArray(erro.tentativasSieg) && erro.tentativasSieg.length) {
          tentativas.push(...erro.tentativasSieg);
        } else if (erro.tentativaSieg) {
          tentativas.push(erro.tentativaSieg);
        }
        ocorrencias.push({ codigo: erro.message, etapa: 'contagem', sentido, janela });
        continue;
      }
      for (const tipoInformado of tipos) {
        const tipo = Number(tipoInformado);
        const esperado = contagem.contagens[TIPOS[tipo]] || 0;
        interromperSePedido(deveAbortar);
        try {
          let resultado = await baixarPaginas({
            transporte, tipo, cnpj, sentido, inicio: janela.inicio, fim: janela.fim, esperado, take, maxPaginas, deveAbortar,
            observar: (pagina) => avisar(observar, {
              fase: 'documentos', estado: 'procurando', tipo, sentido, inicio: janela.inicio, fim: janela.fim, esperado,
              pagina: pagina.pagina, recebidos: pagina.recebidos,
              nestaPagina: pagina.quando === 'depois' ? pagina.nestaPagina : 0,
            }),
          });
          let varreduras = 1;
          const subdivisaoPrioritaria = esperado >= limiteSubdivisaoPrioritaria
            && !!dividirJanela(janela);
          while (
            resultado.cobertura.ausentes > 0
            && resultado.cobertura.rejeitadosTecnicos === 0
            && !subdivisaoPrioritaria
            && varreduras < MAX_VARREDURAS_COBERTURA
          ) {
            const unicosAntes = resultado.cobertura.unicos;
            avisar(observar, {
              fase: 'correcao_cobertura', estado: 'procurando', tipo, sentido,
              inicio: janela.inicio, fim: janela.fim, esperado,
              recebidos: unicosAntes, pagina: varreduras + 1,
            });
            const adicional = await baixarPaginas({
              transporte, tipo, cnpj, sentido, inicio: janela.inicio, fim: janela.fim,
              esperado, take, maxPaginas, deveAbortar,
            });
            resultado = mesclarVarreduras(resultado, adicional, esperado);
            varreduras += 1;
            if (resultado.cobertura.unicos <= unicosAntes) {
              break;
            }
          }
          if (
            resultado.cobertura.ausentes > 0
            && resultado.cobertura.rejeitadosTecnicos === 0
            && dividirJanela(janela)
          ) {
            avisar(observar, {
              fase: 'correcao_cobertura', estado: 'procurando', tipo, sentido,
              inicio: janela.inicio, fim: janela.fim, esperado,
              recebidos: resultado.cobertura.unicos, pagina: 'subjanelas',
            });
            const subdividido = await baixarPorSubjanelas({
              transporte, tipo, cnpj, sentido, janela, esperado, take, maxPaginas, deveAbortar,
            });
            if (subdividido) {
              resultado = mesclarVarreduras(resultado, subdividido, esperado);
              resultado.cobertura = {
                ...resultado.cobertura,
                criterioCobertura: subdividido.cobertura.criterioCobertura,
                subjanelas: subdividido.cobertura.subjanelas,
              };
            }
          }
          tentativas.push(...resultado.tentativas);
          ocorrencias.push(...resultado.ocorrencias);
          coberturas.push({ tipo, rotulo: TIPOS[tipo], sentido, janela, varreduras, ...resultado.cobertura });
          resultado.itens.forEach((item) => registrar(item, { endpoint: 'baixar-xmls', tipo, sentido, inicio: janela.inicio, fim: janela.fim }));
          avisar(observar, {
            fase: 'documentos', estado: 'ok', tipo, sentido, inicio: janela.inicio, fim: janela.fim, esperado,
            recebidos: resultado.cobertura.recebidosBrutos,
          });
        } catch (erro) {
          if (ehAbort(erro)) throw erro;
          ocorrencias.push({ codigo: erro.message, etapa: 'documentos', tipo, sentido, janela });
          coberturas.push({ tipo, rotulo: TIPOS[tipo], sentido, janela, esperado, recebidosBrutos: 0, unicos: 0, repetidos: 0, rejeitadosTecnicos: 0, ausentes: esperado, excedentes: 0, encerrou: false });
        }
      }
    }
  }

  for (const janela of janelasEventos) {
    for (const consulta of consultasEventos) {
      const sentidoEvento = consulta.sentido || 'saida';
      interromperSePedido(deveAbortar);
      try {
        const resultado = await baixarEventos({
        transporte, cnpj, inicio: janela.inicio, fim: janela.fim, take, maxPaginas, deveAbortar,
        tipo: consulta.tipo, tipoEvento: consulta.tipoEvento, sentido: sentidoEvento,
        observar: (pagina) => avisar(observar, {
          fase: 'eventos', estado: 'procurando', tipo: Number(consulta.tipo), tipoEvento: consulta.tipoEvento,
          sentido: sentidoEvento, inicio: janela.inicio, fim: janela.fim,
          pagina: pagina.pagina, recebidos: pagina.recebidos,
          nestaPagina: pagina.quando === 'depois' ? pagina.nestaPagina : 0,
        }),
      });
      tentativas.push(...resultado.tentativas);
      ocorrencias.push(...resultado.ocorrencias);
      resultado.itens.forEach((item) => registrar(item, {
        endpoint: 'baixar-eventos', tipo: Number(consulta.tipo), sentido: sentidoEvento,
        inicio: janela.inicio, fim: janela.fim, escopoEvento: janela.escopoEvento,
      }));
      avisar(observar, {
        fase: 'eventos', estado: 'ok', tipo: Number(consulta.tipo), tipoEvento: consulta.tipoEvento,
        sentido: sentidoEvento, inicio: janela.inicio, fim: janela.fim, recebidos: resultado.itens.length,
      });
    } catch (erro) {
      if (ehAbort(erro)) throw erro;
      ocorrencias.push({ codigo: erro.message, etapa: 'eventos', tipo: Number(consulta.tipo), sentido: sentidoEvento, janela });
      }
    }
  }

  const totais = {
    consultasContagem: tentativas.filter((item) => item.endpoint === 'contar-xmls').length,
    paginasDocumentos: tentativas.filter((item) => item.endpoint === 'baixar-xmls').length,
    paginasEventos: tentativas.filter((item) => item.endpoint === 'baixar-eventos').length,
    esperadosContagem: coberturas.reduce((total, item) => total + item.esperado, 0),
    ausentesContagem: coberturas.reduce((total, item) => total + item.ausentes, 0),
    excedentesContagem: coberturas.reduce((total, item) => total + item.excedentes, 0),
    arquivosBrutos: arquivos.length,
    arquivosDocumentos: arquivos.filter((item) => item.fonte?.endpoint === 'baixar-xmls').length,
    arquivosEventos: arquivos.filter((item) => item.fonte?.endpoint === 'baixar-eventos').length,
    unicos: arquivos.filter((item) => item.resultadoTecnico.estado === 'unico').length,
    repetidos: arquivos.filter((item) => item.resultadoTecnico.estado === 'repetido').length,
    rejeitadosTecnicos: arquivos.filter((item) => item.resultadoTecnico.estado === 'rejeitado_tecnico').length,
    bytesBrutos: arquivos.reduce((total, item) => total + item.tamanhoBytes, 0),
  };
  const incompleto = ocorrencias.length > 0 || coberturas.some((item) => !item.encerrou || item.ausentes || item.excedentes);
  return criarManifestoRecebimento({
    id: manifestoId, tenantId, empresaId, origem: 'sieg', iniciadoEm,
    concluidoEm: agora().toISOString(), estado: incompleto ? 'incompleto' : 'completo',
    solicitacao: {
      cnpj: String(cnpj).replace(/\D/g, ''), inicio, fim, janelas, janelasEventos,
      tipos: tipos.map(Number), sentidos,
      take: Math.min(Math.max(1, Number(take) || TAKE_MAXIMO), TAKE_MAXIMO), consultasEventos,
    },
    totais, pacotes: [], ocorrencias, arquivos,
    coberturas, tentativas,
  });
}

module.exports = {
  receberArquivosSieg, mesclarVarreduras, dividirJanela, baixarPorSubjanelas,
  janelaMesSeguinte, MAX_VARREDURAS_COBERTURA, LIMITE_SUBDIVISAO_PRIORITARIA,
};
