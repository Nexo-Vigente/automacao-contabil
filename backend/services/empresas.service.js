/**
 * Serviço: cadastro de empresas (persistência no PostgreSQL).
 * Campos sensíveis são criptografados no banco (ENCRYPTION_KEY no .env).
 */
const { pool } = require('../config/database');
const { resolveDb } = require('../utils/resolveDb');
const carteiraEscritorio = require('../utils/carteiraEscritorio');
const { encryptSensitiveFields, decryptSensitiveFields, decryptSensitiveFieldsArray } = require('../utils/encryptFields');
const quadroService = require('./quadro.service');
const empresaSociosService = require('./empresa-socios.service');
const empresaParcelamentoService = require('./empresa-parcelamento.service');
const cnaeAnexoSimples = require('./cnae-anexo-simples.service');
const logger = require('../utils/logger');
const { isEmpresaSandbox } = require('../utils/empresa-sandbox');

const MAX_EMPRESAS_PER_USER = parseInt(process.env.MAX_COMPANIES_PER_USER, 10) || 1;

/** Pool do tenant (request) ou fallback dev. */
function dbFrom(opts = {}) {
  return resolveDb(opts);
}

function cpfValido(valor) {
  const cpf = String(valor || '').replace(/\D/g, '');
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false;
  const digito = (base, peso) => {
    let soma = 0;
    for (let i = 0; i < base.length; i += 1) soma += Number(base[i]) * (peso - i);
    const resto = (soma * 10) % 11;
    return resto === 10 ? 0 : resto;
  };
  return digito(cpf.slice(0, 9), 10) === Number(cpf[9])
    && digito(cpf.slice(0, 10), 11) === Number(cpf[10]);
}

/**
 * Lista empresas da carteira do escritório (compartilhada entre usuários do tenant).
 */
async function listar(_userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  const result = await db.query(
    `SELECT e.id, e.cnpj, e.tipo_pessoa, e.cpf, e.cei_caepf, e.razao_social, e.nome_fantasia, e.regime_tributario,
            e.municipio, e.uf, e.numero_empresa, e.created_at
     FROM empresas e
     ORDER BY e.regime_tributario, e.razao_social`
  );
  return decryptSensitiveFieldsArray('empresas', result.rows);
}

/**
 * Helper: empresa é cliente da Carteira de Contadores (cps_co)?
 * Cliente cps_co é apoio admin + TI — NÃO tem obrigações fiscais.
 * Deve ser excluído de Agenda Tributária, Dashboard, notificações Telegram, fluxos Serpro.
 */
function isClienteContador(row) {
  const snapRaw = row?.cps_snapshot;
  if (!snapRaw) return false;
  try {
    const snap = typeof snapRaw === 'string' ? JSON.parse(snapRaw) : snapRaw;
    return snap?.draft?.cpsVariant === 'cps_co';
  } catch (_) {
    return false;
  }
}

/**
 * Lista apenas empresas FISCAIS do usuário (exclui Carteira de Contadores).
 * Use em Agenda, Dashboard de Entregas, obrigações, Telegram, qualquer agregação fiscal.
 */
async function listarFiscais(_userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  const result = await db.query(
    `SELECT e.id, e.cnpj, e.tipo_pessoa, e.cpf, e.cei_caepf, e.razao_social, e.nome_fantasia, e.regime_tributario, e.municipio, e.uf,
            COALESCE(to_jsonb(e)->>'status_cliente', 'ativo') AS status_cliente, e.created_at, e.cps_snapshot
     FROM empresas e
     ORDER BY e.regime_tributario, e.razao_social`
  );
  const all = decryptSensitiveFieldsArray('empresas', result.rows);
  return all
    .filter((row) => row.tipo_pessoa === 'PJ' && String(row.cnpj || '').replace(/\D/g, '').length === 14)
    .filter((row) => (row.status_cliente || 'ativo') !== 'inativo')
    .filter((row) => !isEmpresaSandbox(row))
    .filter((row) => !isClienteContador(row))
    .map(({ cps_snapshot: _unused, ...rest }) => rest); // não vaza snapshot adiante
}

/**
 * Busca uma empresa por id (todos os campos, para detalhe).
 * Só retorna se a empresa existir na carteira do escritório (tenant).
 */
async function buscarPorId(id, _userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  if (!(await carteiraEscritorio.empresaExiste(id, db))) return null;
  const result = await db.query('SELECT * FROM empresas WHERE id = $1', [id]);
  let row = result.rows[0] || null;
  if (!row) return null;
  row = decryptSensitiveFields('empresas', row);
  if (row.cnaes_secundarios && typeof row.cnaes_secundarios === 'string') {
    try {
      row.cnaes_secundarios = JSON.parse(row.cnaes_secundarios);
    } catch (_) {}
  }
  if (row.qsa && typeof row.qsa === 'string') {
    try {
      row.qsa = JSON.parse(row.qsa);
    } catch (_) {}
  }
  if (row.regime_tributario_anos && typeof row.regime_tributario_anos === 'string') {
    try {
      row.regime_tributario_anos = JSON.parse(row.regime_tributario_anos);
    } catch (_) {}
  }
  if (row.cps_snapshot && typeof row.cps_snapshot === 'string') {
    try {
      row.cps_snapshot = JSON.parse(row.cps_snapshot);
    } catch (_) {
      row.cps_snapshot = null;
    }
  }
  row.qsa = await empresaSociosService.mesclarEsocialNoQsa(id, row.qsa);
  row.parcelamentos = await empresaParcelamentoService.listarPorEmpresa(id);
  row.anexos_simples_manual = parseAnexosManual(row.anexos_simples_manual);
  // Anexo efetivo = o gravado na empresa (manual ou pré-preenchido no cadastro).
  // Não infere de novo na leitura: a base antiga curada foi aposentada.
  row.anexos_simples_efetivos = row.anexos_simples_manual?.length
    ? row.anexos_simples_manual
    : [];
  return row;
}

/** Identificação mínima para documentos, sempre consultada no banco físico do tenant. */
async function buscarIdentificacaoPorId(id, _userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  if (!(await carteiraEscritorio.empresaExiste(id, db))) return null;
  const result = await db.query(
    'SELECT id, numero_empresa, razao_social, nome_fantasia FROM empresas WHERE id = $1',
    [id]
  );
  const row = result.rows[0] || null;
  return row ? decryptSensitiveFields('empresas', row) : null;
}

function parseAnexosManual(val) {
  const valid = new Set(['I', 'II', 'III', 'IV', 'V']);
  const ordem = ['I', 'II', 'III', 'IV', 'V'];
  let arr = val;
  if (typeof arr === 'string') {
    try { arr = JSON.parse(arr); } catch (_) { arr = null; }
  }
  if (!Array.isArray(arr)) return null;
  const out = [...new Set(arr.map((a) => String(a).toUpperCase().trim()).filter((a) => valid.has(a)))];
  out.sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b));
  return out.length ? out : null;
}

/**
 * Grava snapshot do CPS (rascunho do formulário + texto do contrato) na empresa.
 * @param {object} snapshot — { v, updated_at, draft?, contract_text? }
 */
async function persistCpsSnapshot(empresaId, _userId, snapshot, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  if (!(await carteiraEscritorio.empresaExiste(empresaId, db))) return false;
  const json = JSON.stringify(snapshot);
  const enc = encryptSensitiveFields('empresas', { cps_snapshot: json });
  await db.query('UPDATE empresas SET cps_snapshot = $1, updated_at = NOW() WHERE id = $2', [
    enc.cps_snapshot,
    empresaId,
  ]);
  return true;
}

/**
 * Exclui PERMANENTEMENTE uma empresa por id (apenas se pertencer ao usuário).
 */
async function excluir(id, _userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  if (!(await carteiraEscritorio.empresaExiste(id, db))) {
    const err = new Error('Empresa não encontrada ou você não tem permissão para excluí-la.');
    err.status = 403;
    throw err;
  }
  // Se pertence, exclui
  const result = await db.query(
    'DELETE FROM empresas WHERE id = $1 RETURNING id',
    [id]
  );
  return result.rowCount > 0;
}

/**
 * Cria uma empresa no banco e vincula ao usuário.
 */
async function criar(body, userId, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  const tipoPessoa = ['PF', 'PF_CEI'].includes(body.tipo_pessoa) ? body.tipo_pessoa : 'PJ';
  const cnpj = tipoPessoa === 'PJ'
    ? String((body.cnpj || '').replace(/\D/g, '')).slice(0, 14)
    : null;
  const cpf = tipoPessoa !== 'PJ' ? String(body.cpf || '').replace(/\D/g, '').slice(0, 11) : null;
  const ceiCaepf = tipoPessoa === 'PF_CEI' ? String(body.cei_caepf || '').replace(/\D/g, '').slice(0, 14) : null;
  const razao_social = body.razao_social || '';
  if (tipoPessoa === 'PJ' && (!cnpj || cnpj.length !== 14)) {
    const err = new Error('CNPJ inválido.');
    err.status = 400;
    throw err;
  }
  if (tipoPessoa !== 'PJ' && !cpfValido(cpf)) {
    const err = new Error('CPF inválido para pessoa física.');
    err.status = 400;
    throw err;
  }
  if (tipoPessoa === 'PF_CEI' && ![12, 14].includes(ceiCaepf.length)) {
    const err = new Error('Informe CEI com 12 dígitos ou CAEPF com 14 dígitos.');
    err.status = 400;
    throw err;
  }
  if (!razao_social.trim()) {
    const err = new Error('Razão social é obrigatória.');
    err.status = 400;
    throw err;
  }

  const cnaesSecundarios = body.cnaes_secundarios != null
    ? (typeof body.cnaes_secundarios === 'string' ? body.cnaes_secundarios : JSON.stringify(body.cnaes_secundarios))
    : null;
  const regimeTributarioAnos = body.regime_tributario_anos != null
    ? (typeof body.regime_tributario_anos === 'string' ? body.regime_tributario_anos : JSON.stringify(body.regime_tributario_anos))
    : null;
  const qsa = body.qsa != null
    ? (typeof body.qsa === 'string' ? body.qsa : JSON.stringify(body.qsa))
    : null;

  // Iniciar transação
  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // Limite = plano do escritório (central)
    const limiteEmpresas = await carteiraEscritorio.limiteEmpresasEscritorio(userId);
    const countResult = await client.query(
      'SELECT COUNT(*)::int as total FROM empresas'
    );
    const totalEmpresas = countResult.rows[0]?.total ?? 0;
    if (totalEmpresas >= limiteEmpresas) {
      const err = new Error(`Limite de ${limiteEmpresas} empresas do escritório atingido. Entre em contato para ampliar.`);
      err.status = 403;
      throw err;
    }

    let existingInEscritorio;
    if (tipoPessoa === 'PJ') {
      existingInEscritorio = await client.query(
        `SELECT id, razao_social FROM empresas WHERE cnpj = $1`, [cnpj]
      );
    } else {
      const candidatos = await client.query(
        `SELECT id, razao_social, cpf, cei_caepf FROM empresas WHERE tipo_pessoa IN ('PF', 'PF_CEI')`
      );
      existingInEscritorio = {
        rows: decryptSensitiveFieldsArray('empresas', candidatos.rows)
          .filter((row) => String(row.cpf || '').replace(/\D/g, '') === cpf
            || (ceiCaepf && String(row.cei_caepf || '').replace(/\D/g, '') === ceiCaepf)),
      };
    }

    if (existingInEscritorio.rows.length > 0) {
      const rowDec = decryptSensitiveFields('empresas', existingInEscritorio.rows[0]);
      const err = new Error(`Este cliente já está na carteira do escritório: ${rowDec.razao_social || '—'}`);
      err.status = 409;
      throw err;
    }

    // Nova empresa na carteira compartilhada
    const anexosCadastro = cnaeAnexoSimples.anexosParaCadastro(body);
    const rowToSave = {
        cnpj,
        tipo_pessoa: tipoPessoa,
        cpf,
        cei_caepf: ceiCaepf,
        razao_social: razao_social.trim(),
        nome_fantasia: body.nome_fantasia || null,
        porte: body.porte || null,
        codigo_porte: body.codigo_porte != null ? body.codigo_porte : null,
        natureza_juridica: body.natureza_juridica || null,
        codigo_natureza_juridica: body.codigo_natureza_juridica != null ? body.codigo_natureza_juridica : null,
        identificador_matriz_filial: body.identificador_matriz_filial != null ? body.identificador_matriz_filial : null,
        descricao_identificador_matriz_filial: body.descricao_identificador_matriz_filial || null,
        descricao_situacao_cadastral: body.descricao_situacao_cadastral || null,
        situacao_cadastral: body.situacao_cadastral != null ? body.situacao_cadastral : null,
        data_situacao_cadastral: body.data_situacao_cadastral || null,
        descricao_motivo_situacao_cadastral: body.descricao_motivo_situacao_cadastral || null,
        data_inicio_atividade: body.data_inicio_atividade || null,
        capital_social: body.capital_social != null ? Number(body.capital_social) : null,
        qualificacao_do_responsavel: body.qualificacao_do_responsavel || null,
        situacao_especial: body.situacao_especial || null,
        data_situacao_especial: body.data_situacao_especial || null,
        nome_cidade_no_exterior: body.nome_cidade_no_exterior || null,
        pais: body.pais || null,
        codigo_pais: body.codigo_pais != null ? String(body.codigo_pais) : null,
        ente_federativo_responsavel: body.ente_federativo_responsavel || null,
        tipo_logradouro: body.tipo_logradouro || null,
        logradouro: body.logradouro || null,
        numero: body.numero || null,
        complemento: body.complemento || null,
        bairro: body.bairro || null,
        municipio: body.municipio || null,
        codigo_municipio: body.codigo_municipio || null,
        codigo_municipio_ibge: body.codigo_municipio_ibge != null ? body.codigo_municipio_ibge : null,
        uf: body.uf ? String(body.uf).trim().slice(0, 2).toUpperCase() : null,
        cep: body.cep ? String(body.cep).replace(/\D/g, '').slice(0, 8) : null,
        ddd_telefone_1: body.ddd_telefone_1 || null,
        ddd_telefone_2: body.ddd_telefone_2 || null,
        ddd_fax: body.ddd_fax || null,
        email: body.email || null,
        cnae_fiscal: body.cnae_fiscal != null ? Number(body.cnae_fiscal) : null,
        cnae_fiscal_descricao: body.cnae_fiscal_descricao || null,
        cnaes_secundarios: cnaesSecundarios,
        opcao_pelo_simples: body.opcao_pelo_simples === true || body.opcao_pelo_simples === 'true',
        data_opcao_simples: body.data_opcao_simples || null,
        data_exclusao_simples: body.data_exclusao_simples || null,
        opcao_pelo_mei: body.opcao_pelo_mei === true || body.opcao_pelo_mei === 'true',
        data_opcao_mei: body.data_opcao_mei || null,
        data_exclusao_mei: body.data_exclusao_mei || null,
        regime_tributario_anos: regimeTributarioAnos,
        regime_tributario: body.regime_tributario || null,
        qsa,
        anexos_simples_manual: anexosCadastro ? JSON.stringify(anexosCadastro) : null,
    };
    const encrypted = encryptSensitiveFields('empresas', rowToSave);
    const result = await client.query(
      `INSERT INTO empresas (
        cnpj, tipo_pessoa, cpf, cei_caepf, razao_social, nome_fantasia, porte, codigo_porte, natureza_juridica, codigo_natureza_juridica,
        identificador_matriz_filial, descricao_identificador_matriz_filial,
        descricao_situacao_cadastral, situacao_cadastral, data_situacao_cadastral, descricao_motivo_situacao_cadastral,
        data_inicio_atividade, capital_social, qualificacao_do_responsavel,
        situacao_especial, data_situacao_especial, nome_cidade_no_exterior, pais, codigo_pais, ente_federativo_responsavel,
        tipo_logradouro, logradouro, numero, complemento, bairro, municipio, codigo_municipio, codigo_municipio_ibge, uf, cep,
        ddd_telefone_1, ddd_telefone_2, ddd_fax, email,
        cnae_fiscal, cnae_fiscal_descricao, cnaes_secundarios,
        opcao_pelo_simples, data_opcao_simples, data_exclusao_simples,
        opcao_pelo_mei, data_opcao_mei, data_exclusao_mei,
        regime_tributario_anos, regime_tributario, qsa, anexos_simples_manual
      ) VALUES (${Array.from({ length: 52 }, (_, i) => `$${i + 1}`).join(', ')})
      RETURNING id, cnpj, tipo_pessoa, cpf, cei_caepf, razao_social, nome_fantasia, regime_tributario, anexos_simples_manual, created_at`,
      [
        encrypted.cnpj,
        encrypted.tipo_pessoa,
        encrypted.cpf,
        encrypted.cei_caepf,
        encrypted.razao_social,
        encrypted.nome_fantasia,
        encrypted.porte,
        encrypted.codigo_porte,
        encrypted.natureza_juridica,
        encrypted.codigo_natureza_juridica,
        encrypted.identificador_matriz_filial,
        encrypted.descricao_identificador_matriz_filial,
        encrypted.descricao_situacao_cadastral,
        encrypted.situacao_cadastral,
        encrypted.data_situacao_cadastral,
        encrypted.descricao_motivo_situacao_cadastral,
        encrypted.data_inicio_atividade,
        encrypted.capital_social,
        encrypted.qualificacao_do_responsavel,
        encrypted.situacao_especial,
        encrypted.data_situacao_especial,
        encrypted.nome_cidade_no_exterior,
        encrypted.pais,
        encrypted.codigo_pais,
        encrypted.ente_federativo_responsavel,
        encrypted.tipo_logradouro,
        encrypted.logradouro,
        encrypted.numero,
        encrypted.complemento,
        encrypted.bairro,
        encrypted.municipio,
        encrypted.codigo_municipio,
        encrypted.codigo_municipio_ibge,
        encrypted.uf,
        encrypted.cep,
        encrypted.ddd_telefone_1,
        encrypted.ddd_telefone_2,
        encrypted.ddd_fax,
        encrypted.email,
        encrypted.cnae_fiscal,
        encrypted.cnae_fiscal_descricao,
        encrypted.cnaes_secundarios,
        encrypted.opcao_pelo_simples,
        encrypted.data_opcao_simples,
        encrypted.data_exclusao_simples,
        encrypted.opcao_pelo_mei,
        encrypted.data_opcao_mei,
        encrypted.data_exclusao_mei,
        encrypted.regime_tributario_anos,
        encrypted.regime_tributario,
        encrypted.qsa,
        encrypted.anexos_simples_manual,
    ]
    );
    let empresa = decryptSensitiveFields('empresas', result.rows[0]);
    empresa.anexos_simples_manual = parseAnexosManual(empresa.anexos_simples_manual);
    const numCnaeSec = body.cnaes_secundarios ? (Array.isArray(body.cnaes_secundarios) ? body.cnaes_secundarios.length : 1) : 0;
    logger.block([
      '[Cadastro] Nova empresa criada (carteira compartilhada do escritório).',
      `→ Empresa ID: ${empresa.id}`,
      `→ CNAE principal: ${body.cnae_fiscal ?? '—'} ${(body.cnae_fiscal_descricao || '').slice(0, 50)}`,
      `→ CNAEs secundários: ${numCnaeSec}`,
      `→ Regime: ${body.regime_tributario ?? '—'}`,
      `→ Anexos SN: ${(empresa.anexos_simples_manual || []).join('+') || '—'}`,
    ]);

    // 3. Quadro COMPARTILHADO do escritório (modelo Cérebro):
    //    1 cartão por empresa_id — user_id = quem cadastrou (auditoria).
    //    JWT (central) pode ≠ id em users do tenant → resolver FK antes do INSERT.
    const fkUserId = await quadroService.resolverUserIdFkTenant(userId, client.query.bind(client));
    let quadroId = null;
    try {
      quadroId = body.quadro_id ? Number(body.quadro_id) : null;
      if (!quadroId) {
        quadroId = await quadroService.getOuCriarQuadroPadrao(userId, client);
      } else {
        const checkQuadro = await client.query(
          'SELECT id FROM quadros WHERE id = $1',
          [quadroId]
        );
        if (checkQuadro.rows.length === 0) {
          quadroId = await quadroService.getOuCriarQuadroPadrao(userId, client);
        }
      }
      const maxOrdem = await client.query(
        'SELECT COALESCE(MAX(ordem), 0)::int + 1 as prox FROM cartoes WHERE quadro_id = $1',
        [quadroId]
      );
      const ordem = maxOrdem.rows[0]?.prox ?? 1;
      await client.query(
        `INSERT INTO user_companies (user_id, empresa_id, quadro_id, ordem)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, empresa_id) DO NOTHING`,
        [fkUserId, empresa.id, quadroId, ordem]
      );
      const tituloCartao = (empresa.nome_fantasia || empresa.razao_social || 'Empresa').trim();
      const encTitulo = encryptSensitiveFields('cartoes', { titulo: tituloCartao });
      const cartaoExistente = await client.query(
        'SELECT id FROM cartoes WHERE empresa_id = $1 LIMIT 1',
        [empresa.id]
      );
      if (cartaoExistente.rows.length === 0) {
        await client.query(
          'INSERT INTO cartoes (user_id, quadro_id, ordem, titulo, empresa_id) VALUES ($1, $2, $3, $4, $5)',
          [fkUserId, quadroId, ordem, encTitulo.titulo ?? tituloCartao, empresa.id]
        );
      }
    } catch (quadroErr) {
      const msg = String(quadroErr.message || '');
      if (msg.includes('quadros') || msg.includes('quadro_id') || msg.includes('does not exist')) {
        await client.query(
          'INSERT INTO user_companies (user_id, empresa_id) VALUES ($1, $2) ON CONFLICT (user_id, empresa_id) DO NOTHING',
          [fkUserId, empresa.id]
        );
      } else {
        throw quadroErr;
      }
    }

    logger.block([
      '[Cadastro] Empresa vinculada ao quadro do escritório.',
      `→ user_id JWT: ${userId} · FK tenant: ${fkUserId} | empresa_id: ${empresa.id} | quadro_id: ${quadroId ?? '—'}`,
    ]);

    logger.block([
      '========== CADASTRO — RESUMO (auditoria) ==========',
      `Empresa ID: ${empresa.id} (carteira compartilhada do escritório)`,
      `Documento: ${['PF', 'PF_CEI'].includes(tipoPessoa) ? 'CPF protegido' : cnpj}`,
      `Regime: ${empresa.regime_tributario ?? '—'}`,
      `CNAE principal: ${body.cnae_fiscal ?? '—'}`,
      `CNAEs secundários: ${numCnaeSec}`,
      '===================================================',
    ]);

    await client.query('COMMIT');
    return empresa;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

const CAMPOS_ATUALIZAVEIS = [
  'status_cliente', 'numero_empresa', 'tipo_pessoa', 'cpf', 'cei_caepf',
  'razao_social', 'nome_fantasia', 'porte', 'codigo_porte', 'natureza_juridica',
  'codigo_natureza_juridica', 'identificador_matriz_filial', 'descricao_identificador_matriz_filial',
  'descricao_situacao_cadastral', 'situacao_cadastral', 'data_situacao_cadastral',
  'descricao_motivo_situacao_cadastral', 'data_inicio_atividade', 'capital_social',
  'qualificacao_do_responsavel', 'situacao_especial', 'data_situacao_especial',
  'nome_cidade_no_exterior', 'pais', 'codigo_pais', 'ente_federativo_responsavel',
  'tipo_logradouro', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio',
  'codigo_municipio', 'codigo_municipio_ibge', 'uf', 'cep',
  'ddd_telefone_1', 'ddd_telefone_2', 'ddd_fax', 'email',
  'cnae_fiscal', 'cnae_fiscal_descricao', 'cnaes_secundarios',
  'opcao_pelo_simples', 'data_opcao_simples', 'data_exclusao_simples',
  'opcao_pelo_mei', 'data_opcao_mei', 'data_exclusao_mei',
  'regime_tributario_anos', 'regime_tributario', 'qsa', 'observacao', 'anexos_simples_manual',
];

function normalizeBodyField(key, val) {
  if (val === undefined) return undefined;
  if (key === 'status_cliente' && !['ativo', 'inativo', 'inadimplente'].includes(val)) {
    const err = new Error('Status do cliente inválido. Use ativo, inativo ou inadimplente.');
    err.status = 400;
    throw err;
  }
  if (key === 'cnaes_secundarios' || key === 'regime_tributario_anos' || key === 'qsa') {
    if (val == null) return null;
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if (key === 'anexos_simples_manual') {
    if (val == null || (Array.isArray(val) && val.length === 0)) return null;
    const parsed = parseAnexosManual(val);
    return parsed ? JSON.stringify(parsed) : null;
  }
  if (key === 'numero_empresa') {
    if (val == null || val === '') return null;
    const n = String(val).trim().slice(0, 20);
    return n || null;
  }
  if (key === 'uf' && val) return String(val).trim().slice(0, 2).toUpperCase();
  if (key === 'cep' && val) return String(val).replace(/\D/g, '').slice(0, 8);
  if (key === 'capital_social' && val != null && val !== '') return Number(val);
  if (key === 'cnae_fiscal' && val != null && val !== '') return Number(val);
  if (key === 'codigo_municipio_ibge' && val != null && val !== '') return Number(val);
  if (key === 'opcao_pelo_simples' || key === 'opcao_pelo_mei') {
    return val === true || val === 'true';
  }
  return val === '' ? null : val;
}

/**
 * Atualiza dados da empresa (somente se pertencer ao usuário).
 */
async function atualizar(id, userId, body, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  const empresaId = Number(id);
  if (!empresaId) return null;

  const existente = await buscarPorId(empresaId, userId, { dbPool: db });
  if (!existente) return null;

  const patch = {};
  for (const key of CAMPOS_ATUALIZAVEIS) {
    if (body[key] !== undefined) {
      patch[key] = normalizeBodyField(key, body[key]);
    }
  }

  const temParcelamentos = body.parcelamentos !== undefined;
  if (!Object.keys(patch).length && !temParcelamentos) {
    const err = new Error('Nenhum campo para atualizar.');
    err.status = 400;
    throw err;
  }

  if (Object.keys(patch).length) {
    if (patch.razao_social != null && !String(patch.razao_social).trim()) {
      const err = new Error('Razão social é obrigatória.');
      err.status = 400;
      throw err;
    }

    let qsaParaSocios = null;
    if (body.qsa !== undefined) {
      const rawQsa = typeof body.qsa === 'string'
        ? (() => { try { return JSON.parse(body.qsa); } catch (_) { return []; } })()
        : body.qsa;
      qsaParaSocios = Array.isArray(rawQsa) ? rawQsa : [];
      patch.qsa = normalizeBodyField('qsa', empresaSociosService.qsaSemEsocial(qsaParaSocios));
    }

    // CNAE mudou e o body NÃO mandou anexos → só acrescentar pela base atual (Econet).
    // Se mandou anexos_simples_manual (mesmo null), respeita o contador.
    const cnaeMudou = body.cnae_fiscal !== undefined || body.cnaes_secundarios !== undefined;
    if (cnaeMudou && body.anexos_simples_manual === undefined) {
      const cnaeFiscal = patch.cnae_fiscal !== undefined ? patch.cnae_fiscal : existente.cnae_fiscal;
      const secs = patch.cnaes_secundarios !== undefined
        ? patch.cnaes_secundarios
        : existente.cnaes_secundarios;
      const sugeridos = cnaeAnexoSimples.anexosParaCadastro(
        { cnae_fiscal: cnaeFiscal, cnaes_secundarios: secs },
        { anexosAtuais: existente.anexos_simples_manual || [] },
      );
      if (sugeridos?.length) {
        patch.anexos_simples_manual = JSON.stringify(sugeridos);
      }
    }

    const encrypted = encryptSensitiveFields('empresas', patch);
    const sets = [];
    const values = [];
    let idx = 1;
    for (const key of Object.keys(encrypted)) {
      sets.push(`${key} = $${idx++}`);
      values.push(encrypted[key]);
    }
    sets.push('updated_at = NOW()');
    values.push(empresaId);

    await db.query(
      `UPDATE empresas SET ${sets.join(', ')} WHERE id = $${idx}`,
      values
    );

    if (qsaParaSocios != null) {
      await empresaSociosService.sincronizarDeQsa(empresaId, qsaParaSocios);
    }
  }

  if (temParcelamentos) {
    const rawParc = typeof body.parcelamentos === 'string'
      ? (() => { try { return JSON.parse(body.parcelamentos); } catch (_) { return []; } })()
      : body.parcelamentos;
    await empresaParcelamentoService.sincronizarParcelamentos(
      empresaId,
      Array.isArray(rawParc) ? rawParc : []
    );
  }

  return buscarPorId(empresaId, userId, { dbPool: db });
}

/**
 * Define a alíquota de ISS municipal da empresa (decimal: 0.05 = 5%).
 * aliquota null/'' limpa o cadastro (volta ao padrão). Valida ownership.
 */
async function definirIssAliquota(id, _userId, aliquota, { dbPool } = {}) {
  const db = dbFrom({ dbPool });
  if (!(await carteiraEscritorio.empresaExiste(id, db))) return null;
  let aliq = null;
  if (aliquota !== null && aliquota !== undefined && aliquota !== '') {
    aliq = Number(aliquota);
    if (!Number.isFinite(aliq) || aliq < 0 || aliq > 1) {
      const err = new Error('Alíquota de ISS inválida (use decimal, ex.: 0.05 para 5%).');
      err.status = 400;
      throw err;
    }
  }
  await db.query('UPDATE empresas SET iss_aliquota = $2 WHERE id = $1', [id, aliq]);
  return buscarPorId(id, userId, { dbPool: db });
}

module.exports = {
  listar,
  listarFiscais,
  isClienteContador,
  buscarPorId,
  buscarIdentificacaoPorId,
  excluir,
  criar,
  atualizar,
  persistCpsSnapshot,
  definirIssAliquota,
  CAMPOS_ATUALIZAVEIS,
};
