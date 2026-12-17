/**
 * Config e-Social do empregador.
 *
 * FPAS / código de Terceiros: o sistema SUGERE pelo CNAE/regime, mas NUNCA decide
 * sozinho de forma definitiva — o contador confirma (a alíquota de Terceiros depende
 * de setor/sindicato e tem exceções). Valor confirmado/editado sempre vence a sugestão.
 */
const { pool } = require('../../config/database');

function isLucroPresumido(regime) {
  const r = String(regime || '').toLowerCase();
  return r.includes('presumido') || r === 'lp';
}

/** Setor econômico pela divisão do CNAE (2 primeiros dígitos). */
function setorPorCnae(cnae) {
  const div = Number(String(cnae || '').replace(/\D/g, '').slice(0, 2));
  if (!div) return 'desconhecido';
  if (div >= 1 && div <= 3) return 'rural';
  if (div >= 5 && div <= 33) return 'industria';
  if (div >= 41 && div <= 43) return 'construcao';
  if (div >= 45 && div <= 47) return 'comercio';
  if (div >= 49 && div <= 53) return 'transporte';
  return 'servicos';
}

/**
 * Sugestão FPAS + código de Terceiros (Tabela 4 do e-Social).
 * confianca: 'alta'  → Simples (0000), regra objetiva;
 *            'media' → indústria (0079) / comércio·serviços (0115), casos comuns;
 *            'baixa' → setor que varia muito (transporte, construção, rural) — CONFIRMAR.
 */
function sugerirFpasCodTercs(cnae, regime) {
  if (!isLucroPresumido(regime)) {
    return { fpas: '515', codTercs: '0000', setor: 'simples', confianca: 'alta' };
  }
  const setor = setorPorCnae(cnae);
  if (setor === 'industria') return { fpas: '515', codTercs: '0079', setor, confianca: 'media' };
  if (setor === 'comercio' || setor === 'servicos') return { fpas: '515', codTercs: '0115', setor, confianca: 'media' };
  // transporte (SEST/SENAT), construção, rural (SENAR), desconhecido → varia: confirmar.
  return { fpas: '515', codTercs: '0115', setor, confianca: 'baixa' };
}

async function buscarEmpresaBase(empresaId) {
  const r = await pool.query(
    `SELECT cnae_fiscal, codigo_municipio_ibge, regime_tributario FROM empresas WHERE id = $1`,
    [empresaId],
  );
  return r.rows[0] || null;
}

async function lerConfigRow(empresaId) {
  const r = await pool.query(`SELECT * FROM esocial_empregador_config WHERE empresa_id = $1`, [empresaId]);
  return r.rows[0] || null;
}

/**
 * Config efetiva da empresa: valor salvo (confirmado) vence; senão usa a sugestão do CNAE.
 * Devolve metadados (sugestão + se foi confirmado) para a UI mostrar "confirme".
 */
async function enrichConfigFromEmpresa(empresaId, regimeArg) {
  const emp = await buscarEmpresaBase(empresaId);
  const regime = regimeArg || emp?.regime_tributario;
  const sug = sugerirFpasCodTercs(emp?.cnae_fiscal, regime);
  const cnaePrep = emp?.cnae_fiscal
    ? String(emp.cnae_fiscal).replace(/\D/g, '').padStart(7, '0').slice(0, 7)
    : null;

  const row = await lerConfigRow(empresaId);
  const dados = (row?.dados_json && typeof row.dados_json === 'object') ? row.dados_json : {};

  if (!row) {
    await pool.query(
      `INSERT INTO esocial_empregador_config (empresa_id, class_trib, nat_jur, ind_opt_reg_eletron, dados_json)
       VALUES ($1,$2,'2062',0,$3::jsonb) ON CONFLICT (empresa_id) DO NOTHING`,
      [empresaId, isLucroPresumido(regime) ? '99' : '01', JSON.stringify({ ini_valid: '2026-05' })],
    );
  }

  const fpasEditado = !!dados.fpas;
  const codTercsEditado = !!dados.cod_tercs;

  return {
    classTrib: row?.class_trib || (isLucroPresumido(regime) ? '99' : '01'),
    fpas: dados.fpas || sug.fpas,
    codTercs: dados.cod_tercs || sug.codTercs,
    iniValid: dados.ini_valid || '2026-05',
    iniValidInformado: !!dados.ini_valid_confirmado,
    cnaePrep: dados.cnae_prep || cnaePrep,
    indOptRegEletron: row?.ind_opt_reg_eletron ?? 0,
    // Campos editáveis por evento (S-1000 / S-1005), guardados em dados_json.
    indCoop: dados.ind_coop ?? '0',
    indConstr: dados.ind_constr ?? '0',
    indDesFolha: dados.ind_des_folha ?? '0',
    indPorte: dados.ind_porte === 'S' ? 'S' : '',
    fap: dados.fap || '',
    // metadados para a UI
    cnaeFiscal: cnaePrep,
    sugestao: sug,
    fpasTercsConfirmado: dados.fpas_tercs_confirmado === true,
    fpasTercsEditado: fpasEditado || codTercsEditado,
  };
}

/** Salva (e confirma) FPAS/Terceiros/classTrib informados pelo contador. */
const OPCOES_S1000 = Object.freeze({
  classTrib: ['01', '02', '03', '04', '99'],
  indCoop: ['0', '1', '2', '3'],
  indConstr: ['0', '1'],
  indDesFolha: ['0', '1', '2'],
  indPorte: ['', 'S'],
});

function erro400(msg) {
  const err = new Error(msg);
  err.status = 400;
  return err;
}

/** FAP do S-1005: 0,5000 a 2,0000, até 4 casas (XSD TS_fap). Vazio = não informar. */
function normalizarFap(valor) {
  if (valor == null || String(valor).trim() === '') return '';
  const n = Number(String(valor).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0.5 || n > 2) throw erro400('FAP deve estar entre 0,5000 e 2,0000.');
  return n.toFixed(4);
}

function validarOpcao(campo, valor) {
  if (valor == null) return undefined;
  const v = String(valor);
  if (!OPCOES_S1000[campo].includes(v)) throw erro400(`Valor inválido para ${campo}: ${v}.`);
  return v;
}

const TABELA04 = require('../../data/esocial/tabela04-fpas-terceiros.json');

/**
 * FPAS × Terceiros só na combinação da Tabela 04 oficial (erro 247 no eSocial).
 * Simples/MEI (classTrib 01–04): Terceiros obrigatoriamente 0000.
 */
function validarFpasTerceiros(classTrib, fpas, codTercs) {
  const linha = TABELA04.fpas.find((f) => f.fpas === String(fpas || ''));
  if (!linha) throw erro400(`FPAS ${fpas || '(vazio)'} não existe na Tabela 04 do eSocial.`);
  const simples = ['01', '02', '03', '04'].includes(String(classTrib || ''));
  if (simples) {
    if (String(codTercs) !== '0000') throw erro400('Simples Nacional/MEI (classificação 01 a 04): o código de Terceiros deve ser 0000.');
    return;
  }
  if (!linha.terceiros.some((t) => t.codigo === String(codTercs))) {
    const validos = linha.terceiros.map((t) => t.codigo).join(', ') || 'nenhum';
    throw erro400(`Terceiros ${codTercs} não vale para o FPAS ${linha.fpas}. Válidos: ${validos}.`);
  }
}

async function salvarConfigEmpregador(empresaId, {
  fpas, codTercs, classTrib, iniValid, cnaePrep, indCoop, indConstr, indDesFolha, indPorte, fap,
} = {}) {
  if (classTrib != null) validarOpcao('classTrib', classTrib);
  const extras = {
    ind_coop: validarOpcao('indCoop', indCoop),
    ind_constr: validarOpcao('indConstr', indConstr),
    ind_des_folha: validarOpcao('indDesFolha', indDesFolha),
    ind_porte: validarOpcao('indPorte', indPorte),
    fap: fap !== undefined ? normalizarFap(fap) : undefined,
  };
  // indDesFolha = 1 só com classTrib 02/03/99 (regra do S-1000).
  if (extras.ind_des_folha === '1' && classTrib && !['02', '03', '99'].includes(String(classTrib))) {
    throw erro400('Desoneração da folha (1) só vale para classificação 02, 03 ou 99.');
  }
  if (iniValid && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(iniValid))) {
    const err = new Error('Início no eSocial inválido. Use o formato AAAA-MM.');
    err.status = 400;
    throw err;
  }
  const cnae = cnaePrep != null ? String(cnaePrep).replace(/\D/g, '') : '';
  if (cnaePrep != null && cnaePrep !== '' && cnae.length !== 7) {
    const err = new Error('CNAE preponderante deve ter 7 dígitos.');
    err.status = 400;
    throw err;
  }
  const row = await lerConfigRow(empresaId);
  const atual = (row?.dados_json && typeof row.dados_json === 'object') ? row.dados_json : {};
  const novo = { ...atual, fpas_tercs_confirmado: true };
  if (fpas != null && fpas !== '') novo.fpas = String(fpas).replace(/\D/g, '').slice(0, 3);
  if (codTercs != null && codTercs !== '') novo.cod_tercs = String(codTercs).replace(/\D/g, '').padStart(4, '0').slice(-4);
  if (iniValid) { novo.ini_valid = iniValid; novo.ini_valid_confirmado = true; }
  if (cnae) novo.cnae_prep = cnae;
  for (const [k, v] of Object.entries(extras)) if (v !== undefined) novo[k] = v;
  if ((fpas != null && fpas !== '') || (codTercs != null && codTercs !== '')) {
    validarFpasTerceiros(classTrib || row?.class_trib, novo.fpas, novo.cod_tercs);
  }

  await pool.query(
    `INSERT INTO esocial_empregador_config (empresa_id, class_trib, nat_jur, ind_opt_reg_eletron, dados_json)
     VALUES ($1,$2,'2062',0,$3::jsonb)
     ON CONFLICT (empresa_id) DO UPDATE SET
       class_trib = COALESCE($2, esocial_empregador_config.class_trib),
       dados_json = $3::jsonb,
       atualizado_em = NOW()`,
    [empresaId, classTrib || row?.class_trib || null, JSON.stringify(novo)],
  );
  return enrichConfigFromEmpresa(empresaId);
}

// Back-compat: callers antigos.
async function getOrCreateConfig(empresaId, regime) {
  return enrichConfigFromEmpresa(empresaId, regime);
}
function defaultsPorRegime(regime) {
  const lp = isLucroPresumido(regime);
  return { class_trib: lp ? '99' : '01', cod_tercs: lp ? '0115' : '0000', fpas: '515', ini_valid: '2026-05', ind_opt_reg_eletron: 0, nat_jur: '2062' };
}

module.exports = {
  OPCOES_S1000,
  validarFpasTerceiros,
  normalizarFap,
  isLucroPresumido,
  setorPorCnae,
  sugerirFpasCodTercs,
  defaultsPorRegime,
  getOrCreateConfig,
  enrichConfigFromEmpresa,
  salvarConfigEmpregador,
};
