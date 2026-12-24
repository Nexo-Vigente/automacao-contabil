/**
 * Escritório responsável — contratante Serpro por tenant (1 cert por escritório).
 *
 * @module modulos/cps/escritorio-responsavel
 */
const path = require('path');
const { pool, poolCentral } = require('../../config/database');
const { encrypt, decrypt } = require('../../utils/encryption');
const { decryptSensitiveFields, encryptSensitiveFields } = require('../../utils/encryptFields');
const { parsePfxBuffer, onlyDigits } = require('../../utils/pfxParse');
const { getConfigFromEnv, resolveAmbiente, GATEWAY_URLS } = require('../serpro/fiscal/serpro-config');
const serproAuth = require('../serpro/fiscal/serpro-auth.service');
const {
  tenantCacheKey,
  serproSomenteCache,
  buildConfigVazia,
  resolverSerproConfig,
  resolveAmbienteTenant,
} = require('../../nucleo/serpro/resolver-serpro-config');
const { limparCacheTenant } = require('../../nucleo/tenant/resolver-tenant');

const MAX_PFX_BYTES = 5 * 1024 * 1024;

// 🗄️ Cache in-memory (por processo) do row cru de escritorio_responsavel, por tenant/usuário.
// Motivo: serproContext.middleware roda em 100% das requests autenticadas → getRow (query) +
// buildSerproConfigFromRow (decrypt). O row é o único acesso ao banco nesse caminho quente.
// Guarda SÓ a row crua — com os campos ainda CIFRADOS (_enc / pfx_criptografado), exatamente
// como vêm do banco. Nenhum segredo em claro fica no cache; o decrypt continua fresco a cada
// request (barato, CPU-local). TTL curto + invalidação explícita em TODO write (limparCacheConfig).
const CONFIG_CACHE_TTL_MS = 60 * 1000;
const rowCache = new Map(); // key -> { row, expira }

function configCacheKey({ userId, tenant } = {}) {
  if (tenant?.id) return `escritorio_${tenant.id}`;
  if (userId) return `user_${userId}`;
  return null;
}

/**
 * Limpa o cache de config do tenant/usuário. DEVE ser chamado em todo write de
 * escritorio_responsavel / config Serpro (salvar, ambiente, teste, marca, remover).
 * @param {{ userId?: number, tenant?: object }|string|null} [ref] ctx, chave pronta, ou nada (limpa tudo).
 */
function limparCacheConfig(ref) {
  if (!ref) {
    rowCache.clear();
    return;
  }
  const key = typeof ref === 'string' ? ref : configCacheKey(ref);
  if (key) rowCache.delete(key);
  else rowCache.clear();
}

function encryptText(value) {
  return encrypt(String(value));
}

function decryptText(value) {
  if (!value) return '';
  const dec = decrypt(value);
  return dec !== value ? dec : value;
}

function encryptPfxBuffer(buffer) {
  return encrypt(buffer.toString('base64'));
}

/**
 * Descriptografa PFX do escritório.
 * Sem valor (marca provisionada sem Serpro) → null — não é erro.
 * Valor presente mas inválido / chave errada → Error.
 * @param {string|null|undefined} encrypted
 * @returns {Buffer|null}
 */
function decryptPfxToBuffer(encrypted) {
  if (!encrypted) return null;
  try {
    const b64 = decrypt(encrypted);
    if (!b64 || b64 === encrypted) {
      throw new Error('Falha ao descriptografar certificado do escritório.');
    }
    return Buffer.from(b64, 'base64');
  } catch (err) {
    if (err.message === 'Falha ao descriptografar certificado do escritório.') throw err;
    throw new Error('Falha ao descriptografar certificado do escritório.');
  }
}

function maskSecret(value, visible = 4) {
  const s = String(value || '');
  if (!s) return '';
  if ( s.length <= visible) return '••••';
  return `${'•'.repeat(Math.min(12, s.length - visible))}${s.slice(-visible)}`;
}

function montarEnderecoReceita(d) {
  if (!d) return '';
  const cep = String(d.cep || '').replace(/\D/g, '');
  const cepFmt = cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep;
  const parts = [
    [d.descricao_tipo_de_logradouro || d.tipo_logradouro, d.logradouro].filter(Boolean).join(' '),
    d.numero ? `n° ${d.numero}` : null,
    d.complemento || null,
    d.bairro || null,
    d.municipio && d.uf ? `${d.municipio}/${d.uf}` : d.municipio || d.uf,
    cepFmt ? `CEP ${cepFmt}` : null,
  ].filter(Boolean);
  return parts.join(', ');
}

function buildPrefillFromEnv() {
  const cfg = getConfigFromEnv();
  if (!cfg.ready && !cfg.consumerKey && !cfg.certExists) return null;

  const certPath = (process.env.SERPRO_CERT_PATH || '').trim();
  const certificadoNomeArquivo = certPath ? path.basename(certPath) : null;

  return {
    razaoSocial: cfg.razaoSocial || '',
    nomeFantasia: cfg.nomeFantasia || '',
    cnpj: cfg.cnpjContratante || '',
    endereco: cfg.endereco || '',
    consumerKey: cfg.consumerKey || '',
    consumerSecret: cfg.consumerSecret || '',
    senhaCertificado: cfg.certPassword || '',
    contadorNome: cfg.contadorNome || '',
    contadorCpf: cfg.contadorCpf || '',
    contadorCrc: cfg.contadorCrc || '',
    certificadoNomeArquivo,
  };
}

function resolverNomeExibir(row, _cfg) {
  // Só dados do banco do tenant — nunca .env / marca de outro escritório.
  if (row?.nome_fantasia) return row.nome_fantasia;
  if (row?.razao_social) return row.razao_social;
  return null;
}

function decryptEscritorioRow(row) {
  if (!row) return row;
  return decryptSensitiveFields('escritorio_responsavel', { ...row });
}

/**
 * Último teste gravado no escritório (central) + se vale para o ambiente atual.
 * @param {object|null} tenant
 * @param {string} ambienteAtual
 */
function montarUltimoTeste(tenant, ambienteAtual) {
  const ambiente = ambienteAtual || 'mock';
  const ultimoAmbiente = tenant?.serpro_ultimo_teste_ambiente || null;
  const ok = !!tenant?.serpro_ultimo_teste_ok;
  const ultimo = {
    ok,
    em: tenant?.serpro_ultimo_teste_em || null,
    ambiente: ultimoAmbiente,
    mensagem: tenant?.serpro_ultimo_teste_mensagem || null,
  };
  return {
    ultimoTeste: ultimo,
    /** Verde no header / “Conexão OK” só se o último OK foi neste ambiente. */
    conexaoValidada: ok && ultimoAmbiente === ambiente,
  };
}

/**
 * Persiste resultado do botão Testar no banco central (sobrevive ao F5).
 * @param {object} ctx
 * @param {{ ok: boolean, ambiente: string, mensagem?: string }} resultado
 */
async function gravarUltimoTeste(ctx, resultado) {
  const escritorioId = ctx.tenant?.id;
  if (!escritorioId) return;
  const ok = !!resultado?.ok;
  const ambiente = String(resultado?.ambiente || 'mock').toLowerCase();
  const mensagem = (resultado?.mensagem || '').slice(0, 500) || null;
  try {
    const r = await poolCentral.query(
      `UPDATE escritorios SET
         serpro_ultimo_teste_ok = $2,
         serpro_ultimo_teste_em = NOW(),
         serpro_ultimo_teste_ambiente = $3,
         serpro_ultimo_teste_mensagem = $4,
         updated_at = NOW()
       WHERE id = $1
       RETURNING serpro_ultimo_teste_em`,
      [escritorioId, ok, ambiente, mensagem]
    );
    limparCacheTenant();
    limparCacheConfig(ctx);
    if (ctx.tenant) {
      ctx.tenant.serpro_ultimo_teste_ok = ok;
      ctx.tenant.serpro_ultimo_teste_em = r.rows[0]?.serpro_ultimo_teste_em || new Date();
      ctx.tenant.serpro_ultimo_teste_ambiente = ambiente;
      ctx.tenant.serpro_ultimo_teste_mensagem = mensagem;
    }
  } catch (err) {
    // Coluna ainda não migrada — não quebra o teste
    if (!/serpro_ultimo_teste/i.test(String(err.message || ''))) throw err;
  }
}

function shapePublicStatus(row, serproCfg, teste = null, tenant = null) {
  const fromDb = !!row;
  const cfg = serproCfg || {};
  const decRow = decryptEscritorioRow(row);
  const nomeExibir = resolverNomeExibir(row, cfg);

  const certValidoAte = row?.cert_valido_ate || cfg.certValidoAte || null;
  const agora = new Date();
  const validoAteDate = certValidoAte ? new Date(certValidoAte) : null;
  const certExpirado = validoAteDate ? validoAteDate < agora : false;

  const ambiente = cfg.ambiente || resolveAmbienteTenant(tenant) || 'mock';
  const { ultimoTeste, conexaoValidada } = montarUltimoTeste(tenant, ambiente);

  return {
    // Identidade do escritório = linha no banco. Serpro ready ≠ escritório cadastrado.
    configurado: fromDb,
    nomeExibir: nomeExibir || null,
    razaoSocial: row?.razao_social || null,
    nomeFantasia: row?.nome_fantasia || null,
    cnpjContratante: row?.cnpj || null,
    certificado: {
      // Marca (CNPJ/razão) ≠ certificado Serpro — tenant-068
      configurado: !!cfg.certExists,
      titular: row?.cert_titular || cfg.certTitular || null,
      validoDe: row?.cert_valido_de || cfg.certValidoDe || null,
      validoAte: certValidoAte,
      expirado: certExpirado,
    },
    contador: {
      nome: decRow?.contador_nome || null,
      cpf: decRow?.contador_cpf || null,
      crc: decRow?.contador_crc || null,
    },
    endereco: row?.endereco || null,
    procuracaoLembrete: row?.procuracao_lembrete || null,
    serpro: {
      mock: !!cfg.mock,
      ready: !!cfg.ready,
      demonstracao: !!cfg.demonstracao,
      ambiente,
      consumerKeyConfigured: !!cfg.consumerKey,
      certConfigured: !!cfg.certExists,
      ultimoTeste,
      conexaoValidada,
    },
    teste,
  };
}

function buildSerproConfigFromRow(row) {
  const dec = decryptEscritorioRow(row);
  const consumerKey = decryptText(row.serpro_consumer_key_enc);
  const consumerSecret = decryptText(row.serpro_consumer_secret_enc);
  const certPassword = row.senha_criptografada
    ? decryptSensitiveFields('escritorio_responsavel', {
        senha_criptografada: row.senha_criptografada,
      }).senha_criptografada
    : '';
  // Sem PFX = identidade só (tenant-068) — não explode middleware
  const certPfxBuffer = decryptPfxToBuffer(row.pfx_criptografado);
  const certExists = !!certPfxBuffer;

  const authUrl =
    (process.env.SERPRO_AUTH_URL || '').trim() ||
    'https://autenticacao.sapi.serpro.gov.br/authenticate';
  // Ambiente final vem do tenant em resolveFromRow — aqui só monta base
  const ambiente = resolveAmbiente();
  const gatewayUrl = (
    ambiente === 'trial' || ambiente === 'mock'
      ? GATEWAY_URLS.trial
      : (process.env.SERPRO_GATEWAY_URL || '').trim() || GATEWAY_URLS.producao
  ).replace(/\/$/, '');

  const cnpjContratante = onlyDigits(row.cnpj).slice(0, 14);
  const mock = ambiente === 'mock';

  const tenantKey = row.escritorio_central_id
    ? `escritorio_${row.escritorio_central_id}`
    : `user_${row.user_id || 'legacy'}`;

  const credenciaisCompletas = !!(
    consumerKey &&
    consumerSecret &&
    certPfxBuffer &&
    certPassword &&
    cnpjContratante.length === 14
  );

  return {
    source: 'database',
    ambiente,
    tenantKey,
    escritorioCentralId: row.escritorio_central_id || null,
    consumerKey,
    consumerSecret,
    certPath: null,
    certPfxBuffer,
    certPassword,
    cnpjContratante,
    authUrl,
    gatewayUrl,
    mock,
    certExists,
    razaoSocial: row.razao_social || null,
    nomeFantasia: row.nome_fantasia || null,
    certTitular: row.cert_titular || null,
    certValidoDe: row.cert_valido_de || null,
    certValidoAte: row.cert_valido_ate || null,
    contadorNome: dec.contador_nome || null,
    contadorCpf: dec.contador_cpf || null,
    contadorCrc: dec.contador_crc || null,
    endereco: row.endereco || null,
    ready: credenciaisCompletas,
  };
}

async function getRowByUserId(userId) {
  const r = await pool.query(
    `SELECT * FROM escritorio_responsavel WHERE user_id = $1 LIMIT 1`,
    [userId]
  );
  return r.rows[0] || null;
}

async function getRowByEscritorioCentral(escritorioCentralId) {
  if (!escritorioCentralId) return null;
  const r = await pool.query(
    `SELECT * FROM escritorio_responsavel WHERE escritorio_central_id = $1 LIMIT 1`,
    [escritorioCentralId]
  );
  return r.rows[0] || null;
}

async function getRowFromDb({ userId, tenant }) {
  if (tenant?.id) {
    const byCentral = await getRowByEscritorioCentral(tenant.id);
    if (byCentral) return byCentral;
    const r = await pool.query(
      `SELECT * FROM escritorio_responsavel ORDER BY id LIMIT 1`
    );
    return r.rows[0] || null;
  }
  if (userId) return getRowByUserId(userId);
  return null;
}

async function getRow({ userId, tenant }) {
  const key = configCacheKey({ userId, tenant });
  if (key) {
    const hit = rowCache.get(key);
    if (hit && hit.expira > Date.now()) return hit.row;
  }
  const row = await getRowFromDb({ userId, tenant });
  if (key) rowCache.set(key, { row, expira: Date.now() + CONFIG_CACHE_TTL_MS });
  return row;
}

function ctxFromTenant(tenant) {
  return { tenant: tenant || null };
}

/**
 * Prioridade: cadastro tenant > .env (só dev sem tenant resolvido).
 * @param {number} userId
 * @param {{ tenant?: object|null }} [ctx]
 */
async function resolveSerproConfig(userId, ctx = {}) {
  return resolverSerproConfig({
    userId,
    tenant: ctx.tenant || null,
    getRow,
    buildFromRow: buildSerproConfigFromRow,
  });
}

async function getStatus(userId, ctx = {}) {
  const row = await getRow({ userId, tenant: ctx.tenant });
  const cfg = await resolveSerproConfig(userId, ctx);
  return shapePublicStatus(row, cfg, null, ctx.tenant);
}

async function getFormulario(userId, ctx = {}) {
  const row = await getRow({ userId, tenant: ctx.tenant });
  const ambiente = resolveAmbienteTenant(ctx.tenant);
  const { ultimoTeste, conexaoValidada } = montarUltimoTeste(ctx.tenant, ambiente);
  if (!row) {
    if (ctx.tenant?.id) {
      return { configurado: false, ambiente, ultimoTeste, conexaoValidada };
    }
    const prefill = buildPrefillFromEnv();
    return {
      configurado: false,
      ambiente,
      ultimoTeste,
      conexaoValidada,
      prefill: prefill || undefined,
    };
  }

  const dec = decryptSensitiveFields('escritorio_responsavel', row);
  const consumerKey = decryptText(row.serpro_consumer_key_enc);
  const consumerSecret = decryptText(row.serpro_consumer_secret_enc);
  const senhaCertificado = row.senha_criptografada
    ? decryptSensitiveFields('escritorio_responsavel', {
        senha_criptografada: row.senha_criptografada,
      }).senha_criptografada
    : '';
  const temPfx = !!(row.pfx_criptografado && String(row.pfx_criptografado).length > 0);

  return {
    configurado: true,
    ambiente,
    ultimoTeste,
    conexaoValidada,
    razaoSocial: row.razao_social || '',
    nomeFantasia: row.nome_fantasia || '',
    cnpj: row.cnpj || '',
    consumerKey,
    consumerSecret,
    senhaCertificado: senhaCertificado || '',
    temCertificado: temPfx,
    certTitular: row.cert_titular || null,
    certValidoDe: row.cert_valido_de || null,
    certValidoAte: row.cert_valido_ate || null,
    contadorNome: dec.contador_nome || '',
    contadorCpf: dec.contador_cpf || '',
    contadorCrc: dec.contador_crc || '',
    endereco: row.endereco || '',
    atualizadoEm: row.atualizado_em,
  };
}

async function salvar(userId, payload, ctx = {}) {
  // Compat: POST antigo misturava tudo. Agora só Serpro — CNPJ vem dos Dados do escritório.
  return salvarSerpro(userId, payload, ctx);
}

/**
 * Só credenciais Serpro / certificado.
 * CNPJ e razão vêm do card Dados do escritório (já gravados).
 */
async function salvarSerpro(userId, payload, ctx = {}) {
  const escritorioCentralId = ctx.tenant?.id || null;
  const {
    consumerKey,
    consumerSecret,
    pfxBase64,
    senhaCertificado,
    ambiente,
  } = payload;

  const existente = await getRow({ userId, tenant: ctx.tenant });
  if (!existente || onlyDigits(existente.cnpj).length !== 14) {
    const err = new Error(
      'Salve primeiro os Dados do escritório (CNPJ). A conexão Receita usa esse CNPJ.',
    );
    err.status = 400;
    throw err;
  }
  const cnpjLimpo = onlyDigits(existente.cnpj).slice(0, 14);

  if (!consumerKey?.trim()) {
    const err = new Error('Informe a chave de acesso.');
    err.status = 400;
    throw err;
  }

  const secretFinal =
    consumerSecret?.trim() ||
    (existente ? decryptText(existente.serpro_consumer_secret_enc) : '');
  if (!secretFinal) {
    const err = new Error('Informe a senha de acesso.');
    err.status = 400;
    throw err;
  }

  let pfxBuffer;
  let senhaFinal =
    senhaCertificado?.trim() ||
    (existente
      ? decryptSensitiveFields('escritorio_responsavel', existente).senha_criptografada
      : '');

  if (pfxBase64) {
    try {
      pfxBuffer = Buffer.from(String(pfxBase64), 'base64');
    } catch {
      const err = new Error('Arquivo do certificado inválido.');
      err.status = 400;
      throw err;
    }
    if (pfxBuffer.length > MAX_PFX_BYTES) {
      const err = new Error('Certificado muito grande (máx. 5 MB).');
      err.status = 400;
      throw err;
    }
    if (!senhaFinal) {
      const err = new Error('Informe a senha do certificado .pfx.');
      err.status = 400;
      throw err;
    }
  } else if (existente) {
    pfxBuffer = decryptPfxToBuffer(existente.pfx_criptografado);
    if (!pfxBuffer) {
      const err = new Error('Envie o certificado digital .pfx do escritório.');
      err.status = 400;
      throw err;
    }
  } else {
    const err = new Error('Envie o certificado digital .pfx do escritório.');
    err.status = 400;
    throw err;
  }

  let meta;
  try {
    meta = parsePfxBuffer(pfxBuffer, senhaFinal);
  } catch (parseErr) {
    const err = new Error(parseErr.message || 'Senha ou certificado inválido.');
    err.status = 400;
    throw err;
  }

  const cnpjCert = onlyDigits(meta.cnpj).slice(0, 14);
  if (cnpjCert && cnpjCert !== cnpjLimpo) {
    const err = new Error(
      `CNPJ do certificado (${cnpjCert}) difere do CNPJ dos Dados do escritório (${cnpjLimpo}).`,
    );
    err.status = 400;
    throw err;
  }

  const pfxEnc = encryptPfxBuffer(pfxBuffer);
  const senhaEnc = encrypt(senhaFinal);
  const keyEnc = encryptText(consumerKey.trim());
  const secretEnc = encryptText(secretFinal);

  await pool.query(
    `UPDATE escritorio_responsavel SET
      user_id = COALESCE($1, user_id),
      escritorio_central_id = COALESCE($2, escritorio_central_id),
      serpro_consumer_key_enc = $3,
      serpro_consumer_secret_enc = $4,
      pfx_criptografado = $5,
      senha_criptografada = $6,
      cert_titular = $7,
      cert_valido_de = $8,
      cert_valido_ate = $9,
      atualizado_em = NOW()
    WHERE id = $10`,
    [
      userId,
      escritorioCentralId,
      keyEnc,
      secretEnc,
      pfxEnc,
      senhaEnc,
      meta.titular || null,
      meta.validoDe || null,
      meta.validoAte || null,
      existente.id,
    ],
  );

  // Invalida ANTES de reler config/row abaixo → a resposta já reflete o que acabou de salvar.
  limparCacheConfig({ userId, tenant: ctx.tenant });
  const cacheKey = tenantCacheKey(ctx.tenant);
  serproAuth.clearTokenCache(cacheKey);
  if (ambiente) {
    await salvarAmbiente(ctx, ambiente);
  }
  const cfg = await resolveSerproConfig(userId, ctx);
  const row = await getRow({ userId, tenant: ctx.tenant });
  return shapePublicStatus(row, cfg, null, ctx.tenant);
}

async function salvarAmbiente(ctx = {}, ambienteRaw) {
  const ambiente = String(ambienteRaw || '').trim().toLowerCase();
  if (!['mock', 'trial', 'producao'].includes(ambiente)) {
    const err = new Error('Ambiente inválido. Use: simulado, testes ou produção.');
    err.status = 400;
    throw err;
  }
  const escritorioId = ctx.tenant?.id;
  if (!escritorioId) {
    const err = new Error('Escritório não identificado.');
    err.status = 400;
    throw err;
  }

  if (ctx.tenant.ambiente_tipo === 'demo') {
    throw Object.assign(new Error('O modo de apresentação é sempre simulado.'), { status: 403 });
  }
  if (ambiente !== 'mock') {
    const row = await getRowByEscritorioCentral(escritorioId);
    const cfg = row && buildSerproConfigFromRow(row);
    if (!cfg?.ready || !cfg.certPfxBuffer || !cfg.certPassword || !cfg.consumerKey || !cfg.consumerSecret) {
      throw Object.assign(new Error('Complete e salve a conexão com a Receita antes da troca.'), { status: 400 });
    }
  } else if (ctx.tenant.serpro_ambiente !== 'mock') {
    const { getTenantPool } = require('../../config/conexao');
    const { poolDoEscritorio } = require('../../nucleo/ambiente/compartimento-simulado');
    await poolDoEscritorio({ ...ctx.tenant, serpro_ambiente: 'mock' }, getTenantPool(ctx.tenant.database_name));
  }

  // Compat com flags antigas + coluna nova
  const serproTrial = ambiente === 'mock';
  const serproAtivo = ambiente !== 'mock';

  await poolCentral.query(
    `UPDATE escritorios SET
       serpro_ambiente = $2,
       serpro_trial = $3,
       serpro_ativo = $4,
       updated_at = NOW()
     WHERE id = $1`,
    [escritorioId, ambiente, serproTrial, serproAtivo]
  );
  limparCacheTenant();
  limparCacheConfig(ctx);
  // Atualiza o objeto tenant da request (mesmo processo)
  if (ctx.tenant) {
    ctx.tenant.serpro_ambiente = ambiente;
    ctx.tenant.serpro_trial = serproTrial;
    ctx.tenant.serpro_ativo = serproAtivo;
  }
  return { ambiente };
}

async function testarConexao(userId, ctx = {}) {
  const cfg = await resolveSerproConfig(userId, ctx);
  const ambiente = cfg.ambiente || 'mock';
  const completo = !!(
    cfg.consumerKey &&
    cfg.consumerSecret &&
    cfg.certPfxBuffer &&
    !cfg.certSimulado && // certificado de teste do simulado não conta como cadastro
    cfg.certPassword &&
    String(cfg.cnpjContratante || '').length === 14
  );

  console.log('\n========== TESTE CONEXÃO RECEITA ==========');
  console.log('Origem: botão Testar conexão (não é o Salvar)');
  console.log('Ambiente:', ambiente);
  console.log('CNPJ escritório:', cfg.cnpjContratante || '(vazio)');
  console.log('Cadastro completo:', completo ? 'sim' : 'não');
  console.log('Tem chave:', !!cfg.consumerKey);
  console.log('Tem senha acesso:', !!cfg.consumerSecret);
  console.log('Tem certificado:', !!cfg.certPfxBuffer);
  console.log('Tem senha cert:', !!cfg.certPassword);
  console.log('URL autenticação:', cfg.authUrl || '(n/a)');
  console.log('Gateway fiscal:', cfg.gatewayUrl || '(n/a)');
  console.log('cacheOnly (bloqueia fiscal pago):', !!cfg.cacheOnly);

  let resultado;

  if (!completo) {
    console.log('Resultado: FALHA — cadastro incompleto (sem chamada externa)');
    console.log('===========================================\n');
    resultado = {
      ok: false,
      etapa: 'config',
      ambiente,
      mensagem:
        'Cadastro incompleto — preencha identificação, chaves de acesso e certificado digital.',
    };
  } else if (ambiente === 'mock' || cfg.mock) {
    // Mock: valida de verdade o .pfx + senha (sem chamar a Receita)
    console.log('Ação: validar certificado localmente (NÃO chama a Receita)');
    try {
      parsePfxBuffer(cfg.certPfxBuffer, cfg.certPassword);
      console.log('Resultado: OK — PFX + senha conferidos');
      console.log('===========================================\n');
      resultado = {
        ok: true,
        etapa: 'mock',
        ambiente: 'mock',
        mensagem:
          'Cadastro e certificado conferidos (modo simulado). Para autenticar na Receita, escolha Testes ou Produção e teste de novo.',
        expiresIn: 3600,
      };
    } catch (parseErr) {
      console.log('Resultado: FALHA —', parseErr.message);
      console.log('===========================================\n');
      resultado = {
        ok: false,
        etapa: 'certificado',
        ambiente: 'mock',
        mensagem: parseErr.message || 'Senha ou certificado inválido.',
      };
    }
  } else {
    // Trial / produção: autenticação real (OAuth + mTLS com o .pfx)
    console.log(
      ambiente === 'trial'
        ? 'Ação: autenticar de verdade no ambiente de TESTES (gateway trial)'
        : 'Ação: autenticar de verdade em PRODUÇÃO (gateway produção)'
    );
    console.log('Chamada HTTP: POST', cfg.authUrl);
    console.log('mTLS: certificado do escritório (PFX)');

    try {
      const cacheKey = tenantCacheKey(ctx.tenant);
      serproAuth.clearTokenCache(cacheKey);
      const tokens = await serproAuth.getTokens(true, cfg);
      const rotulo = ambiente === 'trial' ? 'ambiente de testes' : 'produção';
      console.log('Resultado: OK — token obtido, expiresIn=', tokens.expiresIn);
      console.log('===========================================\n');
      resultado = {
        ok: true,
        etapa: 'autenticacao',
        ambiente,
        mensagem: `Conexão OK (${rotulo}) — autenticação realizada com sucesso.`,
        expiresIn: tokens.expiresIn,
      };
    } catch (err) {
      console.log('Resultado: FALHA —', err.message);
      console.log('===========================================\n');
      resultado = {
        ok: false,
        etapa: 'autenticacao',
        ambiente,
        mensagem: err.message || 'Falha na autenticação. Confira chaves, certificado e ambiente.',
      };
    }
  }

  await gravarUltimoTeste(ctx, resultado);
  return resultado;
}

async function remover(userId, ctx = {}) {
  const row = await getRow({ userId, tenant: ctx.tenant });
  if (row) {
    await pool.query('DELETE FROM escritorio_responsavel WHERE id = $1', [row.id]);
  } else if (ctx.tenant?.id) {
    await pool.query('DELETE FROM escritorio_responsavel WHERE escritorio_central_id = $1', [
      ctx.tenant.id,
    ]);
  } else {
    await pool.query('DELETE FROM escritorio_responsavel WHERE user_id = $1', [userId]);
  }
  limparCacheConfig({ userId, tenant: ctx.tenant });
  serproAuth.clearTokenCache(tenantCacheKey(ctx.tenant));
  if (ctx.tenant?.id) {
    return shapePublicStatus(null, buildConfigVazia(ctx.tenant), null, ctx.tenant);
  }
  const cfg = getConfigFromEnv();
  return shapePublicStatus(null, cfg, null, ctx.tenant);
}

module.exports = {
  getStatus,
  getFormulario,
  salvar,
  salvarSerpro,
  salvarAmbiente,
  testarConexao,
  remover,
  resolveSerproConfig,
  getRowByUserId,
  getRow,
  ctxFromTenant,
  limparCacheConfig,
};
