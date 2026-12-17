/**
 * Campos sensíveis por tabela: criptografar ao salvar e descriptografar ao ler.
 * Em caso de acesso indevido ao banco, os dados saem criptografados.
 * Quando a plataforma solicita (ex.: CNPJs cadastrados), listar/buscarPorId já descriptografam antes de responder.
 */
const { encrypt, decrypt } = require('./encryption');
const logger = require('./logger');

const SENSITIVE_FIELDS = {
  users: ['name', 'picture', 'telegram_chat_id'],
  escritorios: ['telegram_bot_token', 'anthropic_api_key', 'openai_api_key'],
  empresas: [
    'cpf', 'cei_caepf',
    'razao_social', 'nome_fantasia', 'porte', 'natureza_juridica',
    'descricao_identificador_matriz_filial', 'descricao_situacao_cadastral', 'descricao_motivo_situacao_cadastral',
    'qualificacao_do_responsavel', 'situacao_especial', 'nome_cidade_no_exterior', 'pais', 'codigo_pais', 'ente_federativo_responsavel',
    'tipo_logradouro', 'logradouro', 'numero', 'complemento', 'bairro', 'municipio', 'codigo_municipio', 'uf', 'cep',
    'ddd_telefone_1', 'ddd_telefone_2', 'ddd_fax', 'email',
    'cnae_fiscal_descricao',
    'regime_tributario',
    'cps_snapshot',
    'qsa', // quadro de sócios: traz CPF completo dos sócios
  ],
  empresa_comentarios: ['conteudo'],
  empresa_reforma_cnpj_tech_config: ['dados_json'],
  cartoes: ['titulo', 'nota'],
  cartao_comentarios: ['conteudo'],
  quadros: ['nome'],
  etiquetas: ['nome', 'cor'],
  empresa_certificados: ['senha_criptografada', 'titular'],
  escritorio_responsavel: ['senha_criptografada', 'cert_titular', 'contador_nome', 'contador_cpf', 'contador_crc'],
  consultor_mensagens: ['conteudo', 'passos'],
  consultor_conversas: ['resumo_contexto'],
  empresa_faturamento_notas: [
    'tomador_nome',
    'descricao_servico',
    'xml_conteudo',
    'dados_parseados',
  ],
  empresa_socios: ['nome', 'cpf', 'nis'],
  esocial_eventos: ['xml', 'xml_assinado'],
  esocial_consulta_nacional: ['resultado', 'eventos_encontrados'],
  esocial_historico_folha: ['xml'],
  serpro_cache: ['payload'],
  serpro_consumo_events: ['request_pedido', 'resposta', 'erro'],
  consultor_web_cache: ['resultado'],
  sieg_config: ['api_key'],
  notificacao_envios: ['detalhe'],
};

/** Colunas JSONB no PostgreSQL — após cifra, envolver como string JSON primitive. */
const JSONB_DB_FIELDS = {
  empresas: ['qsa'],
  empresa_faturamento_notas: ['dados_parseados'],
  esocial_consulta_nacional: ['resultado', 'eventos_encontrados'],
  serpro_cache: ['payload'],
  serpro_consumo_events: ['request_pedido', 'resposta'],
};

const EMPRESA_JSON_PARSE_FIELDS = ['cnaes_secundarios', 'qsa', 'regime_tributario_anos', 'cps_snapshot'];

/**
 * Reconhece um blob cifrado do AES-256-GCM, nos DOIS formatos:
 *  - novo (HKDF):   v2:iv:salt:tag:hex   (5 campos, prefixo "v2")
 *  - legado (PBKDF2): iv:salt:tag:hex    (4 campos hex)
 */
function pareceCifrado(val) {
  if (val == null || val === '') return false;
  const parts = String(val).split(':');
  if (parts.length === 5 && parts[0] === 'v2') {
    return parts.slice(1).every((p) => /^[0-9a-f]+$/i.test(p));
  }
  return parts.length === 4 && parts.every((p) => /^[0-9a-f]+$/i.test(p));
}

/** Alias de compatibilidade para chamadas existentes. */
const isEncryptedBlob = pareceCifrado;

/**
 * Cifra array/objeto de passos do Consultor → string AES (grava em TEXT).
 * @param {Array|object|string|null} passos
 * @returns {string|null}
 */
function encryptConsultorPassos(passos) {
  if (passos == null) return null;
  if (typeof passos === 'string' && pareceCifrado(passos)) return passos;
  const str = typeof passos === 'string' ? passos : JSON.stringify(passos);
  if (!str || str === '[]') return encrypt('[]');
  return encrypt(str);
}

/**
 * Decifra passos do Consultor — retrocompat com JSONB legado e JSON plano.
 * @param {string|Array|object|null} val
 * @returns {Array}
 */
function decryptConsultorPassos(val) {
  if (val == null || val === '') return [];
  if (Array.isArray(val)) return val;
  if (typeof val === 'object') return val;
  const str = String(val).trim();
  if (!str) return [];
  if (pareceCifrado(str)) {
    const dec = decrypt(str);
    if (dec && dec !== str) {
      try { return JSON.parse(dec); } catch { return []; }
    }
  }
  if (str.startsWith('[') || str.startsWith('{')) {
    try { return JSON.parse(str); } catch { return []; }
  }
  return [];
}

/** Valor cifrado pronto para coluna JSONB (string JSON primitive). */
function wrapJsonbCipher(ciphertext) {
  if (ciphertext == null) return null;
  return JSON.stringify(String(ciphertext));
}

function valorParaCifra(field, val) {
  if (val == null || val === '') return null;
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function aplicarWrapJsonb(tableName, out) {
  const jsonbFields = JSONB_DB_FIELDS[tableName] || [];
  for (const field of jsonbFields) {
    if (out[field] != null && typeof out[field] === 'string' && pareceCifrado(out[field])) {
      out[field] = wrapJsonbCipher(out[field]);
    }
  }
  return out;
}

/**
 * Decifra valor de coluna JSONB sensível — retrocompat legado (objeto plano) e cifrado.
 * @param {*} val
 * @returns {*}
 */
function decryptJsonbSensitiveValue(val) {
  if (val == null) return val;
  if (typeof val === 'object') return val;
  if (typeof val !== 'string') return val;
  let trimmed = val.trim();
  if (!trimmed) return null;
  // JSONB primitive: pg ou wrapJsonbCipher pode vir como "\"iv:...\""
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const inner = JSON.parse(trimmed);
      if (typeof inner === 'string') trimmed = inner;
    } catch (_) {}
  }
  if (pareceCifrado(trimmed)) {
    const dec = decrypt(trimmed);
    if (dec && dec !== trimmed) return parseJsonFieldValue(dec);
    return val;
  }
  return parseJsonFieldValue(trimmed);
}

function encryptSensitiveFields(tableName, data) {
  if (!data || typeof data !== 'object') return data;
  const fields = SENSITIVE_FIELDS[tableName];
  if (!fields || fields.length === 0) return data;
  const out = { ...data };
  fields.forEach((field) => {
    if (out[field] === undefined || out[field] === null || out[field] === '') return;
    if (field === 'passos' && tableName === 'consultor_mensagens') {
      try {
        out[field] = encryptConsultorPassos(out[field]);
      } catch (e) {
        logger.error('ENCRYPT_FIELD', e.message, null);
        out[field] = encryptConsultorPassos([]);
      }
      return;
    }
    try {
      const raw = valorParaCifra(field, out[field]);
      if (raw != null) out[field] = encrypt(raw);
    } catch (e) {
      logger.error('ENCRYPT_FIELD', e.message, null);
    }
  });
  return aplicarWrapJsonb(tableName, out);
}

function decryptSensitiveFields(tableName, data) {
  if (!data || typeof data !== 'object') return data;
  const fields = SENSITIVE_FIELDS[tableName];
  if (!fields || fields.length === 0) return data;
  const jsonbFields = new Set(JSONB_DB_FIELDS[tableName] || []);
  const out = { ...data };
  fields.forEach((field) => {
    if (out[field] === undefined || out[field] === null || out[field] === '') return;
    if (field === 'passos' && tableName === 'consultor_mensagens') {
      out[field] = decryptConsultorPassos(out[field]);
      return;
    }
    if (jsonbFields.has(field)) {
      out[field] = decryptJsonbSensitiveValue(out[field]);
      return;
    }
    if (typeof out[field] !== 'string') return;
    try {
      const dec = decrypt(out[field]);
      if (dec !== out[field]) out[field] = dec;
    } catch (_) {}
  });
  return out;
}

function decryptSensitiveFieldsArray(tableName, arr) {
  if (!Array.isArray(arr)) return arr;
  return arr.map((item) => decryptSensitiveFields(tableName, item));
}

function parseJsonFieldValue(val) {
  if (val == null) return val;
  if (typeof val === 'object') return val;
  if (typeof val !== 'string') return val;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try { return JSON.parse(trimmed); } catch (_) { return val; }
  }
  return val;
}

/** Descriptografa empresa + parse JSON (cnaes, qsa, regime_anos, cps). */
function decryptEmpresaRow(row) {
  if (!row) return row;
  const out = decryptSensitiveFields('empresas', { ...row });
  for (const field of EMPRESA_JSON_PARSE_FIELDS) {
    if (out[field] != null) out[field] = parseJsonFieldValue(out[field]);
  }
  return out;
}

function decryptEmpresaRows(rows) {
  return Array.isArray(rows) ? rows.map(decryptEmpresaRow) : [];
}

/** Descriptografa nota de faturamento + parse dados_parseados. */
function decryptFaturamentoRow(row) {
  if (!row) return row;
  const out = decryptSensitiveFields('empresa_faturamento_notas', { ...row });
  if (out.dados_parseados != null) {
    out.dados_parseados = parseJsonFieldValue(out.dados_parseados);
  }
  return out;
}

function decryptFaturamentoRows(rows) {
  return Array.isArray(rows) ? rows.map(decryptFaturamentoRow) : [];
}

/** Prepara dados_parseados cifrado para coluna JSONB. */
function prepareFaturamentoJsonbForDb(ciphertext) {
  if (ciphertext == null) return null;
  if (typeof ciphertext === 'object') return ciphertext;
  if (pareceCifrado(ciphertext)) return wrapJsonbCipher(ciphertext);
  return ciphertext;
}

/** Prepara campos JSONB cifrados genéricos para INSERT/UPDATE. */
function prepareJsonbCipherForDb(tableName, field, ciphertext) {
  if (ciphertext == null) return null;
  if (typeof ciphertext === 'object') return ciphertext;
  const jsonbFields = JSONB_DB_FIELDS[tableName] || [];
  if (jsonbFields.includes(field) && pareceCifrado(ciphertext)) {
    return wrapJsonbCipher(ciphertext);
  }
  return ciphertext;
}

function decryptSocioRow(row) {
  return row ? decryptSensitiveFields('empresa_socios', { ...row }) : row;
}

function decryptSocioRows(rows) {
  return Array.isArray(rows) ? rows.map(decryptSocioRow) : [];
}

function decryptEsocialEventoRow(row) {
  return row ? decryptSensitiveFields('esocial_eventos', { ...row }) : row;
}

function decryptEsocialEventoRows(rows) {
  return Array.isArray(rows) ? rows.map(decryptEsocialEventoRow) : [];
}

function decryptEsocialConsultaRow(row) {
  if (!row) return row;
  const out = decryptSensitiveFields('esocial_consulta_nacional', { ...row });
  if (out.resultado != null) out.resultado = parseJsonFieldValue(out.resultado);
  if (out.eventos_encontrados != null) {
    out.eventos_encontrados = parseJsonFieldValue(out.eventos_encontrados);
  }
  return out;
}

function decryptSerproCachePayload(payload) {
  return decryptJsonbSensitiveValue(payload);
}

module.exports = {
  SENSITIVE_FIELDS,
  JSONB_DB_FIELDS,
  encryptSensitiveFields,
  decryptSensitiveFields,
  decryptSensitiveFieldsArray,
  decryptEmpresaRow,
  decryptEmpresaRows,
  decryptFaturamentoRow,
  decryptFaturamentoRows,
  decryptSocioRow,
  decryptSocioRows,
  decryptEsocialEventoRow,
  decryptEsocialEventoRows,
  decryptEsocialConsultaRow,
  decryptSerproCachePayload,
  encryptConsultorPassos,
  decryptConsultorPassos,
  pareceCifrado,
  isEncryptedBlob,
  parseJsonFieldValue,
  wrapJsonbCipher,
  prepareFaturamentoJsonbForDb,
  prepareJsonbCipherForDb,
  decryptJsonbSensitiveValue,
};
