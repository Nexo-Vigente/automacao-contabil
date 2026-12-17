/**
 * Persistencia e download de documentos gerados pelo Consultor (Fase 7).
 */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const catalogo = require('../nucleo/consultor/catalogo-documentos');

const BASE_DIR = path.join(__dirname, '..', 'data', 'consultor-docs');

function dirTenant(slug) {
  const d = path.join(BASE_DIR, String(slug || 'default').toLowerCase());
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
  return d;
}

function sanitizarNome(nome) {
  return String(nome || 'documento')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80) || 'documento';
}

async function salvar(ctx, { tipo, titulo, parametros }) {
  const t0 = Date.now();
  console.log(`[CONSULTOR][doc] salvar inicio | tipo=${tipo} | tenant=${ctx.tenant?.slug} | user=${ctx.userId}`);
  ctx.onEtapa?.({ etapa: 'montando', texto: 'Montando o conteudo do estudo...', pct: 35 });

  const rendered = await catalogo.render(tipo, parametros, ctx);
  console.log(`[CONSULTOR][doc] render OK | ${rendered.buffer.length} bytes | ${Date.now() - t0}ms`);

  ctx.onEtapa?.({ etapa: 'salvando', texto: 'Salvando o documento...', pct: 90 });
  const id = randomUUID();
  const ext = catalogo.TIPOS[tipo]?.ext || 'bin';
  const filename = sanitizarNome(rendered.filename || `${tipo}.${ext}`);
  const diskName = `${id}.${ext}`;
  const diskPath = path.join(dirTenant(ctx.tenant?.slug), diskName);
  fs.writeFileSync(diskPath, rendered.buffer);

  await ctx.db.tenant.query(
    `INSERT INTO consultor_documentos
      (id, user_id, conversa_id, tipo, titulo, filename, mime, tamanho_bytes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      id,
      ctx.userId,
      ctx.conversaId || null,
      tipo,
      titulo || catalogo.TIPOS[tipo]?.rotulo || tipo,
      filename,
      rendered.mime,
      rendered.buffer.length,
    ],
  );

  const doc = {
    id,
    tipo,
    titulo: titulo || catalogo.TIPOS[tipo]?.rotulo || tipo,
    filename,
    mime: rendered.mime,
    tamanhoBytes: rendered.buffer.length,
    url: `/api/consultor/documentos/${id}/download`,
  };

  console.log(`[CONSULTOR][doc] salvo | id=${id} | ${filename} | ${doc.tamanhoBytes} bytes | total ${Date.now() - t0}ms`);
  if (typeof ctx.onDocumento === 'function') ctx.onDocumento(doc);
  return doc;
}

/** Salva buffer pronto (ex.: CPS gerado fora do catalogo). */
async function salvarBuffer(ctx, { tipo, titulo, filename, mime, buffer }) {
  const id = randomUUID();
  const ext = path.extname(filename || '').slice(1) || 'pdf';
  const diskName = `${id}.${ext}`;
  const diskPath = path.join(dirTenant(ctx.tenant?.slug), diskName);
  fs.writeFileSync(diskPath, buffer);
  await ctx.db.tenant.query(
    `INSERT INTO consultor_documentos
      (id, user_id, conversa_id, tipo, titulo, filename, mime, tamanho_bytes)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, ctx.userId, ctx.conversaId || null, tipo, titulo, filename, mime, buffer.length],
  );
  const doc = {
    id,
    tipo,
    titulo,
    filename,
    mime,
    tamanhoBytes: buffer.length,
    url: `/api/consultor/documentos/${id}/download`,
  };
  if (typeof ctx.onDocumento === 'function') ctx.onDocumento(doc);
  return doc;
}

async function listar(ctx, limite = 10) {
  const max = Math.min(Math.max(Number(limite) || 10, 1), 30);
  let sql = `SELECT id, tipo, titulo, filename, mime, tamanho_bytes, criado_em
               FROM consultor_documentos WHERE user_id = $1`;
  const params = [ctx.userId];
  if (ctx.conversaId) {
    sql += ' AND conversa_id = $2';
    params.push(ctx.conversaId);
  }
  sql += ` ORDER BY criado_em DESC LIMIT $${params.length + 1}`;
  params.push(max);
  const r = await ctx.db.tenant.query(sql, params);
  return r.rows.map((row) => ({
    id: row.id,
    tipo: row.tipo,
    titulo: row.titulo,
    filename: row.filename,
    mime: row.mime,
    tamanhoBytes: row.tamanho_bytes,
    criadoEm: row.criado_em,
    url: `/api/consultor/documentos/${row.id}/download`,
  }));
}

async function obterParaDownload(ctx, docId) {
  const r = await ctx.db.tenant.query(
    'SELECT * FROM consultor_documentos WHERE id = $1 AND user_id = $2',
    [docId, ctx.userId],
  );
  const row = r.rows[0];
  if (!row) return null;
  const ext = catalogo.TIPOS[row.tipo]?.ext || path.extname(row.filename).slice(1) || 'bin';
  const diskPath = path.join(dirTenant(ctx.tenant?.slug), `${row.id}.${ext}`);
  if (!fs.existsSync(diskPath)) return null;
  return {
    row,
    buffer: fs.readFileSync(diskPath),
  };
}

function formatarDocParaTool(doc) {
  const kb = Math.max(1, Math.round((doc.tamanhoBytes || 0) / 1024));
  // NÃO expor URL/ID da API pra IA — senão ela repete o endpoint interno no chat
  // (o contador não deve ver `/api/consultor/documentos/...`). O download já aparece
  // como BOTÃO "Baixar" (card do documento, via ctx.onDocumento). A IA só confirma.
  return [
    `Documento gerado: "${doc.titulo}"`,
    `Arquivo: ${doc.filename} · ${kb} KB · PRONTO.`,
    'O contador baixa pelo BOTÃO "Baixar" que já apareceu no chat.',
    'NÃO escreva link, URL, endpoint ou ID de download — o botão já cuida disso.',
  ].join('\n');
}

module.exports = {
  salvar,
  salvarBuffer,
  listar,
  obterParaDownload,
  formatarDocParaTool,
};
