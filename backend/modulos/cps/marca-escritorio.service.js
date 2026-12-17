/**
 * Marca do escritório — fonte única para TODOS os PDFs.
 *
 * Dados: tabela escritorio_responsavel (colunas marca_* / pix / cores / logo_arquivo).
 * Logo: backend/data/marca-escritorio/{slug}/logo.png
 *
 * Sem cadastro completo → erro 422 (nunca fallback para outro escritório).
 */
const fs = require('fs');
const path = require('path');
const { pastaMarcaEscritorio } = require('../../utils/pastas-cliente');
const { pool } = require('../../config/database');
const { getTenantContext } = require('../../nucleo/tenant/tenant-context');
const { decryptSensitiveFields, encryptSensitiveFields } = require('../../utils/encryptFields');
const { limparCacheConfig } = require('./escritorio-responsavel.service');

const CADASTRO_HINT =
  'Abra Configuração do escritório → Dados do escritório (identidade + marca dos PDFs). '
  + 'Sem isso nenhum PDF pode ser gerado.';

class MarcaEscritorioError extends Error {
  constructor(message, { code } = {}) {
    super(message);
    this.name = 'MarcaEscritorioError';
    this.code = code || 'MARCA_ESCRITORIO';
    this.status = 422;
  }
}

function isMarcaEscritorioError(err) {
  return err instanceof MarcaEscritorioError || err?.name === 'MarcaEscritorioError';
}

/**
 * Rótulo CRC sem duplicar prefixo.
 * Cadastro pode ter "CRC/SP …", "CRC CRC/SP …" ou só o número.
 */
function formatarCrc(crc) {
  let s = String(crc || '').trim();
  if (!s || s === '—') return s;
  // Remove "CRC " repetido no início (não mexe em "CRC/SP")
  s = s.replace(/^(CRC\s+)+/i, '').trim();
  if (!s) return '';
  if (/^CRC\b/i.test(s)) return s;
  return `CRC ${s}`;
}

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function resolverSlug(explicit) {
  const fromArg = String(explicit || '').trim().toLowerCase();
  if (fromArg) return fromArg;
  const ctx = getTenantContext();
  const fromCtx = String(ctx?.tenant?.slug || '').trim().toLowerCase();
  if (fromCtx) return fromCtx;
  return String(process.env.DEV_TENANT || '').trim().toLowerCase();
}

function marcaDir(slug) {
  const key = String(slug || '').trim().toLowerCase();
  if (!key) return null;
  return path.join(pastaMarcaEscritorio(), key);
}

function formatCnpj(v) {
  const d = onlyDigits(v).slice(0, 14);
  if (d.length !== 14) return v || '';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatCpf(v) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length !== 11) return v || '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

async function getRowMarca() {
  const r = await pool.query('SELECT * FROM escritorio_responsavel ORDER BY id LIMIT 1');
  return r.rows[0] || null;
}

function resolveLogoAbs(slug, row) {
  const dir = marcaDir(slug);
  if (!dir) return '';
  const nome = String(row?.logo_arquivo || '').trim();
  if (nome) {
    const abs = path.join(dir, path.basename(nome));
    if (fs.existsSync(abs)) return abs;
  }
  for (const n of ['logo.png', 'logo.jpg', 'logo.jpeg', 'logo.webp']) {
    const p = path.join(dir, n);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

/**
 * Lê marca do banco (null se incompleta — sem throw).
 * @param {string} [tenantSlug]
 */
async function loadMarcaEscritorio(tenantSlug) {
  const slug = resolverSlug(tenantSlug);
  if (!slug) return null;
  const row = await getRowMarca();
  if (!row) return null;
  const dec = decryptSensitiveFields('escritorio_responsavel', row);
  const logoAbs = resolveLogoAbs(slug, row);
  return {
    slug,
    razao_social: String(row.razao_social || '').trim(),
    nome_fantasia: String(row.nome_fantasia || '').trim(),
    cnpj: onlyDigits(row.cnpj),
    endereco: String(row.endereco || '').trim(),
    contador_nome: String(dec.contador_nome || '').trim(),
    contador_cpf: onlyDigits(dec.contador_cpf || ''),
    contador_crc: String(dec.contador_crc || '').trim(),
    organizacao_crc: String(row.organizacao_crc || '').trim(),
    marca_linha1: String(row.marca_linha1 || '').trim(),
    marca_linha2: String(row.marca_linha2 || '').trim(),
    cor_primaria: String(row.cor_primaria || '').trim(),
    cor_barra_topo: String(row.cor_barra_topo || '').trim(),
    cor_accent: String(row.cor_accent || row.cor_barra_topo || '').trim(),
    pagamento_metodo: normalizarPagamentoMetodo(row.pagamento_metodo),
    pix_chave: String(row.pix_chave || '').trim(),
    foro: String(row.foro || '').trim(),
    logo_arquivo: String(row.logo_arquivo || '').trim(),
    logo_path: logoAbs,
    tem_logo: !!logoAbs,
  };
}

/** Métodos aceitos no CHECK da migration 082/083. */
const METODOS_PAGAMENTO = ['pix', 'boleto', 'cartao'];

function normalizarPagamentoMetodo(v) {
  const s = String(v || 'pix')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
  if (s === 'boleto') return 'boleto';
  if (s === 'cartao' || s === 'cartao_credito' || s === 'cartao_debito' || s === 'card') {
    return 'cartao';
  }
  return 'pix';
}

/** Texto do meio de pagamento (CPS / preview). Só PIX usa chave. */
function fraseMeioPagamento(metodo, { pixChave, cnpjFallback, html = false } = {}) {
  const m = normalizarPagamentoMetodo(metodo);
  if (m === 'boleto') {
    return html
      ? 'mediante <b>boleto bancário</b> emitido pela CONTRATADA'
      : 'mediante boleto bancário emitido pela CONTRATADA';
  }
  if (m === 'cartao') {
    return html
      ? 'mediante <b>cartão de crédito/débito</b>'
      : 'mediante cartão de crédito/débito';
  }
  const chave = String(pixChave || '').trim() || cnpjFallback || '____________________';
  if (html) {
    return `mediante <b>PIX</b> na chave <b>${escHtml(chave)}</b>`;
  }
  return `mediante PIX para a chave ${chave}`;
}

function assertCampo(val, label) {
  if (!String(val || '').trim()) {
    throw new MarcaEscritorioError(
      `Marca incompleta: falta ${label}. ${CADASTRO_HINT}`,
      { code: 'MARCA_CAMPO_AUSENTE' },
    );
  }
}

/**
 * Exige marca completa para gerar PDF.
 * @param {string} [tenantSlug]
 */
async function requireMarcaEscritorio(tenantSlug) {
  const slug = resolverSlug(tenantSlug);
  if (!slug) {
    throw new MarcaEscritorioError(
      'Tenant não identificado. Não é possível carregar a marca do escritório.',
      { code: 'MARCA_SLUG_AUSENTE' },
    );
  }
  const m = await loadMarcaEscritorio(slug);
  if (!m) {
    throw new MarcaEscritorioError(
      `Marca do escritório não cadastrada. ${CADASTRO_HINT}`,
      { code: 'MARCA_AUSENTE' },
    );
  }
  assertCampo(m.razao_social, 'razão social');
  if (m.cnpj.length !== 14) {
    throw new MarcaEscritorioError(`Marca incompleta: CNPJ inválido. ${CADASTRO_HINT}`, { code: 'MARCA_CNPJ' });
  }
  assertCampo(m.endereco, 'endereço');
  assertCampo(m.contador_nome, 'nome do contador');
  if (m.contador_cpf.length !== 11) {
    throw new MarcaEscritorioError(
      `Marca incompleta: CPF do contador inválido (11 dígitos). ${CADASTRO_HINT}`,
      { code: 'MARCA_CONTADOR_CPF' },
    );
  }
  assertCampo(m.contador_crc, 'CRC');
  assertCampo(m.marca_linha1, 'marca (linha 1)');
  assertCampo(m.marca_linha2, 'marca (linha 2)');
  assertCampo(m.cor_primaria, 'cor primária');
  assertCampo(m.cor_barra_topo, 'cor da barra / filete');
  assertCampo(m.cor_accent || m.cor_primaria, 'cor dos títulos');
  if (normalizarPagamentoMetodo(m.pagamento_metodo) === 'pix') {
    assertCampo(m.pix_chave, 'chave PIX');
  }
  assertCampo(m.foro, 'foro');
  if (!m.tem_logo) {
    throw new MarcaEscritorioError(
      `Logo do escritório não encontrado. ${CADASTRO_HINT}`,
      { code: 'MARCA_LOGO_AUSENTE' },
    );
  }
  return m;
}

/** Formato compatível com getContratadoConfig / PDFs. */
function toContratadoCfg(m) {
  return {
    marca_linha1: m.marca_linha1,
    marca_linha2: m.marca_linha2,
    cps_cor_primaria: m.cor_primaria,
    cps_cor_barra_topo: m.cor_barra_topo,
    cps_cor_accent: (() => {
      const { paperTitleFromBrand } = require('./pdf-brand-contrast');
      return paperTitleFromBrand({
        navy: m.cor_primaria,
        gold: m.cor_barra_topo,
        title: m.cor_accent || '',
      });
    })(),
    logo_path: m.logo_path,
    permitir_logo_padrao: false,
    contratado_cnpj: formatCnpj(m.cnpj),
    contratado_razao: m.razao_social,
    contador_nome: m.contador_nome,
    contador_crc: m.contador_crc,
    organizacao_crc: m.organizacao_crc,
    profissional_nome: '',
    profissional_cpf: '',
    escritorio_endereco: m.endereco,
    foro: m.foro,
    pix_chave: m.pix_chave,
    pagamento_metodo: normalizarPagamentoMetodo(m.pagamento_metodo),
    tenant_slug: m.slug,
    identidade: {
      razao: m.razao_social,
      cnpj: m.cnpj,
      fantasia: m.nome_fantasia,
      endereco: m.endereco,
      repNome: m.contador_nome,
      repCpf: m.contador_cpf,
      crc: m.contador_crc,
      pix_chave: m.pix_chave,
      foro: m.foro,
      pagamento_metodo: normalizarPagamentoMetodo(m.pagamento_metodo),
    },
  };
}

/**
 * Salva dados do escritório + marca dos PDFs (um único lugar).
 * Não toca Serpro (chave/certificado ficam no card Conexão Receita).
 * @param {object} payload
 * @param {{ slug: string, escritorioCentralId?: number|null, userId?: number|null }} ctx
 */
async function salvarMarca(payload, ctx) {
  const slug = resolverSlug(ctx.slug);
  if (!slug) {
    const err = new Error('Tenant não identificado.');
    err.status = 400;
    throw err;
  }

  // Rascunho permitido: grava o que veio. PDF só libera com requireMarcaEscritorio (completo).
  const cnpjDigits = onlyDigits(payload.cnpj).slice(0, 14);
  if (cnpjDigits.length > 0 && cnpjDigits.length !== 14) {
    const err = new Error('CNPJ incompleto — use 14 dígitos ou deixe em branco no rascunho.');
    err.status = 400;
    throw err;
  }

  const cpfDigits = onlyDigits(payload.contadorCpf).slice(0, 11);
  if (cpfDigits.length > 0 && cpfDigits.length !== 11) {
    const err = new Error('CPF do contador incompleto — use 11 dígitos ou deixe em branco no rascunho.');
    err.status = 400;
    throw err;
  }

  const razao = String(payload.razaoSocial || '').trim() || null;
  const fantasia = String(payload.nomeFantasia || '').trim() || null;
  const endereco = String(payload.endereco || '').trim() || null;
  const contadorNome = String(payload.contadorNome || '').trim() || null;
  const crc = String(payload.contadorCrc || '').trim() || null;
  const marca1 = String(payload.marcaLinha1 || '').trim() || null;
  const marca2 = String(payload.marcaLinha2 || '').trim() || null;
  const pagamentoMetodo = normalizarPagamentoMetodo(payload.pagamentoMetodo || payload.pagamento_metodo);
  const pix = pagamentoMetodo === 'pix'
    ? (String(payload.pixChave || '').trim() || null)
    : null;
  const corPrimaria = String(payload.corPrimaria || '').trim() || '#15223f';
  const corBarra = String(payload.corBarra || '').trim() || '#c6a23a';
  const corAccent = String(payload.corAccent || '').trim() || corPrimaria;
  const foro = String(payload.foro || '').trim();
  // cnpj NOT NULL no schema antigo — '' = rascunho sem CNPJ
  const cnpj = cnpjDigits || '';

  const existente = await getRowMarca();
  let logoArquivo = existente?.logo_arquivo || null;

  if (payload.logoBase64) {
    const dir = marcaDir(slug);
    fs.mkdirSync(dir, { recursive: true });
    const nomeOrig = String(payload.logoNome || 'logo.png');
    const ext = path.extname(nomeOrig).toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.png';
    logoArquivo = `logo${safeExt}`;
    const buf = Buffer.from(String(payload.logoBase64), 'base64');
    if (buf.length > 3 * 1024 * 1024) {
      const err = new Error('Logo muito grande (máx. 3 MB).');
      err.status = 400;
      throw err;
    }
    fs.writeFileSync(path.join(dir, logoArquivo), buf);
  }

  const cifrado = encryptSensitiveFields('escritorio_responsavel', {
    contador_nome: contadorNome,
    contador_cpf: cpfDigits || null,
    contador_crc: crc,
  });

  if (existente) {
    await pool.query(
      `UPDATE escritorio_responsavel SET
         escritorio_central_id = COALESCE($1, escritorio_central_id),
         user_id = COALESCE($2, user_id),
         razao_social = $3,
         nome_fantasia = $4,
         cnpj = $5,
         endereco = $6,
         contador_nome = $7,
         contador_cpf = $8,
         contador_crc = $9,
         marca_linha1 = $10,
         marca_linha2 = $11,
         cor_primaria = $12,
         cor_barra_topo = $13,
         cor_accent = $14,
         pix_chave = $15,
         foro = $16,
         logo_arquivo = COALESCE($17, logo_arquivo),
         pagamento_metodo = $18,
         atualizado_em = NOW()
       WHERE id = $19`,
      [
        ctx.escritorioCentralId || null,
        ctx.userId || null,
        razao,
        fantasia,
        cnpj,
        endereco,
        cifrado.contador_nome,
        cifrado.contador_cpf,
        cifrado.contador_crc,
        marca1,
        marca2,
        corPrimaria,
        corBarra,
        corAccent,
        pix,
        foro,
        logoArquivo,
        pagamentoMetodo,
        existente.id,
      ],
    );
  } else {
    await pool.query(
      `INSERT INTO escritorio_responsavel (
         user_id, escritorio_central_id, razao_social, nome_fantasia, cnpj, endereco,
         contador_nome, contador_cpf, contador_crc,
         marca_linha1, marca_linha2, cor_primaria, cor_barra_topo, cor_accent,
         pix_chave, foro, logo_arquivo, pagamento_metodo
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [
        ctx.userId || null,
        ctx.escritorioCentralId || null,
        razao,
        fantasia,
        cnpj,
        endereco,
        cifrado.contador_nome,
        cifrado.contador_cpf,
        cifrado.contador_crc,
        marca1,
        marca2,
        corPrimaria,
        corBarra,
        corAccent,
        pix,
        foro,
        logoArquivo,
        pagamentoMetodo,
      ],
    );
  }

  if (Object.prototype.hasOwnProperty.call(payload, 'organizacaoCrc')) {
    await pool.query('UPDATE escritorio_responsavel SET organizacao_crc = $1 WHERE id = (SELECT id FROM escritorio_responsavel ORDER BY id LIMIT 1)', [String(payload.organizacaoCrc || '').trim() || null]);
  }
  // Escreveu em escritorio_responsavel (dados/marca) → invalida o cache de config do tenant.
  limparCacheConfig({ userId: ctx.userId, tenant: { id: ctx.escritorioCentralId } });

  return loadMarcaEscritorio(slug);
}

/** Formulário único: identidade + marca dos PDFs. */
async function getMarcaFormulario(tenantSlug) {
  const m = await loadMarcaEscritorio(tenantSlug);
  if (!m) {
    return { configurado: false, marcaCompleta: false };
  }
  let marcaCompleta = false;
  try {
    await requireMarcaEscritorio(tenantSlug);
    marcaCompleta = true;
  } catch (_) {
    marcaCompleta = false;
  }
  return {
    configurado: true,
    marcaCompleta,
    razaoSocial: m.razao_social,
    nomeFantasia: m.nome_fantasia,
    cnpj: m.cnpj,
    endereco: m.endereco,
    contadorNome: m.contador_nome,
    contadorCpf: m.contador_cpf,
    contadorCrc: m.contador_crc,
    organizacaoCrc: m.organizacao_crc,
    marcaLinha1: m.marca_linha1,
    marcaLinha2: m.marca_linha2,
    corPrimaria: m.cor_primaria || '#15223f',
    corBarra: m.cor_barra_topo || '#c6a23a',
    corAccent: (() => {
      const { paperTitleFromBrand } = require('./pdf-brand-contrast');
      return paperTitleFromBrand({
        navy: m.cor_primaria,
        gold: m.cor_barra_topo,
        title: m.cor_accent || '',
      });
    })(),
    pixChave: m.pix_chave,
    pagamentoMetodo: normalizarPagamentoMetodo(m.pagamento_metodo),
    foro: m.foro,
    temLogo: m.tem_logo,
    logoArquivo: m.logo_arquivo,
  };
}

/**
 * Preview PDF — simula um CPS real com a marca do formulário (não é amostra de cores).
 * @param {object} payload
 * @param {string} [tenantSlug]
 * @returns {Promise<Buffer>}
 */
async function gerarPreviewPdf(payload, tenantSlug) {
  const slug = resolverSlug(tenantSlug);
  const marca1 = String(payload.marcaLinha1 || '').trim() || 'MARCA';
  const marca2 = String(payload.marcaLinha2 || '').trim() || 'CONTABILIDADE';
  const contadorNome = String(payload.contadorNome || '').trim() || 'Contador(a)';
  const crc = formatarCrc(String(payload.contadorCrc || '').trim() || '—');
  const razao = String(payload.razaoSocial || '').trim() || 'Razão social';
  const fantasia = String(payload.nomeFantasia || '').trim();
  const endereco = String(payload.endereco || '').trim() || 'endereço cadastrado';
  const cnpj = formatCnpj(payload.cnpj) || '00.000.000/0001-00';
  const pix = String(payload.pixChave || '').trim() || '—';
  const metodo = normalizarPagamentoMetodo(payload.pagamentoMetodo || payload.pagamento_metodo);
  const foro = String(payload.foro || '').trim() || 'comarca do domicílio do contratado';
  const { cssHeaderContrastVars, resolvePdfBrandPalette, paperTitleFromBrand } = require('./pdf-brand-contrast');
  const navy = String(payload.corPrimaria || '').trim() || '#15223f';
  const goldRaw = String(payload.corBarra || payload.corAccent || '').trim() || '#c6a23a';
  const title = paperTitleFromBrand({
    navy,
    gold: goldRaw,
    title: String(payload.corAccent || '').trim(),
  });
  const palette = resolvePdfBrandPalette({ navy, gold: goldRaw, title });
  const gold = goldRaw;
  const goldText = palette.goldText;
  const headContrast = cssHeaderContrastVars({ navy, gold: goldRaw, title });

  let logoUri = null;
  if (payload.logoBase64) {
    const nome = String(payload.logoNome || 'logo.png').toLowerCase();
    const mime = nome.endsWith('.jpg') || nome.endsWith('.jpeg')
      ? 'image/jpeg'
      : nome.endsWith('.webp')
        ? 'image/webp'
        : 'image/png';
    logoUri = `data:${mime};base64,${String(payload.logoBase64)}`;
  } else if (slug) {
    const existente = await loadMarcaEscritorio(slug);
    if (existente?.logo_path && fs.existsSync(existente.logo_path)) {
      const ext = path.extname(existente.logo_path).toLowerCase();
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
      logoUri = `data:${mime};base64,${fs.readFileSync(existente.logo_path).toString('base64')}`;
    }
  }

  const brandTxt = `<div><h1>${escHtml(marca1)}</h1><p>${escHtml(marca2)}</p></div>`;
  const brandHtml = logoUri
    ? `<div class="brand brand--logo"><img class="logo-img" src="${logoUri}" alt="${escHtml(marca1)}" />${brandTxt}</div>`
    : `<div class="brand"><div class="logo"><span></span></div>${brandTxt}</div>`;

  const fantasiaTxt = fantasia && fantasia.toUpperCase() !== razao.toUpperCase()
    ? ` (nome fantasia ${escHtml(fantasia.toUpperCase())})`
    : '';

  const dataHoje = new Date().toLocaleDateString('pt-BR', {
    day: '2-digit', month: 'long', year: 'numeric', timeZone: 'America/Sao_Paulo',
  });

  const css = `:root{--navy:${navy};--navy2:${navy};--gold:${gold};--gold-text:${goldText};--title:${title};${headContrast};--ink:#1f2733;--muted:#5a6473;--line:#e6e8ec;--soft:#f6f7f9}
*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
html,body{background:#fff;color:var(--ink);font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;min-height:297mm;margin:0 auto;padding:0 0 20mm;position:relative}
.head{background:var(--navy);color:var(--head-fg,#fff);padding:15px 28px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.brand{display:flex;align-items:center;gap:12px}
.logo{width:40px;height:40px;border-radius:50%;border:2px solid var(--gold);display:flex;align-items:center;justify-content:center;flex:0 0 40px}
.logo span{width:17px;height:17px;border:2px solid var(--gold);border-radius:50%}
.brand h1{font-size:15px;font-weight:800;letter-spacing:.5px;line-height:1.15;margin:0;color:var(--head-fg,#fff)}
.brand p{font-size:9px;letter-spacing:2.2px;color:var(--gold-text);font-weight:700;margin:3px 0 0;line-height:1.15}
.brand--logo .logo-img{height:52px;width:auto;max-width:180px;flex:0 0 auto;object-fit:contain;display:block;background:transparent}
.brand--logo > div{display:flex;flex-direction:column;justify-content:center;min-height:52px}
.tag{text-align:right;border-left:none;padding:7px 12px;margin-left:12px;background:var(--tag-bg,var(--gold));color:var(--tag-fg,#fff);border-radius:6px;flex:0 0 auto}
.tag b{display:block;font-size:12px;font-weight:800;letter-spacing:.6px;color:inherit}
.tag small{font-size:8.5px;letter-spacing:1.6px;color:inherit;opacity:.92}
.goldrule{height:4px;background:var(--gold)}
.body{padding:22px 28px 8px}
.title{font-size:20px;font-weight:800;line-height:1.15;color:var(--title-safe,var(--title));margin-bottom:8px}
.title em{color:var(--title-safe,var(--title));font-style:normal}
.lead{font-size:11.5px;color:var(--muted);line-height:1.5;margin-bottom:14px}
.lead b{color:var(--title-safe,var(--title))}
.aviso{font-size:9.5px;color:#8a6d1f;background:#fffaf0;border:1px solid #e3c9a0;border-left:4px solid var(--highlight,var(--gold));border-radius:6px;padding:8px 12px;margin-bottom:14px}
.party{font-size:10.5px;line-height:1.55;text-align:justify;margin:0 0 10px}
.party b{color:var(--title-safe,var(--title))}
.sec{margin-top:14px}
.sec-h{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.sec-h .bar{width:4px;height:14px;background:var(--highlight,var(--gold));border-radius:2px}
.sec-h h2{font-size:11px;font-weight:800;letter-spacing:1px;color:var(--title-safe,var(--title));text-transform:uppercase}
.item{font-size:10.5px;line-height:1.5;text-align:justify;margin:0 0 7px}
.sigbox{margin-top:22px;border:1px dashed #c4ccd6;border-radius:8px;padding:14px;background:#fbfcfd;text-align:center}
.sigbox .k{font-size:9px;letter-spacing:.6px;color:var(--muted);font-weight:800;text-transform:uppercase}
.sigbox .n{font-size:11px;font-weight:700;color:var(--title-safe,var(--title));margin-top:6px}
.sigbox .crc{font-size:9px;color:var(--muted);margin-top:2px}
.assin{margin-top:28px;display:grid;grid-template-columns:1fr 1fr;gap:24px}
.assin .ln{border-top:1px solid #94a3b8;padding-top:6px;font-size:9px;color:var(--muted);text-align:center}
.foot{position:absolute;left:0;right:0;bottom:0;padding:10px 28px 14px;border-top:1px solid var(--line);font-size:8.5px;color:var(--muted);display:flex;justify-content:space-between;gap:12px}
.foot b{color:var(--title-safe,var(--title))}`;

  const html = `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}</style></head><body>
<div class="page">
  <div class="head">${brandHtml}
    <div class="tag"><b>CPS</b><small>CONTRATO</small></div>
  </div>
  <div class="goldrule"></div>
  <div class="body">
    <div class="title">Contrato de <em>Prestação de Serviços</em></div>
    <p class="lead"><b>CONTRATO DE PRESTAÇÃO DE SERVIÇOS (CPS)</b> — modelo de prévia com a marca do seu escritório.</p>
    <p class="aviso">Documento de PREVIEW — não tem valor jurídico. Serve só para você conferir logo, cores e layout antes de salvar.</p>

    <p class="party">Pelo presente instrumento particular, as partes a seguir qualificadas:</p>
    <p class="party"><b>CONTRATADA:</b> <b>${escHtml(razao.toUpperCase())}</b>${fantasiaTxt}, pessoa jurídica de direito privado, inscrita no CNPJ sob o nº ${escHtml(cnpj)}, com sede na ${escHtml(endereco)}, neste ato representada por ${escHtml(contadorNome)}, ${escHtml(crc)}, doravante denominada <b>CONTRATADA</b>;</p>
    <p class="party"><b>CONTRATANTE:</b> <b>EMPRESA EXEMPLO LTDA</b> (nome fantasia EXEMPLO), pessoa jurídica de direito privado, inscrita no CNPJ sob o nº 00.000.000/0001-00, com sede no endereço cadastrado, neste ato representada na forma de seus atos constitutivos, doravante denominada <b>CONTRATANTE</b>;</p>
    <p class="party">têm entre si, justas e contratadas, as cláusulas e condições seguintes:</p>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Cláusula 1ª — Do objeto</h2></div>
      <p class="item">1.1. A CONTRATADA prestará à CONTRATANTE serviços contábeis e de apoio administrativo, conforme o escopo acordado entre as partes, com a qualidade técnica e a diligência próprias da atividade.</p>
    </div>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Cláusula 2ª — Da remuneração</h2></div>
      <p class="item">2.1. Pelos serviços, a CONTRATANTE pagará à CONTRATADA o valor mensal acordado, ${
        fraseMeioPagamento(metodo, { pixChave: pix, html: true })
      }, até o dia 10 de cada mês.</p>
    </div>

    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Cláusula 3ª — Do foro</h2></div>
      <p class="item">3.1. Fica eleito o foro da ${escHtml(foro)}, com renúncia a qualquer outro, por mais privilegiado que seja.</p>
    </div>

    <p class="item" style="margin-top:16px">E, por estarem assim justas e contratadas, as partes firmam o presente em 2 (duas) vias de igual teor.</p>
    <p class="item">${escHtml((() => { const cidade = String(foro || '').replace(/^comarca de\s+/i, '').split(',')[0].trim(); return cidade ? `${cidade}, ${dataHoje}.` : `${dataHoje}.`; })())}</p>

    <div class="assin">
      <div class="ln">CONTRATADA<br/>${escHtml(razao)}</div>
      <div class="ln">CONTRATANTE<br/>EMPRESA EXEMPLO LTDA</div>
    </div>

    <div class="sigbox">
      <div class="k">Contador(a) responsável</div>
      <div class="n">${escHtml(contadorNome)}</div>
      <div class="crc">${escHtml(crc)}</div>
    </div>
  </div>
  <div class="foot">
    <span>Prévia gerada em ${escHtml(new Date().toLocaleString('pt-BR'))}. Contrato gerado eletronicamente por ${escHtml(marca1)} · ${escHtml(marca2)}.</span>
    <span><b>${escHtml(marca1)}</b> · ${escHtml(crc)}</span>
  </div>
</div></body></html>`;

  const docPdf = require('./escritorio-documento-pdf.service');
  return docPdf.htmlToPdf(html, { waitUntil: 'domcontentloaded', timeout: 45000 });
}

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

module.exports = {
  MarcaEscritorioError,
  isMarcaEscritorioError,
  CADASTRO_HINT,
  marcaDir,
  resolverSlug,
  loadMarcaEscritorio,
  requireMarcaEscritorio,
  toContratadoCfg,
  salvarMarca,
  getMarcaFormulario,
  gerarPreviewPdf,
  formatarCrc,
  formatCnpj,
  formatCpf,
  METODOS_PAGAMENTO,
  normalizarPagamentoMetodo,
  fraseMeioPagamento,
};
