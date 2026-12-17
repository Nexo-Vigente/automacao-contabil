/**
 * Certificado digital A1 por empresa (armazenamento criptografado).
 */
const { pool } = require('../../config/database');
const { encrypt } = require('../../utils/encryption');
const { decryptSensitiveFields } = require('../../utils/encryptFields');
const { assertEmpresaExiste } = require('../../utils/carteiraEscritorio');
const { parsePfxBuffer, onlyDigits } = require('../../utils/pfxParse');
const { extractSigningMaterial } = require('../../utils/dctfXmlSign');
const { createMtlsAgentFromPfx, testMtlsHandshake } = require('../../utils/mtlsAgentFromPfx');
const { testarConexaoSoap } = require('../esocial/esocial-transmissao.service');
const { emSimulacao } = require('../../nucleo/ambiente/simulacao');

const MAX_PFX_BYTES = 5 * 1024 * 1024;

async function assertEmpresaDaCarteira(empresaId) {
  await assertEmpresaExiste(empresaId);
  const r = await pool.query('SELECT cnpj FROM empresas WHERE id = $1', [empresaId]);
  return r.rows[0] || null;
}

function encryptPfxBuffer(buffer) {
  const b64 = buffer.toString('base64');
  return encrypt(b64);
}

function decryptPfxToBuffer(encrypted) {
  const { decrypt } = require('../../utils/encryption');
  const b64 = decrypt(encrypted);
  if (!b64 || b64 === encrypted) {
    throw new Error('Falha ao descriptografar certificado.');
  }
  return Buffer.from(b64, 'base64');
}

function shapeStatus(row, cnpjEmpresa) {
  if (!row) {
    return { configurado: false };
  }
  const cnpjCert = onlyDigits(row.cnpj_certificado);
  const cnpjEmp = onlyDigits(cnpjEmpresa);
  const agora = new Date();
  const validoAte = row.valido_ate ? new Date(row.valido_ate) : null;
  const expirado = validoAte ? validoAte < agora : false;
  const dias =
    validoAte && !expirado
      ? Math.ceil((validoAte - agora) / (1000 * 60 * 60 * 24))
      : null;

  return {
    configurado: true,
    id: row.id,
    tipo: row.tipo,
    cnpjCertificado: cnpjCert || null,
    cnpjEmpresa: cnpjEmp || null,
    cnpjOk: !!(cnpjCert && cnpjEmp && cnpjCert === cnpjEmp),
    titular: row.titular || null,
    validoDe: row.valido_de || null,
    validoAte: row.valido_ate || null,
    expirado,
    venceEmBreve: dias != null && dias <= 30,
    diasParaVencer: dias,
    criadoEm: row.criado_em,
    atualizadoEm: row.atualizado_em,
  };
}

async function getStatus(empresaId, userId) {
  const emp = await assertEmpresaDaCarteira(empresaId);
  if (!emp) return null;

  const r = await pool.query(
    `SELECT id, tipo, cnpj_certificado, titular, valido_de, valido_ate, criado_em, atualizado_em
     FROM empresa_certificados
     WHERE empresa_id = $1 AND ativo = TRUE
     ORDER BY atualizado_em DESC
     LIMIT 1`,
    [empresaId]
  );

  return shapeStatus(r.rows[0] || null, emp.cnpj);
}

async function salvar(empresaId, userId, { pfxBase64, senha }) {
  const emp = await assertEmpresaDaCarteira(empresaId);
  if (!emp) {
    const err = new Error('Empresa não encontrada.');
    err.status = 404;
    throw err;
  }

  if (!pfxBase64 || !senha) {
    const err = new Error('Envie o arquivo .pfx (base64) e a senha.');
    err.status = 400;
    throw err;
  }

  let pfxBuffer;
  try {
    pfxBuffer = Buffer.from(String(pfxBase64), 'base64');
  } catch {
    const err = new Error('Arquivo do certificado inválido.');
    err.status = 400;
    throw err;
  }

  if (!pfxBuffer.length) {
    const err = new Error('Arquivo do certificado vazio.');
    err.status = 400;
    throw err;
  }
  if (pfxBuffer.length > MAX_PFX_BYTES) {
    const err = new Error('Certificado muito grande (máx. 5 MB).');
    err.status = 400;
    throw err;
  }

  let meta;
  try {
    meta = parsePfxBuffer(pfxBuffer, senha);
  } catch (err) {
    const e = new Error(err.message || 'Falha ao validar certificado.');
    e.status = 400;
    throw e;
  }

  const cnpjEmp = onlyDigits(emp.cnpj);
  if (meta.cnpj && cnpjEmp && meta.cnpj !== cnpjEmp) {
    const err = new Error(
      `CNPJ do certificado (${meta.cnpj}) não confere com o da empresa (${cnpjEmp}).`
    );
    err.status = 400;
    throw err;
  }

  const pfxEnc = encryptPfxBuffer(pfxBuffer);
  const senhaEnc = encrypt(String(senha));

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'UPDATE empresa_certificados SET ativo = FALSE, atualizado_em = NOW() WHERE empresa_id = $1 AND ativo = TRUE',
      [empresaId]
    );
    const ins = await client.query(
      `INSERT INTO empresa_certificados (
        empresa_id, tipo, pfx_criptografado, senha_criptografada,
        cnpj_certificado, titular, valido_de, valido_ate, ativo
      ) VALUES ($1, 'a1_ecnpj', $2, $3, $4, $5, $6, $7, TRUE)
      RETURNING id, tipo, cnpj_certificado, titular, valido_de, valido_ate, criado_em, atualizado_em`,
      [
        empresaId,
        pfxEnc,
        senhaEnc,
        meta.cnpj,
        meta.titular,
        meta.validoDe,
        meta.validoAte,
      ]
    );
    await client.query('COMMIT');
    return shapeStatus(ins.rows[0], emp.cnpj);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function remover(empresaId, userId) {
  const emp = await assertEmpresaDaCarteira(empresaId);
  if (!emp) return null;

  await pool.query(
    'UPDATE empresa_certificados SET ativo = FALSE, atualizado_em = NOW() WHERE empresa_id = $1 AND ativo = TRUE',
    [empresaId]
  );
  return { removido: true };
}

/**
 * Uso interno (NFS-e, etc.) — nunca expor na API pública.
 */
async function obterCredenciaisAtivas(empresaId, userId) {
  const emp = await assertEmpresaDaCarteira(empresaId);
  if (!emp) return null;

  const r = await pool.query(
    `SELECT pfx_criptografado, senha_criptografada, valido_ate
     FROM empresa_certificados
     WHERE empresa_id = $1 AND ativo = TRUE
     ORDER BY atualizado_em DESC
     LIMIT 1`,
    [empresaId]
  );
  const row = r.rows[0];
  if (!row) return null;

  if (row.valido_ate && new Date(row.valido_ate) < new Date()) {
    const err = new Error('Certificado digital expirado.');
    err.status = 400;
    throw err;
  }

  const dec = decryptSensitiveFields('empresa_certificados', {
    senha_criptografada: row.senha_criptografada,
  });
  const pfxBuffer = decryptPfxToBuffer(row.pfx_criptografado);

  return {
    pfxBuffer,
    senha: dec.senha_criptografada,
    cnpjEmpresa: onlyDigits(emp.cnpj),
  };
}

/**
 * Mapa empresa_id → status resumido (para listagem do quadro Kanban).
 */
async function mapaStatusPorEmpresaIds(empresaIds) {
  const ids = [...new Set((empresaIds || []).map((id) => Number(id)).filter((n) => n > 0))];
  if (!ids.length) return {};

  const r = await pool.query(
    `SELECT DISTINCT ON (empresa_id)
       empresa_id, valido_ate, cnpj_certificado
     FROM empresa_certificados
     WHERE empresa_id = ANY($1::int[]) AND ativo = TRUE
     ORDER BY empresa_id, atualizado_em DESC`,
    [ids]
  );

  const map = {};
  const agora = new Date();
  for (const row of r.rows) {
    const validoAte = row.valido_ate ? new Date(row.valido_ate) : null;
    const expirado = validoAte ? validoAte < agora : false;
    const dias =
      validoAte && !expirado
        ? Math.ceil((validoAte - agora) / (1000 * 60 * 60 * 24))
        : null;
    map[row.empresa_id] = {
      configurado: true,
      validoAte: row.valido_ate,
      expirado,
      venceEmBreve: dias != null && dias <= 30,
    };
  }
  return map;
}

function humanizarErroCert(msg) {
  const s = String(msg || '');
  if (/Unsupported PKCS12|PKCS12 PFX/i.test(s)) {
    return 'Certificado válido no cadastro, mas conexão mTLS falhou — contate suporte (formato PFX).';
  }
  if (/senha|password|mac verify/i.test(s)) {
    return 'Senha do certificado incorreta.';
  }
  if (/expirado|expired/i.test(s)) {
    return 'Certificado digital expirado.';
  }
  return s || 'Falha ao validar certificado para envio.';
}

/**
 * Validação completa antes de transmitir e-Social: abre PFX, assina e testa mTLS.
 */
async function validarCredenciaisEnvio({
  pfxBuffer, senha, cnpjEmpresa, hostname, ambienteSoap = 'restrita', skipSoapPreflight = false,
}) {
  const out = {
    ok: false,
    cadastrado: true,
    assinaturaOk: false,
    conexaoMtlsOk: false,
    soapOk: false,
    cnpjOk: false,
    validoAte: null,
    titular: null,
    mensagem: null,
    detalhe: null,
    soapMensagem: null,
    soapHttpStatus: null,
  };

  try {
    const meta = parsePfxBuffer(pfxBuffer, senha);
    out.validoAte = meta.validoAte;
    out.titular = meta.titular;
    out.cnpjOk = !!(meta.cnpj && cnpjEmpresa && onlyDigits(meta.cnpj) === onlyDigits(cnpjEmpresa));
    out.assinaturaOk = true;

    extractSigningMaterial(pfxBuffer, senha);

    const agent = createMtlsAgentFromPfx(pfxBuffer, senha);
    // Simulado: o certificado é conferido só no arquivo (validade, CNPJ, senha, chave
    // de assinatura). Nada se conecta ao governo — nem o teste de conexão.
    const simulado = emSimulacao();
    if (simulado) {
      out.conexaoMtlsOk = null;
    } else {
      try {
        await testMtlsHandshake(agent, hostname || 'webservices.producaorestrita.esocial.gov.br');
        out.conexaoMtlsOk = true;
      } catch (netErr) {
        if (/ENOTFOUND|ETIMEDOUT|ECONNREFUSED|timeout|network/i.test(String(netErr.message))) {
          out.conexaoMtlsOk = null;
        } else {
          throw netErr;
        }
      }
    }

    if (simulado) {
      out.soapOk = true;
      out.soapMensagem = 'Ambiente Simulado: conexão com o governo não testada.';
    } else if (skipSoapPreflight) {
      out.soapOk = true;
      out.soapMensagem = 'Pré-voo SOAP omitido (validação na transmissão).';
    } else {
      const soapTest = await testarConexaoSoap({
        pfxBuffer,
        senha,
        cnpj: cnpjEmpresa,
        ambiente: ambienteSoap,
      });
      out.soapOk = soapTest.ok;
      out.soapMensagem = soapTest.mensagem;
      out.soapHttpStatus = soapTest.httpStatus;
      if (!soapTest.ok && soapTest.mensagem) {
        out.detalhe = soapTest.detalhe || out.detalhe;
      }
    }

    out.ok = out.assinaturaOk && out.cnpjOk && out.conexaoMtlsOk !== false && out.soapOk;
    if (!out.cnpjOk) {
      out.mensagem = `CNPJ do certificado (${meta.cnpj}) não confere com o da empresa (${onlyDigits(cnpjEmpresa)}).`;
      out.ok = false;
    } else if (!out.soapOk) {
      out.mensagem = out.soapMensagem || 'Canal SOAP com a Receita não validado.';
      out.ok = false;
    }
  } catch (err) {
    out.mensagem = humanizarErroCert(err.message);
    out.detalhe = err.message;
  }

  return out;
}

async function validarCertificadoEmpresa(empresaId, userId, { hostname, ambienteSoap = 'restrita', skipSoapPreflight = false } = {}) {
  const emp = await assertEmpresaDaCarteira(empresaId);
  if (!emp) return { cadastrado: false, ok: false, mensagem: 'Empresa não encontrada.' };

  const status = await getStatus(empresaId, userId);
  if (!status?.configurado) {
    return { cadastrado: false, ok: false, mensagem: 'Certificado A1 não cadastrado para esta empresa.' };
  }
  if (status.expirado) {
    return {
      cadastrado: true,
      ok: false,
      expirado: true,
      validoAte: status.validoAte,
      mensagem: 'Certificado digital expirado.',
    };
  }

  let cred;
  try {
    cred = await obterCredenciaisAtivas(empresaId, userId);
  } catch (err) {
    return { cadastrado: true, ok: false, mensagem: err.message, detalhe: err.message };
  }
  if (!cred) {
    return { cadastrado: false, ok: false, mensagem: 'Certificado A1 não cadastrado.' };
  }

  const val = await validarCredenciaisEnvio({
    pfxBuffer: cred.pfxBuffer,
    senha: cred.senha,
    cnpjEmpresa: cred.cnpjEmpresa,
    hostname,
    ambienteSoap,
    skipSoapPreflight,
  });

  return {
    ...val,
    cadastrado: true,
    cnpjCertificado: status.cnpjCertificado,
    validoAte: status.validoAte || val.validoAte,
    expirado: status.expirado,
    venceEmBreve: status.venceEmBreve,
    diasParaVencer: status.diasParaVencer,
  };
}

module.exports = {
  getStatus,
  salvar,
  remover,
  obterCredenciaisAtivas,
  mapaStatusPorEmpresaIds,
  validarCredenciaisEnvio,
  validarCertificadoEmpresa,
};
