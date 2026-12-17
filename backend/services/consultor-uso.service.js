/**
 * Consumo do Consultor — acumula uso (tokens/buscas) por escritorio e por modelo.
 *
 * Tabelas tenant:
 *  - consultor_uso: total agregado do mes (compat)
 *  - consultor_uso_modelo: detalhe por modelo Anthropic
 *
 * Limite mensal em US$ vem de escritorios.consultor_limite_usd (central).
 * Custo calculado com precos do catalogo modelos-consultor.js.
 */

const segredos = require('../nucleo/seguranca/segredos');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const { encryptSensitiveFields } = require('../utils/encryptFields');

const LIMITE_PADRAO_USD = Number(process.env.CONSULTOR_LIMITE_USD_DEFAULT) || 2;

function limiteUsd(tenantOrSlug) {
  if (tenantOrSlug && typeof tenantOrSlug === 'object') {
    const raw = tenantOrSlug.consultor_limite_usd;
    if (raw != null && raw !== '') {
      const dbVal = Number(raw);
      if (dbVal === 0) return 0;
      if (Number.isFinite(dbVal) && dbVal > 0) return dbVal;
    }
    tenantOrSlug = tenantOrSlug.slug;
  }
  const slug = tenantOrSlug;
  const suf = segredos.sufixoTenant(slug);
  const porTenant = suf ? process.env[`CONSULTOR_LIMITE_USD__${suf}`] : null;
  const envGeral = process.env.CONSULTOR_LIMITE_USD;
  const envVal = Number(porTenant || envGeral);
  if (envVal > 0) return envVal;
  if (envGeral === '0' || porTenant === '0') return 0;
  return LIMITE_PADRAO_USD;
}

function mesAtual() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function normalizar(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

function normLinha(l) {
  return {
    mensagens: Number(l.mensagens),
    tokens_in: Number(l.tokens_in),
    tokens_out: Number(l.tokens_out),
    buscas_web: Number(l.buscas_web),
    modelo: l.modelo || null,
  };
}

function custoDe(l, modeloId) {
  return modelosConsultor.custoDeLinha(l, modeloId || l.modelo);
}

async function temTabelaModelo(db) {
  try {
    const r = await db.tenant.query(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = 'consultor_uso_modelo' LIMIT 1`
    );
    return r.rows.length > 0;
  } catch {
    return false;
  }
}

/** Acumula consumo agregado + por modelo. */
async function registrar({
  db,
  modelo,
  tokensEntrada = 0,
  tokensSaida = 0,
  buscas = 0,
  termosBusca = [],
}) {
  if (!db?.tenant) return;
  const mes = mesAtual();
  const modeloId = modelosConsultor.validar(modelo).id;

  await db.tenant.query(
    `INSERT INTO consultor_uso (mes, mensagens, tokens_in, tokens_out, buscas_web)
       VALUES ($1, 1, $2, $3, $4)
     ON CONFLICT (mes) DO UPDATE SET
       mensagens  = consultor_uso.mensagens  + 1,
       tokens_in  = consultor_uso.tokens_in  + EXCLUDED.tokens_in,
       tokens_out = consultor_uso.tokens_out + EXCLUDED.tokens_out,
       buscas_web = consultor_uso.buscas_web + EXCLUDED.buscas_web,
       atualizado_em = NOW()`,
    [mes, tokensEntrada, tokensSaida, buscas]
  );

  if (await temTabelaModelo(db)) {
    await db.tenant.query(
      `INSERT INTO consultor_uso_modelo (mes, modelo, mensagens, tokens_in, tokens_out, buscas_web)
         VALUES ($1, $2, 1, $3, $4, $5)
       ON CONFLICT (mes, modelo) DO UPDATE SET
         mensagens  = consultor_uso_modelo.mensagens  + 1,
         tokens_in  = consultor_uso_modelo.tokens_in  + EXCLUDED.tokens_in,
         tokens_out = consultor_uso_modelo.tokens_out + EXCLUDED.tokens_out,
         buscas_web = consultor_uso_modelo.buscas_web + EXCLUDED.buscas_web,
         atualizado_em = NOW()`,
      [mes, modeloId, tokensEntrada, tokensSaida, buscas]
    );
  }

  if (db.referencia && Array.isArray(termosBusca)) {
    for (const t of termosBusca) {
      const norm = normalizar(t.termo);
      if (!norm) continue;
      const enc = encryptSensitiveFields('consultor_web_cache', {
        resultado: t.resultado || null,
      });
      await db.referencia.query(
        `INSERT INTO consultor_web_cache (termo, termo_norm, resultado) VALUES ($1, $2, $3)`,
        [t.termo, norm, enc.resultado || null]
      ).catch(() => {});
    }
  }
}

/** Totais do escritorio: mes atual + acumulado, custo por modelo. */
async function obter(db, tenantOrSlug) {
  const tenant = typeof tenantOrSlug === 'object' ? tenantOrSlug : null;
  const slug = tenant?.slug || tenantOrSlug;
  const limite = limiteUsd(tenant || slug);
  const chavePropria = segredos.temChavePropriaQualquer(slug);
  const modeloPadrao = modelosConsultor.resolver(null, tenant?.consultor_modelo);
  const vazio = { mensagens: 0, tokens_in: 0, tokens_out: 0, buscas_web: 0 };

  if (!db?.tenant) {
    return {
      mes: { ...vazio, custoUsd: 0 },
      total: { ...vazio, custoUsd: 0 },
      porModelo: [],
      limiteUsd: limite,
      chavePropria,
      modelo: modeloPadrao.id,
      modeloNome: modeloPadrao.nome,
      contextoMax: modeloPadrao.contexto,
    };
  }

  const mes = mesAtual();
  let linhasModelo = [];
  if (await temTabelaModelo(db)) {
    const rm = await db.tenant.query(
      'SELECT mes, modelo, mensagens, tokens_in, tokens_out, buscas_web FROM consultor_uso_modelo'
    );
    linhasModelo = rm.rows;
  }

  const r = await db.tenant.query('SELECT mes, mensagens, tokens_in, tokens_out, buscas_web FROM consultor_uso');
  const linhaMesAgg = r.rows.find((x) => x.mes === mes) || vazio;
  const totalAgg = r.rows.reduce((a, x) => ({
    mensagens: a.mensagens + Number(x.mensagens),
    tokens_in: a.tokens_in + Number(x.tokens_in),
    tokens_out: a.tokens_out + Number(x.tokens_out),
    buscas_web: a.buscas_web + Number(x.buscas_web),
  }), { ...vazio });

  const linhasMesModelo = linhasModelo.filter((x) => x.mes === mes);
  const porModelo = linhasMesModelo.map((row) => {
    const n = normLinha(row);
    return { ...n, custoUsd: custoDe(n, row.modelo) };
  });

  const custoMes = porModelo.length
    ? porModelo.reduce((s, x) => s + x.custoUsd, 0)
    : custoDe(normLinha(linhaMesAgg), modeloPadrao.id);

  const porModeloTotal = {};
  for (const row of linhasModelo) {
    const id = row.modelo;
    if (!porModeloTotal[id]) {
      porModeloTotal[id] = { modelo: id, ...vazio, custoUsd: 0 };
    }
    const n = normLinha(row);
    porModeloTotal[id].mensagens += n.mensagens;
    porModeloTotal[id].tokens_in += n.tokens_in;
    porModeloTotal[id].tokens_out += n.tokens_out;
    porModeloTotal[id].buscas_web += n.buscas_web;
    porModeloTotal[id].custoUsd += custoDe(n, id);
  }

  const m = normLinha(linhaMesAgg);
  const t = normLinha(totalAgg);

  return {
    mes: { ...m, custoUsd: Math.round(custoMes * 10000) / 10000 },
    total: { ...t, custoUsd: custoDe(t, modeloPadrao.id) },
    porModelo,
    porModeloTotal: Object.values(porModeloTotal),
    limiteUsd: limite,
    chavePropria,
    modelo: modeloPadrao.id,
    modeloNome: modeloPadrao.nome,
    contextoMax: modeloPadrao.contexto,
  };
}

module.exports = { registrar, obter, limiteUsd, modelosConsultor };
