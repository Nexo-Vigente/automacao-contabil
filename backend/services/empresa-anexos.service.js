/**
 * Servio: anexos gerais por empresa (documentao complementar ao cadastro).
 */
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { pool } = require('../config/database');
const { verificarAcessoEmpresa } = require('../utils/carteiraEscritorio');
const { validarPdf } = require('../nucleo/seguranca/arquivo-seguro');

const MAX_BYTES = 15 * 1024 * 1024;

const MIME_PERMITIDOS = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
]);

const EXT_PERMITIDAS = new Set([
  '.pdf', '.jpg', '.jpeg', '.png', '.webp',
  '.doc', '.docx', '.xls', '.xlsx', '.txt',
]);

function storageRoot() {
  return process.env.EMPRESA_ANEXOS_DIR || path.join(__dirname, '..', 'storage', 'empresa-anexos');
}

function sanitizarNome(nome) {
  const base = path.basename(String(nome || 'arquivo').trim()) || 'arquivo';
  return base.replace(/[^\w.\-() ]/gi, '_').slice(0, 200);
}

function inferirMime(nome, mimeInformado) {
  const m = String(mimeInformado || '').toLowerCase().trim();
  if (m && MIME_PERMITIDOS.has(m)) return m;
  const ext = path.extname(nome).toLowerCase();
  const map = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.doc': 'application/msword',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xls': 'application/vnd.ms-excel',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.txt': 'text/plain',
  };
  return map[ext] || null;
}

async function verificarAcesso(empresaId, userId) {
  await verificarAcessoEmpresa(empresaId, userId);
}

async function listar(empresaId, userId) {
  await verificarAcesso(empresaId, userId);
  const result = await pool.query(
    `SELECT a.id, a.empresa_id, a.user_id, a.nome_arquivo, a.mime_type,
            a.tamanho_bytes, a.descricao, a.criado_em, u.name AS user_name
     FROM empresa_anexos a
     LEFT JOIN users u ON u.id = a.user_id
     WHERE a.empresa_id = $1
     ORDER BY a.criado_em DESC`,
    [empresaId]
  );
  return result.rows.map((r) => ({
    id: r.id,
    empresa_id: r.empresa_id,
    user_id: r.user_id,
    user_name: r.user_name || 'Usurio',
    nome_arquivo: r.nome_arquivo,
    mime_type: r.mime_type,
    tamanho_bytes: r.tamanho_bytes,
    descricao: r.descricao,
    criado_em: r.criado_em,
  }));
}

async function enviar(empresaId, userId, { filename, contentBase64, mimeType, descricao }) {
  await verificarAcesso(empresaId, userId);

  const nome = sanitizarNome(filename);
  const ext = path.extname(nome).toLowerCase();
  if (!EXT_PERMITIDAS.has(ext)) {
    const err = new Error('Tipo de arquivo no permitido. Use PDF, imagem, Word, Excel ou TXT.');
    err.status = 400;
    throw err;
  }

  const mime = inferirMime(nome, mimeType);
  if (!mime) {
    const err = new Error('Tipo de arquivo no reconhecido.');
    err.status = 400;
    throw err;
  }

  const b64 = String(contentBase64 || '').replace(/^data:[^;]+;base64,/, '');
  if (!b64) {
    const err = new Error('Arquivo vazio.');
    err.status = 400;
    throw err;
  }

  const buf = Buffer.from(b64, 'base64');
  if (!buf.length || buf.length > MAX_BYTES) {
    const err = new Error(`Arquivo muito grande (mx. ${Math.round(MAX_BYTES / 1024 / 1024)} MB).`);
    err.status = 400;
    throw err;
  }

  if (mime === 'application/pdf') {
    validarPdf(buf, { maxBytes: MAX_BYTES });
  }

  const dir = path.join(storageRoot(), String(empresaId));
  await fs.mkdir(dir, { recursive: true });

  const token = crypto.randomBytes(8).toString('hex');
  const storageName = `${token}_${nome}`;
  const absPath = path.join(dir, storageName);
  const relPath = path.join(String(empresaId), storageName);

  await fs.writeFile(absPath, buf);

  const desc = String(descricao || '').trim().slice(0, 500) || null;

  const result = await pool.query(
    `INSERT INTO empresa_anexos (
       empresa_id, user_id, nome_arquivo, mime_type, tamanho_bytes, storage_path, descricao
     ) VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, empresa_id, user_id, nome_arquivo, mime_type, tamanho_bytes, descricao, criado_em`,
    [empresaId, userId, nome, mime, buf.length, relPath, desc]
  );

  const row = result.rows[0];
  const userResult = await pool.query(`SELECT name FROM users WHERE id = $1`, [userId]);
  return {
    ...row,
    user_name: userResult.rows[0]?.name || 'Usurio',
  };
}

async function buscarArquivo(empresaId, anexoId, userId) {
  await verificarAcesso(empresaId, userId);
  const result = await pool.query(
    `SELECT id, empresa_id, nome_arquivo, mime_type, tamanho_bytes, storage_path
     FROM empresa_anexos
     WHERE id = $1 AND empresa_id = $2`,
    [anexoId, empresaId]
  );
  if (!result.rows.length) {
    const err = new Error('Anexo no encontrado.');
    err.status = 404;
    throw err;
  }
  const row = result.rows[0];
  const absPath = path.join(storageRoot(), row.storage_path);
  let buf;
  try {
    buf = await fs.readFile(absPath);
  } catch {
    const err = new Error('Arquivo no encontrado no servidor.');
    err.status = 404;
    throw err;
  }
  return { row, buf };
}

async function excluir(empresaId, anexoId, userId) {
  await verificarAcesso(empresaId, userId);
  const result = await pool.query(
    `SELECT id, storage_path FROM empresa_anexos WHERE id = $1 AND empresa_id = $2`,
    [anexoId, empresaId]
  );
  if (!result.rows.length) {
    const err = new Error('Anexo no encontrado.');
    err.status = 404;
    throw err;
  }
  const { storage_path: storagePath } = result.rows[0];
  await pool.query(`DELETE FROM empresa_anexos WHERE id = $1`, [anexoId]);
  try {
    await fs.unlink(path.join(storageRoot(), storagePath));
  } catch {
    /* arquivo j removido */
  }
}

module.exports = {
  listar,
  enviar,
  buscarArquivo,
  excluir,
  storageRoot,
};
