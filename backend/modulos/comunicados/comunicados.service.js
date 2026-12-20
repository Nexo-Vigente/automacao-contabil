'use strict';

const crypto = require('crypto');
const empresasService = require('../../services/empresas.service');
const docPdf = require('../cps/escritorio-documento-pdf.service');
const conteudo = require('./comunicados-conteudo');

function erro(status, message, code) {
  const e = new Error(message);
  e.status = status;
  e.code = code;
  return e;
}

function parseId(value, label = 'ID') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw erro(400, `${label} inválido.`);
  return id;
}

function normalizarCompetencia(value) {
  const s = String(value || '').trim();
  if (!s) return null;
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(s)) throw erro(400, 'Competência inválida. Use AAAA-MM.');
  return s;
}

async function empresaDoTenant(db, empresaId, userId) {
  if (!empresaId) return null;
  const empresa = await empresasService.buscarPorId(parseId(empresaId, 'Empresa'), userId, { dbPool: db });
  if (!empresa) throw erro(404, 'Empresa não encontrada neste escritório.');
  return empresa;
}

async function listar(db, tipo = 'rascunhos') {
  if (tipo === 'modelos') {
    const r = await db.query(`SELECT id, nome, descricao, conteudo, criado_por, atualizado_por,
      criado_em, atualizado_em FROM comunicado_modelos WHERE arquivado_em IS NULL ORDER BY atualizado_em DESC`);
    return r.rows;
  }
  if (tipo === 'gerados') {
    const r = await db.query(`SELECT g.id AS geracao_id, g.comunicado_id AS id, g.versao,
      g.nome_arquivo, g.sha256, g.tamanho_bytes, g.gerado_por, g.gerado_em,
      c.nome, c.empresa_id, c.competencia, e.razao_social, e.nome_fantasia
      FROM comunicado_geracoes g
      JOIN comunicados c ON c.id = g.comunicado_id
      LEFT JOIN empresas e ON e.id = c.empresa_id
      ORDER BY g.gerado_em DESC LIMIT 200`);
    return r.rows;
  }
  const r = await db.query(`SELECT c.id, c.modelo_id, c.empresa_id, c.competencia, c.nome,
    c.status, c.conteudo, c.indicadores, c.versao_atual, c.criado_por, c.atualizado_por,
    c.criado_em, c.atualizado_em, e.razao_social, e.nome_fantasia
    FROM comunicados c LEFT JOIN empresas e ON e.id = c.empresa_id
    WHERE c.status = 'rascunho' ORDER BY c.atualizado_em DESC`);
  return r.rows;
}

async function buscar(db, id) {
  const cid = parseId(id, 'Comunicado');
  const r = await db.query(`SELECT c.*, e.razao_social, e.nome_fantasia, e.cnpj
    FROM comunicados c LEFT JOIN empresas e ON e.id = c.empresa_id WHERE c.id = $1`, [cid]);
  if (!r.rows[0]) throw erro(404, 'Comunicado não encontrado.');
  const versoes = await db.query(`SELECT id, versao, origem, instrucao_resumo, modelo_ia,
    uso_ia, criado_por, criado_em FROM comunicado_versoes WHERE comunicado_id = $1 ORDER BY versao DESC`, [cid]);
  return { ...r.rows[0], versoes: versoes.rows };
}

async function criar(db, userId, payload = {}) {
  const empresaId = payload.empresa_id ? parseId(payload.empresa_id, 'Empresa') : null;
  await empresaDoTenant(db, empresaId, userId);
  const nome = String(payload.nome || 'Novo comunicado').trim().slice(0, 160) || 'Novo comunicado';
  const c = conteudo.normalizarConteudo(payload.conteudo);
  const indicadores = conteudo.normalizarIndicadores(payload.indicadores);
  const competencia = normalizarCompetencia(payload.competencia);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(`INSERT INTO comunicados
      (empresa_id, competencia, nome, conteudo, indicadores, criado_por, atualizado_por)
      VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$6) RETURNING *`,
    [empresaId, competencia, nome, JSON.stringify(c), JSON.stringify(indicadores), userId]);
    const row = r.rows[0];
    await client.query(`INSERT INTO comunicado_versoes
      (comunicado_id, versao, conteudo, indicadores, origem, criado_por)
      VALUES ($1,1,$2::jsonb,$3::jsonb,'criacao',$4)`,
    [row.id, JSON.stringify(c), JSON.stringify(indicadores), userId]);
    await client.query('COMMIT');
    return row;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

async function atualizar(db, userId, id, payload = {}, meta = {}) {
  const atual = await buscar(db, id);
  const empresaId = payload.empresa_id !== undefined
    ? (payload.empresa_id ? parseId(payload.empresa_id, 'Empresa') : null)
    : atual.empresa_id;
  await empresaDoTenant(db, empresaId, userId);
  const nome = String(payload.nome ?? atual.nome).trim().slice(0, 160) || atual.nome;
  const competencia = payload.competencia !== undefined
    ? normalizarCompetencia(payload.competencia)
    : atual.competencia;
  const c = conteudo.normalizarConteudo(payload.conteudo || atual.conteudo);
  const indicadores = conteudo.normalizarIndicadores(payload.indicadores ?? atual.indicadores);
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [parseId(id)]);
    const vr = await client.query('SELECT versao_atual FROM comunicados WHERE id=$1 FOR UPDATE', [parseId(id)]);
    if (!vr.rows[0]) throw erro(404, 'Comunicado não encontrado.');
    const versao = Number(vr.rows[0].versao_atual) + 1;
    const r = await client.query(`UPDATE comunicados SET empresa_id=$2, competencia=$3, nome=$4,
      conteudo=$5::jsonb, indicadores=$6::jsonb, versao_atual=$7, status='rascunho',
      atualizado_por=$8, atualizado_em=NOW() WHERE id=$1 RETURNING *`,
    [parseId(id), empresaId, competencia, nome, JSON.stringify(c), JSON.stringify(indicadores), versao, userId]);
    await client.query(`INSERT INTO comunicado_versoes
      (comunicado_id, versao, conteudo, indicadores, origem, instrucao_resumo, modelo_ia, uso_ia, criado_por)
      VALUES ($1,$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8::jsonb,$9)`, [
      parseId(id), versao, JSON.stringify(c), JSON.stringify(indicadores), meta.origem || 'manual',
      String(meta.instrucaoResumo || '').slice(0, 500) || null, meta.modeloIa || null,
      meta.usoIa ? JSON.stringify(meta.usoIa) : null, userId,
    ]);
    await client.query('COMMIT');
    return r.rows[0];
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

async function salvarComoModelo(db, userId, id, payload = {}) {
  const c = await buscar(db, id);
  const nome = String(payload.nome || c.nome).trim().slice(0, 160);
  if (!nome) throw erro(400, 'Informe o nome do modelo.');
  return inserirModelo(db, userId, nome, payload.descricao, conteudo.normalizarConteudo(c.conteudo));
}

async function gravarModelo(db, userId, id, payload = {}) {
  const titulo = typeof payload.titulo === 'string' ? payload.titulo.trim() : '';
  const texto = typeof payload.texto === 'string' ? payload.texto : '';
  if (!titulo || titulo.length > 160) throw erro(400, 'Informe um título de até 160 caracteres.');
  if (!texto.trim() || texto.length > 12000) throw erro(400, 'Informe um parágrafo de até 12.000 caracteres.');
  const documento = conteudo.normalizarConteudo({
    titulo, exibir_destinatario: false, blocos: [{ tipo: 'paragrafo', texto }],
  });
  if (documento.titulo !== titulo || documento.blocos[0].texto !== texto) {
    throw erro(400, 'Remova os caracteres de controle do texto.');
  }
  if (id == null) return inserirModelo(db, userId, titulo, null, documento);
  if (typeof payload.atualizado_em !== 'string' || !Number.isFinite(Date.parse(payload.atualizado_em))) {
    throw erro(400, 'Reabra o modelo antes de salvar.');
  }
  try {
    const r = await db.query(`UPDATE comunicado_modelos
      SET nome=$2, conteudo=$3::jsonb, atualizado_por=$4, atualizado_em=NOW()
      WHERE id=$1 AND arquivado_em IS NULL
        AND date_trunc('milliseconds', atualizado_em)=$5::timestamptz
        AND jsonb_array_length(conteudo->'blocos')=1
        AND conteudo #>> '{blocos,0,tipo}'='paragrafo'
        AND conteudo->>'exibir_destinatario'='false'
      RETURNING *`, [parseId(id, 'Modelo'), titulo, JSON.stringify(documento), userId, payload.atualizado_em]);
    if (!r.rows[0]) throw erro(409, 'Modelo alterado ou indisponível. Copie seu texto e recarregue a página.');
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Já existe um modelo com esse título.');
    throw e;
  }
}

async function inserirModelo(db, userId, nome, descricao, documento) {
  try {
    const r = await db.query(`INSERT INTO comunicado_modelos
      (nome, descricao, conteudo, criado_por, atualizado_por)
      VALUES ($1,$2,$3::jsonb,$4,$4) RETURNING *`, [
      nome, String(descricao || '').trim().slice(0, 500) || null,
      JSON.stringify(documento), userId,
    ]);
    return r.rows[0];
  } catch (e) {
    if (e.code === '23505') throw erro(409, 'Já existe um modelo ativo com esse nome.');
    throw e;
  }
}

async function aplicarModelo(db, userId, modeloId, payload = {}) {
  const r = await db.query('SELECT * FROM comunicado_modelos WHERE id=$1 AND arquivado_em IS NULL', [parseId(modeloId, 'Modelo')]);
  if (!r.rows[0]) throw erro(404, 'Modelo não encontrado.');
  return criar(db, userId, {
    empresa_id: payload.empresa_id || null,
    competencia: payload.competencia || null,
    nome: payload.nome || r.rows[0].nome,
    conteudo: r.rows[0].conteudo,
    indicadores: payload.indicadores || [],
  }).then(async (row) => {
    const u = await db.query('UPDATE comunicados SET modelo_id=$2 WHERE id=$1 RETURNING *', [row.id, r.rows[0].id]);
    return u.rows[0];
  });
}

async function duplicarModelo(db, userId, modeloId) {
  const r = await db.query('SELECT * FROM comunicado_modelos WHERE id=$1 AND arquivado_em IS NULL', [parseId(modeloId, 'Modelo')]);
  if (!r.rows[0]) throw erro(404, 'Modelo não encontrado.');
  let nome = `${r.rows[0].nome} — cópia`;
  for (let n = 2; n < 100; n += 1) {
    try {
      const novo = await db.query(`INSERT INTO comunicado_modelos
        (nome, descricao, conteudo, criado_por, atualizado_por) VALUES ($1,$2,$3::jsonb,$4,$4) RETURNING *`,
      [nome.slice(0, 160), r.rows[0].descricao, JSON.stringify(r.rows[0].conteudo), userId]);
      return novo.rows[0];
    } catch (e) {
      if (e.code !== '23505') throw e;
      nome = `${r.rows[0].nome} — cópia ${n}`;
    }
  }
  throw erro(409, 'Não foi possível criar um nome único para a cópia.');
}

async function restaurarVersao(db, userId, id, versaoId) {
  const r = await db.query(`SELECT * FROM comunicado_versoes WHERE id=$1 AND comunicado_id=$2`,
    [parseId(versaoId, 'Versão'), parseId(id, 'Comunicado')]);
  if (!r.rows[0]) throw erro(404, 'Versão não encontrada.');
  return atualizar(db, userId, id, {
    conteudo: r.rows[0].conteudo,
    indicadores: r.rows[0].indicadores,
  }, { origem: 'restauracao', instrucaoResumo: `Restaurada a versão ${r.rows[0].versao}` });
}

async function dadosRender(db, userId, comunicado) {
  const empresa = await empresaDoTenant(db, comunicado.empresa_id, userId);
  return { empresa: empresa || {}, competencia: comunicado.competencia || '' };
}

async function montarDocumento(db, userId, comunicadoOuId, tenantSlug, imprimir = false) {
  const c = typeof comunicadoOuId === 'object' ? comunicadoOuId : await buscar(db, comunicadoOuId);
  const dados = await dadosRender(db, userId, c);
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const head = await docPdf.headerPageHtml('COMUNICADO', c.competencia || 'INFORMATIVO', tenantSlug);
  const titulo = conteudo.esc(conteudo.resolverVariaveis(c.conteudo.titulo, dados, c.indicadores));
  const blocos = conteudo.renderizarBlocos(c.conteudo, dados, c.indicadores);
  const empresaLabel = c.conteudo.exibir_destinatario === false
    ? ''
    : (dados.empresa?.razao_social
      ? `Destinatário: <b>${conteudo.esc(dados.empresa.razao_social)}</b>`
      : 'Modelo sem empresa vinculada');
  const css = `<style>
    .com-doc .body{padding-top:24px;overflow-wrap:anywhere}.com-doc .title{margin-bottom:6px}
    .com-meta{font-size:9.5px;color:var(--muted);margin-bottom:20px}
    .com-bloco{font-size:11px;line-height:1.65;margin:0 0 14px;color:var(--ink)}
    .com-bloco h2{font-size:11px;color:var(--title-safe);margin:0 0 7px;text-transform:uppercase;letter-spacing:.5px}
    .com-bloco ul{padding-left:18px}.com-bloco li{margin-bottom:5px}
    .com-bloco--destaque{border-left:4px solid var(--highlight);background:var(--soft);padding:12px 14px;border-radius:0 8px 8px 0;break-inside:avoid;page-break-inside:avoid}
    .com-bloco--quadro{border:1px solid var(--line);border-top:3px solid var(--highlight);border-radius:8px;padding:13px 15px;background:#fff;break-inside:avoid;page-break-inside:avoid}
    .com-bloco--quadro p{margin:0}
    .com-bloco--fontes{border-top:1px solid var(--line);padding-top:12px;color:var(--muted);font-size:9px}
    .com-bloco--fontes h2{font-size:9px;color:var(--muted)}
    @media print {
      @page {size:A4;margin:29mm 0 24mm}
      .page.com-doc{width:auto;min-height:0;padding:0}
      .com-doc .body{padding-top:0;padding-bottom:0}
      .com-doc .sigbox{break-inside:avoid;break-before:avoid}
      .com-doc .com-bloco{orphans:2;widows:2}
    }
  </style>`;
  const assinatura = `<div class="sigbox"><div class="k">Profissional contábil responsável</div>
    <div class="n">${conteudo.esc(theme.contadora || '')}</div>
    <div class="crc">${conteudo.esc(theme.crc || '')}</div></div>`;
  const corpo = `<div class="body">
    <div class="title">${titulo}</div>${empresaLabel ? `<div class="com-meta">${empresaLabel}</div>` : ''}${blocos}
    ${assinatura}</div>`;
  const rodape = docPdf.footHtml('Comunicado', theme);
  const page = `<div class="page com-doc">${imprimir ? corpo : head + corpo + rodape}</div>`;
  const base = await docPdf.wrapDocumentHtml(page, tenantSlug);
  const html = base.replace('</head>', `${css}</head>`);
  if (!imprimir) return { html };

  // O Chromium imprime as faixas em contextos separados, sem herdar o CSS do corpo.
  const estilo = `<style>${await docPdf.cssDocumento(tenantSlug)}
    html,body{background:transparent}
    #header,#footer{padding:0!important}
    .faixa{width:100%;font-family:Arial,sans-serif;-webkit-print-color-adjust:exact}
    .foot{position:static;width:100%}
  </style>`;
  return {
    html,
    opcoes: {
      displayHeaderFooter: true,
      margin: { top: '29mm', bottom: '24mm', left: '0', right: '0' },
      headerTemplate: `${estilo}<div class="faixa">${head}</div>`,
      footerTemplate: `${estilo}<div class="faixa">${rodape}</div>`,
    },
  };
}

async function montarHtml(db, userId, comunicadoOuId, tenantSlug) {
  return (await montarDocumento(db, userId, comunicadoOuId, tenantSlug)).html;
}

async function preview(db, userId, id, tenantSlug) {
  return montarHtml(db, userId, id, tenantSlug);
}

async function gerarPdf(db, userId, id, tenantSlug) {
  const c = await buscar(db, id);
  const { html, opcoes } = await montarDocumento(db, userId, c, tenantSlug, true);
  const pdf = await docPdf.htmlToPdf(html, { ...opcoes, waitUntil: 'domcontentloaded', timeout: 45000 });
  const nomeArquivo = `${conteudo.nomeArquivoSeguro(c.nome)}.pdf`;
  const hash = crypto.createHash('sha256').update(pdf).digest('hex');
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const g = await client.query(`INSERT INTO comunicado_geracoes
      (comunicado_id, versao, nome_arquivo, sha256, tamanho_bytes, pdf, gerado_por)
      VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [c.id, c.versao_atual, nomeArquivo, hash, pdf.length, pdf, userId]);
    await client.query(`UPDATE comunicados SET status='gerado', aprovado_por=$2,
      aprovado_em=NOW(), atualizado_por=$2, atualizado_em=NOW() WHERE id=$1`, [c.id, userId]);
    await client.query('COMMIT');
    return { pdf, nomeArquivo, geracaoId: g.rows[0].id, hash };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally { client.release(); }
}

async function baixarGeracao(db, geracaoId) {
  const r = await db.query(`SELECT id, nome_arquivo, pdf, sha256, tamanho_bytes
    FROM comunicado_geracoes WHERE id=$1`, [parseId(geracaoId, 'Geração')]);
  if (!r.rows[0]) throw erro(404, 'PDF gerado não encontrado.');
  return r.rows[0];
}

module.exports = {
  listar, buscar, criar, atualizar, gravarModelo, salvarComoModelo, aplicarModelo,
  duplicarModelo, restaurarVersao, preview, gerarPdf, baixarGeracao,
  montarHtml,
};
