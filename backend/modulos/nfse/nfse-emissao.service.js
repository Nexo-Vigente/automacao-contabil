/**
 * Orquestra emissão NFS-e Nacional: DPS XML → assinatura → SEFIN → persistência Faturamento.
 *
 * Homologação (tpAmb=2): liberada.
 * Produção (tpAmb=1): exige NFSE_EMISSAO_PRODUCAO=true no ambiente.
 */
const certService = require('../serpro/empresa-certificado.service');
const faturamento = require('../financeiro/faturamento.service');
const { parseNfseXml } = require('../../utils/nfseXmlParse');
const { buildDpsXml } = require('./nfse-dps-build');
const { assinarDps } = require('./nfse-dps-sign');
const { emitirNfseSefin, consultarConvenio } = require('./nfse-sefin.service');
const { emTenantDemo } = require('../../nucleo/tenant/demo-guard');
const { emSimulacao } = require('../../nucleo/ambiente/simulacao');
const { certificadoDemo } = require('../../nucleo/tenant/demo-certificado');

function escXml(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Laboratório: o DPS é montado e assinado de verdade; só a resposta do SEFIN é
 * fictícia. A NFS-e simulada embute o DPS assinado no layout nacional para o
 * mesmo parser/importação do faturamento operacional.
 */
function simularSefinDemo({ built, xmlAssinado, empresa }) {
  const cnpj = String(empresa.cnpj || '').replace(/\D/g, '').padStart(14, '0').slice(-14);
  const agora = new Date();
  const seq = String(agora.getTime()).slice(-9);
  const chave = `${cnpj}${String(agora.getFullYear()).slice(-2)}${String(agora.getMonth() + 1).padStart(2, '0')}9${seq}`.padEnd(50, '0').slice(0, 50);
  const vServ = (built.xml.match(/<vServ>([^<]+)<\/vServ>/) || [])[1] || '0.00';
  const dps = String(xmlAssinado).replace(/^<\?xml[^>]*>\s*/, '');
  const nfseXml = `<?xml version="1.0" encoding="UTF-8"?><NFSe xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.00">`
    + `<infNFSe Id="NFS${chave}"><xLocEmi>Cidade Demonstração</xLocEmi><nNFSe>${Number(seq)}</nNFSe>`
    + `<cStat>100</cStat><dhProc>${agora.toISOString()}</dhProc>`
    + `<emit><CNPJ>${cnpj}</CNPJ><xNome>${escXml(empresa.razao_social || 'Empresa demonstração')}</xNome></emit>`
    + `<valores><vServ>${vServ}</vServ><vLiq>${vServ}</vLiq></valores>`
    + `<xOutInf>NFS-e FICTÍCIA DE DEMONSTRAÇÃO — sem validade fiscal</xOutInf>${dps}</infNFSe></NFSe>`;
  return {
    ok: true, httpStatus: 201, chaveAcesso: chave, nfseXml, ambiente: 'demonstracao',
    mensagens: ['NFS-e simulada no ambiente de demonstração. Nada foi enviado ao SEFIN.'], body: null, mock: true,
  };
}

function httpErr(status, message, extra = {}) {
  const e = new Error(message);
  e.status = status;
  Object.assign(e, extra);
  return e;
}

function assertAmbientePermitido(tpAmb) {
  const amb = String(tpAmb) === '1' ? '1' : '2';
  if (amb === '1' && process.env.NFSE_EMISSAO_PRODUCAO !== 'true') {
    throw httpErr(
      403,
      'Emissão em produção (tpAmb=1) bloqueada. Use Homologação (tpAmb=2) ou defina NFSE_EMISSAO_PRODUCAO=true no servidor.',
      { codigo: 'NFSE_PRODUCAO_BLOQUEADA' }
    );
  }
  return amb;
}

function classificarErroSefin(resultado) {
  const texto = (resultado.mensagens || []).join(' ').toLowerCase();
  const bodyStr = JSON.stringify(resultado.body || {}).toLowerCase();
  const all = `${texto} ${bodyStr}`;

  if (/E0039|cnc|não cadastrado|nao cadastrado|contribuinte.*não|contribuinte.*nao|não habilitado|nao habilitado|cadastro nacional|município emissor|municipio emissor|emissores públicos|emissores publicos|parametrizado/i.test(all)) {
    return {
      codigo: 'NFSE_CNC_PENDENTE',
      status: 503,
      message:
        'Município/CNPJ ainda não liberado no Emissor Nacional (CNC / convênio). Cadastre no portal nacional ou use a prefeitura e importe pelo Faturamento.',
    };
  }
  if (/assinatura|signature|certificado|xml.*inválid|xml.*invalid|schema|xsd/i.test(all)) {
    return {
      codigo: 'NFSE_XML_REJEITADO',
      status: 422,
      message: resultado.mensagens?.[0] || 'DPS rejeitada pela SEFIN (XML/assinatura).',
    };
  }
  if (resultado.httpStatus === 429 || /aguarde|em processamento|try again|temporar/i.test(all)) {
    return {
      codigo: 'NFSE_AGUARDAR',
      status: 503,
      message: 'SEFIN pediu espera — tente novamente em alguns segundos.',
    };
  }
  return {
    codigo: 'NFSE_SEFIN_ERRO',
    status: resultado.httpStatus >= 400 && resultado.httpStatus < 600 ? resultado.httpStatus : 502,
    message: resultado.mensagens?.[0] || `SEFIN recusou a emissão (HTTP ${resultado.httpStatus}).`,
  };
}

/**
 * @param {number} userId
 * @param {object} empresa — row completa (buscarPorId)
 * @param {object} payload — { versao, infDPS }
 */
async function emitir(userId, empresa, payload) {
  if (!payload?.infDPS) {
    throw httpErr(400, 'Payload DPS inválido (esperado infDPS).');
  }

  // Chave única: no ambiente Simulado a emissão é fictícia (nada vai ao SEFIN).
  // No tenant demo tudo é fictício e a nota entra no Faturamento de demonstração;
  // num escritório real em Simulado a nota NÃO entra no Faturamento, que é real.
  const demo = emTenantDemo();
  const simulado = demo || emSimulacao();
  // Em Simulado nada sai, então a trava de produção do SEFIN não se aplica.
  const tpAmb = simulado ? String(payload.infDPS.tpAmb) === '1' ? '1' : '2' : assertAmbientePermitido(payload.infDPS.tpAmb);
  let cred = simulado && !demo
    ? await certService.obterCredenciaisAtivas(empresa.id, userId).catch(() => null)
    : null;
  if (simulado && !cred?.pfxBuffer) {
    cred = { pfxBuffer: certificadoDemo().certPfxBuffer, senha: certificadoDemo().certPassword };
  }
  if (!simulado) cred = await certService.obterCredenciaisAtivas(empresa.id, userId);
  if (!cred?.pfxBuffer) {
    throw httpErr(400, 'Empresa sem certificado A1 ativo. Cadastre o .pfx no Kanban/Configuração antes de emitir.');
  }

  // Pré-check opcional de convênio (não bloqueia se falhar — SEFIN decide na emissão)
  let convenio = null;
  const ibge = empresa.codigo_municipio_ibge || payload.infDPS.cLocEmi;
  if (ibge && !simulado) {
    try {
      convenio = await consultarConvenio({
        pfxBuffer: cred.pfxBuffer,
        senha: cred.senha,
        codigoIbge: ibge,
        tpAmb,
      });
    } catch (_) {
      convenio = null;
    }
  }

  const built = buildDpsXml({ ...payload, infDPS: { ...payload.infDPS, tpAmb: Number(tpAmb) } }, empresa);
  let xmlAssinado;
  try {
    xmlAssinado = assinarDps(built.xml, cred.pfxBuffer, cred.senha);
  } catch (err) {
    throw httpErr(400, `Falha ao assinar DPS: ${err.message}`, { codigo: 'NFSE_ASSINATURA' });
  }

  const sefin = simulado
    ? simularSefinDemo({ built, xmlAssinado, empresa })
    : await emitirNfseSefin({
      pfxBuffer: cred.pfxBuffer,
      senha: cred.senha,
      dpsXmlAssinado: xmlAssinado,
      tpAmb,
    });

  if (!sefin.ok) {
    const cls = classificarErroSefin(sefin);
    throw httpErr(cls.status, cls.message, {
      codigo: cls.codigo,
      sefin: {
        httpStatus: sefin.httpStatus,
        ambiente: sefin.ambiente,
        mensagens: sefin.mensagens,
        body: sefin.body,
      },
      idDps: built.idDps,
      nDPS: built.nDPS,
      convenioHttp: convenio?.httpStatus ?? null,
    });
  }

  if (!sefin.nfseXml) {
    throw httpErr(502, 'SEFIN retornou sucesso sem XML da NFS-e.', {
      codigo: 'NFSE_SEM_XML',
      chaveAcesso: sefin.chaveAcesso,
      idDps: built.idDps,
    });
  }

  let parsed;
  try {
    parsed = parseNfseXml(sefin.nfseXml);
  } catch (err) {
    throw httpErr(502, `XML da NFS-e inválido: ${err.message}`, {
      codigo: 'NFSE_PARSE',
      chaveAcesso: sefin.chaveAcesso,
    });
  }

  if (sefin.chaveAcesso && !parsed.chave_acesso) {
    parsed.chave_acesso = sefin.chaveAcesso;
  }

  if (simulado && !demo) {
    return {
      ok: true,
      aprovada: true,
      simulado: true,
      persistida: false,
      chaveAcesso: sefin.chaveAcesso || parsed.chave_acesso,
      idDps: built.idDps,
      nDPS: built.nDPS,
      serie: built.serie,
      ambiente: 'simulado',
      numeroNfse: parsed.numero_nfse,
      competencia: parsed.competencia,
      valorServico: parsed.valor_servico,
      nfseXml: sefin.nfseXml,
      mensagem: 'NFS-e SIMULADA: nada foi enviado à Receita e a nota não entrou no Faturamento. Para emitir de verdade, mude o Ambiente para Produção em Configuração do escritório.',
    };
  }

  let nota = null;
  let jaExistia = false;
  try {
    // NFS-e emitida pelo SEFIN é documento do Padrão Nacional (mesmo que o ADN
    // distribui depois). 'sefin' não existe no CHECK de origem e a nota não era gravada.
    nota = await faturamento.importarNotaParsed(userId, empresa.id, parsed, sefin.nfseXml, 'adn');
  } catch (err) {
    if (err.status === 409) {
      jaExistia = true;
    } else {
      // Emissão ok no governo — não falhar a resposta; avisar persistência
      return {
        ok: true,
        aprovada: true,
        persistida: false,
        aviso: err.message || 'Nota emitida, mas falhou ao gravar no Faturamento.',
        chaveAcesso: sefin.chaveAcesso || parsed.chave_acesso,
        idDps: built.idDps,
        nDPS: built.nDPS,
        ambiente: sefin.ambiente,
        numeroNfse: parsed.numero_nfse,
        competencia: parsed.competencia,
        valorServico: parsed.valor_servico,
      };
    }
  }

  return {
    ok: true,
    aprovada: true,
    persistida: !jaExistia,
    jaExistia,
    chaveAcesso: sefin.chaveAcesso || parsed.chave_acesso,
    idDps: built.idDps,
    nDPS: built.nDPS,
    serie: built.serie,
    ambiente: sefin.ambiente,
    numeroNfse: parsed.numero_nfse || nota?.numero_nfse,
    competencia: parsed.competencia || nota?.competencia,
    valorServico: parsed.valor_servico ?? nota?.valor_servico,
    nota,
    mensagem: jaExistia
      ? 'NFS-e já estava no Faturamento (chave duplicada). Emissão SEFIN ok.'
      : 'NFS-e emitida e gravada no Faturamento.',
  };
}

module.exports = {
  emitir,
  assertAmbientePermitido,
  classificarErroSefin,
};
