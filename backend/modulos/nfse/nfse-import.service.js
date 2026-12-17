/**
 * Importação de NFS-e por API — orquestrador com PROVIDER trocável no .env.
 *
 * NFSE_IMPORT_PROVIDER = adn (default, GRÁTIS) | (futuros: plugnotas, focus, nfeio…)
 * NFSE_ADN_HOM = true → ambiente de homologação do ADN.
 *
 * Fluxo:
 *  1. coletarNotasApi → cert A1 → provider puxa XML (NSU) → classifica (emitida/tomada/cancelada).
 *  2. previewApi → agrupa por competência (o contador ESCOLHE o período antes de gravar).
 *  3. importarViaApi({ competencias }) → grava só as selecionadas (reusa importarNotaParsed).
 *
 * PRECISÃO: só EMITIDAS pela empresa contam (tomada = despesa);
 * cancelamento vem como EVENTO separado; chave no atributo Id="NFS…"; valor formato nacional.
 */
const { pool } = require('../../config/database');
const certService = require('../serpro/empresa-certificado.service');
const faturamento = require('../financeiro/faturamento.service');
const faturamentoImportacao = require('../financeiro/faturamento-importacao.service');
const faturamentoImportLog = require('../financeiro/faturamento-import-log.service');
const { parseNfseXml } = require('../../utils/nfseXmlParse');
const { decryptFaturamentoRow } = require('../../utils/encryptFields');
const adn = require('./nfse-adn.service');

/** Log é observação pura — nunca derruba nem altera a importação. */
async function safeLog(fn) {
  try {
    await fn();
  } catch (logErr) {
    console.warn('[nfse-import] log de importação falhou (ignorado):', logErr.message);
  }
}

/** Abre a sessão de log com rede de segurança extra (protege até throw síncrono). */
async function abrirSessaoLogSegura(args) {
  try {
    return await faturamentoImportLog.abrirSessao(args);
  } catch (err) {
    console.warn('[nfse-import] log de importação (abrirSessao) falhou (ignorado):', err.message);
    return null;
  }
}

function providerAtual() {
  return String(process.env.NFSE_IMPORT_PROVIDER || 'adn').toLowerCase();
}

async function getUltimoNsu(empresaId, provider) {
  const r = await pool.query(
    'SELECT ultimo_nsu FROM empresa_nfse_sync WHERE empresa_id = $1 AND provider = $2',
    [empresaId, provider]
  );
  return r.rows[0] ? Number(r.rows[0].ultimo_nsu) : 0;
}

async function salvarNsu(empresaId, provider, nsu, qtd) {
  await pool.query(
    `INSERT INTO empresa_nfse_sync (empresa_id, provider, ultimo_nsu, ultima_qtd, sincronizado_em)
       VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (empresa_id, provider)
       DO UPDATE SET ultimo_nsu = EXCLUDED.ultimo_nsu, ultima_qtd = EXCLUDED.ultima_qtd, sincronizado_em = NOW()`,
    [empresaId, provider, Number(nsu) || 0, Number(qtd) || 0]
  );
}

function normalizarCompetencias(lista) {
  if (!Array.isArray(lista)) return [];
  return [...new Set(lista.map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)).filter((c) => c.length === 6))].slice(0, 36);
}

/**
 * NFS-e emitidas que JÁ estão na plataforma para as competências pedidas (qualquer origem).
 * A tela precisa mostrá-las: o ADN é incremental (NSU) e não reenvia o que já foi baixado.
 */
async function notasEmitidasNaPlataforma(empresaId, competencias) {
  const comps = normalizarCompetencias(competencias);
  if (!comps.length) return [];
  const r = await pool.query(
    `SELECT id, competencia, situacao, origem, sentido, numero_nfse, chave_acesso, data_emissao,
            tomador_doc, tomador_nome, valor_servico, valor_receita, apenas_contabil, impacta_faturamento
       FROM empresa_faturamento_notas
      WHERE empresa_id = $1 AND competencia = ANY($2::text[])
        AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true`,
    [empresaId, comps]
  );
  return r.rows.map((row) => {
    const dec = decryptFaturamentoRow(row);
    return {
      id: dec.id,
      competencia: String(dec.competencia || ''),
      chave: dec.chave_acesso || null,
      numero: dec.numero_nfse || null,
      dataEmissao: dec.data_emissao ? new Date(dec.data_emissao).toISOString().slice(0, 10) : null,
      tomadorNome: dec.tomador_nome || null,
      tomadorDoc: dec.tomador_doc || null,
      valor: Number(dec.valor_receita ?? dec.valor_servico) || 0,
      situacao: dec.situacao === 'cancelada' ? 'cancelada' : 'ativa',
      apenasContabil: !!dec.apenas_contabil,
      origem: dec.origem || null,
    };
  });
}

/** Separa eventos de cancelamento, parseia e classifica (emitida × tomada). */
function classificarXmls(xmls, cnpjEmpresa) {
  const nfseDocs = [];
  const chavesCanceladas = new Set();
  for (const xml of xmls) {
    const ehEvento = /<(\w+:)?evento[\s>]/i.test(xml) || /Cancelamento de NFS-?e/i.test(xml);
    if (ehEvento) {
      if (/[Cc]ancelamento/.test(xml)) {
        const ch = (xml.match(/<(?:\w+:)?chNFSe>\s*([\dA-Za-z]+)\s*</) || [])[1];
        if (ch) chavesCanceladas.add(ch.trim());
      }
      continue;
    }
    nfseDocs.push(xml);
  }

  const notas = [];
  let erros = 0;
  for (const xml of nfseDocs) {
    let parsed;
    try { parsed = parseNfseXml(xml); } catch { erros += 1; continue; }
    if (!parsed || !parsed.chave_acesso) { erros += 1; continue; }
    const prest = String(parsed.prestador_doc || '').replace(/\D/g, '');
    const ehTomada = !!(cnpjEmpresa && prest && prest !== cnpjEmpresa);
    const cancelada = chavesCanceladas.has(parsed.chave_acesso);
    notas.push({
      parsed,
      xml,
      chave: parsed.chave_acesso,
      competencia: parsed.competencia,
      valor: Number(parsed.valor_servico) || 0,
      ehTomada,
      cancelada,
    });
  }
  return { notas, chavesCanceladas, erros };
}

/**
 * Busca no provider e CLASSIFICA os documentos, SEM gravar. Base do preview e do import.
 *
 * O ADN é incremental: a partir do último NSU salvo ele só devolve documentos NOVOS. Uma nota
 * emitida baixada numa consulta anterior (inclusive de competência que ficou fora da seleção)
 * não volta. Por isso, quando uma competência pedida fica sem nota emitida — nem no lote novo,
 * nem já gravada na plataforma — refazemos a consulta desde o NSU 0: ou a nota aparece, ou a
 * consulta completa prova a ausência (base do ZERADO). Consulta truncada nunca prova ausência.
 */
async function coletarNotasApi(userId, empresaId, { competenciasAlvo = [] } = {}) {
  const provider = providerAtual();
  if (provider !== 'adn') {
    const e = new Error(`Provider NFS-e "${provider}" ainda não implementado. Use NFSE_IMPORT_PROVIDER=adn.`);
    e.status = 400;
    throw e;
  }
  const cred = await certService.obterCredenciaisAtivas(empresaId, userId);
  if (!cred) {
    const e = new Error('Empresa sem certificado A1 ativo. Suba o certificado no cadastro da empresa antes de importar.');
    e.status = 400;
    throw e;
  }

  const desdeNsu = await getUltimoNsu(empresaId, provider);
  const homolog = process.env.NFSE_ADN_HOM === 'true';
  const cnpjEmpresa = String(cred.cnpjEmpresa || '').replace(/\D/g, '');
  const buscar = (nsu) => adn.sincronizar({
    pfxBuffer: cred.pfxBuffer,
    senha: cred.senha,
    desdeNsu: nsu,
    homolog,
    cnpj: cnpjEmpresa,
  });

  let res = await buscar(desdeNsu);
  if (res.erro && !res.xmls.length) {
    const e = new Error(res.erro);
    e.status = 502;
    throw e;
  }
  let consultaCompleta = desdeNsu === 0 && !res.erro && res.completo !== false;
  let varreduraDesdeZero = desdeNsu === 0;
  let cls = classificarXmls(res.xmls, cnpjEmpresa);

  const alvo = normalizarCompetencias(competenciasAlvo);
  const naPlataforma = alvo.length ? await notasEmitidasNaPlataforma(empresaId, alvo) : [];
  const compsComEmitida = new Set([
    ...cls.notas.filter((n) => !n.ehTomada).map((n) => String(n.competencia)),
    ...naPlataforma.map((n) => n.competencia),
  ]);
  const semNota = alvo.filter((c) => !compsComEmitida.has(c));

  if (semNota.length && desdeNsu > 0) {
    const full = await buscar(0);
    if (!(full.erro && !full.xmls.length)) {
      // superset: a varredura do zero contém o lote incremental; une por segurança se truncou
      res = {
        ...full,
        xmls: [...new Set([...full.xmls, ...res.xmls])],
        ultimoNsu: Math.max(Number(full.ultimoNsu) || 0, Number(res.ultimoNsu) || 0),
      };
      cls = classificarXmls(res.xmls, cnpjEmpresa);
      varreduraDesdeZero = true;
      consultaCompleta = !full.erro && full.completo !== false;
    }
  }

  return {
    provider,
    cnpjEmpresa,
    desdeNsu,
    ultimoNsu: res.ultimoNsu,
    status: res.status,
    erroConexao: res.erro || null,
    docsTotal: res.xmls.length,
    chavesCanceladas: cls.chavesCanceladas,
    notas: cls.notas,
    errosParse: cls.erros,
    naPlataforma,
    varreduraDesdeZero,
    consultaCompleta,
  };
}

/**
 * Preview: o que o ADN tem + o que já está na plataforma, agrupado por competência, pra o
 * contador ESCOLHER. Não grava. `competencias` = AAAAMM[] do período pedido na tela.
 */
async function previewApi(userId, empresaId, { competencias } = {}) {
  const c = await coletarNotasApi(userId, empresaId, { competenciasAlvo: competencias });
  const chavesNaPlataforma = new Set(c.naPlataforma.map((n) => n.chave).filter(Boolean));
  const porComp = new Map();
  const grupo = (k) => porComp.get(k) || { competencia: k, ativas: 0, valor: 0, canceladas: 0, jaImportadas: 0, notas: [] };
  const tomadasNotas = [];
  let tomadas = 0;
  for (const n of c.notas) {
    if (n.ehTomada) {
      tomadas += 1;
      const desc = String(n.parsed.descricao_servico || '')
        .replace(/\s+/g, ' ')
        .replace(/^(?:0+\s*)+/, '')
        .trim();
      tomadasNotas.push({
        chave: n.chave,
        numero: n.parsed.numero_nfse || null,
        dataEmissao: n.parsed.data_emissao || null,
        competencia: n.competencia || null,
        prestadorNome: n.parsed.prestador_nome || null,
        prestadorDoc: n.parsed.prestador_doc || null,
        descricao: desc ? desc.slice(0, 240) : null,
        valor: n.valor,
        situacao: n.cancelada ? 'cancelada' : 'ativa',
      });
      continue;
    }
    const k = n.competencia || '?';
    const g = grupo(k);
    const jaImportada = chavesNaPlataforma.has(n.chave);
    if (n.cancelada) g.canceladas += 1;
    else { g.ativas += 1; g.valor += n.valor; }
    if (jaImportada) g.jaImportadas += 1;
    g.notas.push({
      chave: n.chave,
      numero: n.parsed.numero_nfse || null,
      dataEmissao: n.parsed.data_emissao || null,
      tomadorNome: n.parsed.tomador_nome || null,
      tomadorDoc: n.parsed.tomador_doc || null,
      valor: n.valor,
      situacao: n.cancelada ? 'cancelada' : 'ativa',
      jaImportada,
    });
    porComp.set(k, g);
  }
  // Emitidas que já estão gravadas (qualquer origem) e o ADN não reenviou neste lote.
  const chavesAdn = new Set(c.notas.map((n) => n.chave));
  for (const n of c.naPlataforma) {
    if (n.chave && chavesAdn.has(n.chave)) continue;
    const g = grupo(n.competencia);
    if (n.situacao === 'cancelada') g.canceladas += 1;
    else if (!n.apenasContabil) { g.ativas += 1; g.valor += n.valor; }
    g.jaImportadas += 1;
    g.notas.push({ ...n, jaImportada: true });
    porComp.set(n.competencia, g);
  }
  const competenciasOut = [...porComp.values()]
    .map((g) => ({
      ...g,
      valor: Math.round(g.valor * 100) / 100,
      notas: g.notas.sort((a, b) => String(b.dataEmissao || '').localeCompare(String(a.dataEmissao || ''))),
    }))
    .sort((a, b) => String(b.competencia).localeCompare(String(a.competencia)));
  return {
    provider: c.provider,
    competencias: competenciasOut,
    tomadas,
    tomadasNotas: tomadasNotas.sort((a, b) => String(b.dataEmissao || '').localeCompare(String(a.dataEmissao || ''))),
    errosParse: c.errosParse,
    documentosIgnorados: c.errosParse,
    docsTotal: c.docsTotal,
    status: c.status,
    varreduraDesdeZero: c.varreduraDesdeZero,
    // ZERADO só com consulta completa do histórico: lote incremental não prova ausência.
    podeZerar: c.consultaCompleta,
    aviso: c.erroConexao || (competenciasOut.length === 0
      ? 'Nenhuma nota emitida pela empresa no ADN (município pode não compartilhar, ou nada emitido).'
      : null),
  };
}

/** Importa as NFS-e — só as competências selecionadas (se `competencias` vazio, importa todas). */
async function importarViaApi(userId, empresaId, { competencias } = {}) {
  const filtro = Array.isArray(competencias) && competencias.length
    ? new Set(normalizarCompetencias(competencias))
    : null;
  const c = await coletarNotasApi(userId, empresaId, { competenciasAlvo: filtro ? [...filtro] : [] });
  let notasForaDoFiltro = 0; // notas do lote deixadas de fora → o NSU não pode passar por elas

 // 1 clique em "API NFS-e" = 1 sessão (mesmo trazendo N notas do ADN).
  const sessaoLogId = await abrirSessaoLogSegura({
    empresaId,
    userId,
    origem: 'api',
    rotulo: filtro ? `API NFS-e (ADN) — ${[...filtro].join(', ')}` : 'API NFS-e (ADN) — todas as competências',
  });

  // Aplica cancelamento em notas já no banco (evento pode chegar depois da nota).
  for (const ch of c.chavesCanceladas) {
    try {
      await pool.query(
        `UPDATE empresa_faturamento_notas SET situacao = 'cancelada'
           WHERE empresa_id = $1 AND chave_acesso = $2 AND situacao <> 'cancelada'`,
        [empresaId, ch]
      );
    } catch { /* best-effort */ }
  }

  let importadas = 0;
  let canceladas = 0;
  let tomadas = 0;
  let duplicadas = 0;
  // XML auxiliar/desconhecido devolvido pelo ADN não é falha de gravação.
  // Erro da importação conta somente quando uma NFS-e reconhecida falha ao salvar.
  let erros = 0;
  const documentosIgnorados = c.errosParse;
  const compsTocadas = new Set(); // competências que ganharam nota (p/ marcar "importado")
  const compsComNota = new Set(); // competências que TÊM nota emitida no ADN (mesmo se falhar ao gravar)
  for (const n of c.notas) {
    if (filtro && !filtro.has(String(n.competencia))) { notasForaDoFiltro += 1; continue; } // fora do período
    if (n.ehTomada) {
      // Serviços tomados: grava como despesa (sentido=tomada), fora do faturamento/DAS
      if (n.cancelada) n.parsed.situacao = 'cancelada';
      try {
        const nota = await faturamento.importarNotaParsed(userId, empresaId, n.parsed, n.xml, 'adn', {
          sentido: 'tomada',
        });
        if (nota) tomadas += 1;
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: `NFS-e ${n.chave || ''} (tomada)`,
          conteudo: n.xml,
          docsNoArquivo: 1,
          notasGeradas: nota ? 1 : 0,
          resultado: nota ? 'salva' : 'erro',
          chaveAcesso: n.chave,
          competencia: n.competencia,
          valor: n.valor,
          notaIds: nota?.id ? [nota.id] : [],
        }));
      } catch (e) {
        if (e.status === 409) {
          tomadas += 1; // já estava
          await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
            nomeArquivo: `NFS-e ${n.chave || ''} (tomada)`,
            conteudo: n.xml,
            docsNoArquivo: 1,
            notasGeradas: 0,
            resultado: 'duplicada',
            motivo: 'Nota já importada anteriormente.',
            chaveAcesso: n.chave,
            competencia: n.competencia,
            valor: n.valor,
          }));
        } else {
          erros += 1;
          await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
            nomeArquivo: `NFS-e ${n.chave || ''} (tomada)`,
            conteudo: n.xml,
            docsNoArquivo: 1,
            notasGeradas: 0,
            resultado: 'erro',
            motivo: e.message || 'Falha ao gravar nota tomada.',
            chaveAcesso: n.chave,
            competencia: n.competencia,
            valor: n.valor,
          }));
        }
      }
      continue;
    }
    if (n.competencia) compsComNota.add(n.competencia); // tem faturamento → NUNCA zerar essa competência
    if (n.cancelada) n.parsed.situacao = 'cancelada';
    try {
      const nota = await faturamento.importarNotaParsed(userId, empresaId, n.parsed, n.xml, 'adn', {
        sentido: 'emitida',
      });
      if (nota) {
        if (n.parsed.situacao === 'cancelada') canceladas += 1;
        else importadas += 1;
        if (n.competencia) compsTocadas.add(n.competencia);
      }
      await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
        nomeArquivo: `NFS-e ${n.chave || ''}`,
        conteudo: n.xml,
        docsNoArquivo: 1,
        notasGeradas: nota ? 1 : 0,
        resultado: nota ? (n.parsed.situacao === 'cancelada' ? 'cancelamento' : 'salva') : 'erro',
        chaveAcesso: n.chave,
        competencia: n.competencia,
        valor: n.valor,
        notaIds: nota?.id ? [nota.id] : [],
      }));
    } catch (e) {
      if (e.status === 409) {
        duplicadas += 1;
        if (n.competencia) compsTocadas.add(n.competencia);
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: `NFS-e ${n.chave || ''}`,
          conteudo: n.xml,
          docsNoArquivo: 1,
          notasGeradas: 0,
          resultado: 'duplicada',
          motivo: 'Nota já importada anteriormente.',
          chaveAcesso: n.chave,
          competencia: n.competencia,
          valor: n.valor,
        }));
      } else {
        erros += 1;
        await safeLog(() => faturamentoImportLog.registrarArquivo(sessaoLogId, {
          nomeArquivo: `NFS-e ${n.chave || ''}`,
          conteudo: n.xml,
          docsNoArquivo: 1,
          notasGeradas: 0,
          resultado: 'erro',
          motivo: e.message || 'Falha ao gravar nota emitida.',
          chaveAcesso: n.chave,
          competencia: n.competencia,
          valor: n.valor,
        }));
      }
    }
  }

  // 🔑 Marca as competências COM NOTA como IMPORTADAS (empresa_faturamento_importacao) — a
  //    apuração LP exige esse registro, senão diz "faturamento não importado".
  // Competências pedidas que já tinham emitida gravada (outra consulta/XML): renova o carimbo.
  for (const n of c.naPlataforma) {
    if (filtro && filtro.has(n.competencia)) { compsComNota.add(n.competencia); compsTocadas.add(n.competencia); }
  }
  if (compsTocadas.size) {
    try {
      await faturamentoImportacao.registrarImportacoesDasNotas(
        userId,
        empresaId,
        c.cnpjEmpresa,
        [...compsTocadas].map((comp) => ({ competencia: comp })),
        { origem: 'adn' }
      );
    } catch { /* best-effort */ }
  }

  // 📄 ZERADO: competência PEDIDA que não teve NENHUMA nota no ADN → registra importação zerada
  //    (a consulta ao ADN prova que não há faturamento no mês; obrigatório p/ apurar/auditoria).
  let zeradas = 0;
  const naoZeradas = [];
  if (filtro) {
    for (const comp of filtro) {
      if (compsTocadas.has(comp)) continue;
      // segurança: se a competência TEM nota no ADN mas ela falhou ao gravar, NÃO zerar
      // (senão marcamos "sem faturamento" um mês que tem nota).
      if (compsComNota.has(comp)) continue;
      // fail-closed: só a consulta COMPLETA do histórico no ADN prova ausência de faturamento.
      if (!c.consultaCompleta) { naoZeradas.push(comp); continue; }
      try {
        await faturamentoImportacao.registrarImportacao({
          userId,
          empresaId,
          competencia: comp,
          cnpj: c.cnpjEmpresa,
          origem: 'adn_zerado',
          qtdNotas: 0,
          totalServico: 0,
          totalIss: 0,
          metadados: { zerado: true, fonte: 'adn', semNotaNoAdn: true, consultadoEm: new Date().toISOString() },
        });
        zeradas += 1;
      } catch { /* best-effort */ }
    }
  }

  // Avança o NSU só quando nada do lote ficou de fora; senão a próxima consulta perderia
  // as notas das competências não selecionadas (causa do "ZERADO" com nota no portal).
  const nsuSeguro = notasForaDoFiltro ? c.desdeNsu : (c.ultimoNsu || c.desdeNsu);
  await salvarNsu(empresaId, c.provider, nsuSeguro, c.docsTotal);
  await safeLog(() => faturamentoImportLog.fecharSessao(sessaoLogId, { status: 'concluida' }));

  return {
    provider: c.provider,
    docs: c.docsTotal,
    importadas,
    canceladas,
    tomadas,
    zeradas,
    naoZeradas,
    duplicadas,
    erros,
    documentosIgnorados,
    ultimoNsu: c.ultimoNsu,
    status: c.status,
  };
}

module.exports = { previewApi, importarViaApi, providerAtual };
