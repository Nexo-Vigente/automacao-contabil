/**
 * Arquivos fiscais na migração legado → tenant.
 *
 * Fonte preferida (local e VPS): pacote do backup
 *   backend/backups/<origem>_YYYYMMDD_HHMMSS.storage.tar.gz
 * (o pacote .storage.tar.gz que acompanha o dump do banco de origem)
 *
 * Fallback local: pasta backend de origem (--storage-origem) — só se não houver tarball.
 *
 * Depois: paths absolutos → relativos "{empresaId}/{competencia}/{arquivo}".
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { pathRelativoEntrega } = require('../../utils/storage-paths');

const PASTAS_STORAGE = ['pgdas', 'sn', 'lp', 'mei'];

/** Chaves JSONB em empresa_*_transmissao / entrega. */
const CHAVES_ARQUIVOS = [
  'recibo', 'guia', 'guiaDas', 'comprovante', 'principal', 'xml', 'declaracao',
  'memoria', 'payload', 'resposta', 'guiaResposta', 'guiaErro', 'pasta',
];

/**
 * Acha o .storage.tar.gz mais recente em backend/backups/ (mesmo stamp do dump).
 * @param {string} backupsDir
 * @param {string} prefix
 * @returns {string|null}
 */
function acharStorageTarballMaisRecente(backupsDir, prefix) {
  const nome = String(prefix || '').trim();
  if (!nome || !fs.existsSync(backupsDir)) return null;
  const files = fs.readdirSync(backupsDir)
    .filter((f) => f.startsWith(`${nome}_`) && f.endsWith('.storage.tar.gz'))
    .sort()
    .reverse();
  return files.length ? path.join(backupsDir, files[0]) : null;
}

/**
 * Extrai .storage.tar.gz (criado pelo backup:legado) em destinoBackend.
 * O tar guarda paths relativos: storage/pgdas/… e data/esocial/dctfweb/…
 * @param {{ tarball: string, destinoBackend: string }} opts
 * @returns {{ tarball: string, totalArquivos: number, totalBytes: number }}
 */
function extrairStorageDoBackup({ tarball, destinoBackend }) {
  const abs = path.resolve(tarball);
  if (!fs.existsSync(abs)) {
    throw new Error(`Tarball de storage não encontrado: ${abs}`);
  }
  fs.mkdirSync(path.join(destinoBackend, 'storage'), { recursive: true });
  fs.mkdirSync(path.join(destinoBackend, 'data', 'esocial'), { recursive: true });
  execFileSync('tar', ['-xzf', abs, '-C', destinoBackend], { stdio: 'pipe' });

  let totalArquivos = 0;
  let totalBytes = 0;
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.name === '.DS_Store' || ent.name === '.gitkeep') continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) {
        totalArquivos += 1;
        totalBytes += fs.statSync(p).size;
      }
    }
  }
  for (const nome of PASTAS_STORAGE) walk(path.join(destinoBackend, 'storage', nome));
  walk(path.join(destinoBackend, 'data', 'esocial', 'dctfweb'));

  return { tarball: abs, totalArquivos, totalBytes };
}

/**
 * Resolve pasta backend de origem (fallback local — NÃO usar na VPS).
 * @param {string|null} override — --storage-origem
 * @returns {string}
 */
function resolverBackendOrigem(override) {
  if (override) return path.resolve(override);
  if (process.env.MIGRAR_STORAGE_ORIGEM) {
    return path.resolve(process.env.MIGRAR_STORAGE_ORIGEM);
  }
  throw new Error(
    'Sem .storage.tar.gz no backup e sem pasta de origem.\n'
    + '  1) Rode: DB_PASS=… npm run backup:legado  (gera .dump + .storage.tar.gz)\n'
    + '  2) Ou: --storage-backup caminho/<origem>_….storage.tar.gz\n'
    + '  3) Fallback local: --storage-origem /caminho/backend',
  );
}

/**
 * @param {string} src
 * @param {string} dest
 * @returns {{ arquivos: number, bytes: number }}
 */
function copiarDirRecursivo(src, dest) {
  if (!fs.existsSync(src)) return { arquivos: 0, bytes: 0 };
  fs.mkdirSync(dest, { recursive: true });
  let arquivos = 0;
  let bytes = 0;
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (ent.name === '.DS_Store' || ent.name === '.gitkeep') continue;
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) {
      const sub = copiarDirRecursivo(from, to);
      arquivos += sub.arquivos;
      bytes += sub.bytes;
    } else if (ent.isFile()) {
      fs.copyFileSync(from, to);
      arquivos += 1;
      bytes += fs.statSync(to).size;
    }
  }
  return { arquivos, bytes };
}

/**
 * Fallback: copia direto da pasta do 3D (só local).
 * @param {{ origemBackend: string, destinoBackend: string }} opts
 */
function copiarStorageLegado({ origemBackend, destinoBackend }) {
  const pastas = [];
  let totalArquivos = 0;
  let totalBytes = 0;

  for (const nome of PASTAS_STORAGE) {
    const src = path.join(origemBackend, 'storage', nome);
    const dest = path.join(destinoBackend, 'storage', nome);
    const r = copiarDirRecursivo(src, dest);
    pastas.push({ de: src, para: dest, ...r, existeOrigem: fs.existsSync(src) });
    totalArquivos += r.arquivos;
    totalBytes += r.bytes;
  }

  const esocialSrc = path.join(origemBackend, 'data', 'esocial', 'dctfweb');
  const esocialDest = path.join(destinoBackend, 'data', 'esocial', 'dctfweb');
  const rEs = copiarDirRecursivo(esocialSrc, esocialDest);
  pastas.push({
    de: esocialSrc,
    para: esocialDest,
    ...rEs,
    existeOrigem: fs.existsSync(esocialSrc),
  });
  totalArquivos += rEs.arquivos;
  totalBytes += rEs.bytes;

  return { pastas, totalArquivos, totalBytes, fonte: 'pasta-live' };
}

/**
 * Instala arquivos no destino: tarball do backup (preferido) ou pasta live.
 * @param {{
 *   destinoBackend: string,
 *   storageBackup?: string|null,
 *   storageOrigem?: string|null,
 *   backupsDir?: string,
 * }} opts
 */
function instalarStorage({ destinoBackend, storageBackup, storageOrigem, backupsDir, prefix }) {
  const dirBackups = backupsDir || path.join(destinoBackend, 'backups');
  const tarball = storageBackup
    ? path.resolve(storageBackup)
    : acharStorageTarballMaisRecente(dirBackups, prefix);

  if (tarball && fs.existsSync(tarball)) {
    const r = extrairStorageDoBackup({ tarball, destinoBackend });
    return {
      fonte: 'backup-tarball',
      tarball: r.tarball,
      totalArquivos: r.totalArquivos,
      totalBytes: r.totalBytes,
      pastas: [],
    };
  }

  const origemBackend = resolverBackendOrigem(storageOrigem || null);
  const r = copiarStorageLegado({ origemBackend, destinoBackend });
  return { ...r, fonte: 'pasta-live', tarball: null, aviso: 'Sem .storage.tar.gz — usou pasta live (só ok em local)' };
}

function precisaRelativo(valor) {
  if (!valor || typeof valor !== 'string') return false;
  return path.isAbsolute(valor) || valor.includes('/home/') || valor.includes('/Users/');
}

function parseArquivos(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return { ...raw };
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function normalizarArquivos(arq, empresaId, competencia) {
  let mudou = false;
  const out = { ...arq };
  for (const k of CHAVES_ARQUIVOS) {
    if (!precisaRelativo(out[k])) continue;
    if (k === 'pasta') {
      out[k] = `${String(empresaId)}/${String(competencia)}`;
    } else {
      out[k] = pathRelativoEntrega(empresaId, competencia, path.basename(String(out[k])));
    }
    mudou = true;
  }
  return { arq: out, mudou };
}

/**
 * Reescreve paths absolutos → relativos no tenant.
 * @param {import('pg').Pool|import('pg').PoolClient} pool
 * @param {{ dryRun?: boolean, log?: function }} [opts]
 * @returns {Promise<{ entrega: number, pgdas: number, esocial: number }>}
 */
async function backfillPathsRelativos(pool, opts = {}) {
  const dryRun = !!opts.dryRun;
  const log = opts.log || (() => {});

  async function backfillJsonb(tabela) {
    const r = await pool.query(`
      SELECT id, empresa_id, competencia, arquivos
      FROM ${tabela}
      WHERE arquivos IS NOT NULL
      ORDER BY id
    `);
    let alterados = 0;
    for (const row of r.rows) {
      const { arq, mudou } = normalizarArquivos(
        parseArquivos(row.arquivos),
        row.empresa_id,
        row.competencia,
      );
      if (!mudou) continue;
      alterados += 1;
      log(`  ${tabela} id=${row.id} emp=${row.empresa_id} ${row.competencia}`);
      if (!dryRun) {
        await pool.query(
          `UPDATE ${tabela} SET arquivos = $1::jsonb WHERE id = $2`,
          [JSON.stringify(arq), row.id],
        );
      }
    }
    return alterados;
  }

  async function backfillEsocial() {
    const existe = await pool.query(`
      SELECT 1 FROM information_schema.tables
      WHERE table_schema='public' AND table_name='esocial_dctfweb_folha'
    `);
    if (!existe.rows.length) return 0;

    const r = await pool.query(`
      SELECT id, empresa_id, competencia, recibo_path, guia_path
      FROM esocial_dctfweb_folha
      ORDER BY id
    `);
    let alterados = 0;
    for (const row of r.rows) {
      let mudou = false;
      let recibo = row.recibo_path;
      let guia = row.guia_path;
      if (precisaRelativo(recibo)) {
        recibo = pathRelativoEntrega(row.empresa_id, row.competencia, path.basename(recibo));
        mudou = true;
      }
      if (precisaRelativo(guia)) {
        guia = pathRelativoEntrega(row.empresa_id, row.competencia, path.basename(guia));
        mudou = true;
      }
      if (!mudou) continue;
      alterados += 1;
      log(`  esocial_dctfweb_folha id=${row.id} emp=${row.empresa_id} ${row.competencia}`);
      if (!dryRun) {
        await pool.query(
          `UPDATE esocial_dctfweb_folha SET recibo_path = $1, guia_path = $2 WHERE id = $3`,
          [recibo, guia, row.id],
        );
      }
    }
    return alterados;
  }

  const entrega = await backfillJsonb('empresa_obrigacao_entrega');
  const pgdas = await backfillJsonb('empresa_pgdas_transmissao');
  const esocial = await backfillEsocial();
  return { entrega, pgdas, esocial };
}

/**
 * Confere se paths relativos do PGDAS existem no disco do desktop.
 * @param {import('pg').Pool} pool
 * @param {string} destinoBackend
 * @returns {Promise<{ ok: number, faltando: number, exemplos: string[] }>}
 */
async function verificarArquivosPgdas(pool, destinoBackend) {
  const root = path.join(destinoBackend, 'storage', 'pgdas');
  const r = await pool.query(`
    SELECT id, empresa_id, competencia, arquivos
    FROM empresa_pgdas_transmissao
    WHERE arquivos IS NOT NULL
  `);
  let ok = 0;
  let faltando = 0;
  const exemplos = [];
  for (const row of r.rows) {
    const arq = parseArquivos(row.arquivos);
    for (const k of ['recibo', 'declaracao', 'guia', 'guiaDas']) {
      const rel = arq[k];
      if (!rel || typeof rel !== 'string') continue;
      const abs = path.isAbsolute(rel) ? rel : path.join(root, rel);
      if (fs.existsSync(abs)) ok += 1;
      else {
        faltando += 1;
        if (exemplos.length < 8) {
          exemplos.push(`emp ${row.empresa_id} ${row.competencia} ${k}: ${rel}`);
        }
      }
    }
  }
  return { ok, faltando, exemplos };
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

module.exports = {
  PASTAS_STORAGE,
  acharStorageTarballMaisRecente,
  extrairStorageDoBackup,
  instalarStorage,
  resolverBackendOrigem,
  copiarStorageLegado,
  backfillPathsRelativos,
  verificarArquivosPgdas,
  formatBytes,
};
