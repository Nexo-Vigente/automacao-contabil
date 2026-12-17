/**
 * Consulta histórico nacional e-Social (MOD §7.7) — somente leitura.
 * Real: SOAP ConsultarIdentificadoresEventosEmpregador (detecta S-1000 existente).
 * Fail-closed: se a consulta real falhar (certificado, rede, HTTP 500 do
 * eSocial), LANÇA erro e não grava nada. Antes degradava para "cliente novo" e
 * a tela mostrava "Empresa ainda não cadastrada" como se a verificação tivesse
 * dado certo — com o servidor do eSocial fora do ar (03/12/2026).
 */
const PREFIXO_CONSULTA_DEGRADADA = 'Consulta automática indisponível';

/** Linha antiga gravada pela degradação não vale como verificação. */
function consultaFoiDegradada(consulta) {
  const aviso = consulta?.resultado?.aviso || consulta?.aviso || '';
  return String(aviso).startsWith(PREFIXO_CONSULTA_DEGRADADA);
}
const { pool } = require('../../config/database');
const {
  encryptSensitiveFields,
  decryptSensitiveFields,
  decryptEsocialConsultaRow,
} = require('../../utils/encryptFields');
const { isMock, consultarIdentificadoresEmpregador } = require('./esocial-transmissao.service');
const empresaCertificado = require('../serpro/empresa-certificado.service');

async function consultarHistoricoNacional(empresaId, socioId, { ambiente = 'producao', userId, modoOperacao }) {
  const empRes = await pool.query(
    `SELECT id, cnpj, razao_social FROM empresas WHERE id = $1`,
    [empresaId]
  );
  // razao_social é cifrada em `empresas`; o resultado gravado/exibido usa o texto.
  const emp = empRes.rows[0] ? decryptSensitiveFields('empresas', empRes.rows[0]) : null;
  if (!emp) return null;

  let eventosEncontrados = [];
  let cenario = 'A';
  let aviso = null;

  if (isMock(modoOperacao)) {
    const cache = await pool.query(
      `SELECT * FROM esocial_consulta_nacional
       WHERE empresa_id = $1 ORDER BY consultado_em DESC LIMIT 1`,
      [empresaId]
    );
    if (cache.rows[0]?.eventos_encontrados) {
      const cacheDec = decryptEsocialConsultaRow(cache.rows[0]);
      eventosEncontrados = cacheDec.eventos_encontrados || [];
      cenario = cacheDec.cenario || (eventosEncontrados.length ? 'B' : 'A');
    }
    aviso = 'Modo simulação: confirme no portal eSocial antes do envio real.';
  } else {
    // Consulta REAL (somente leitura). Falha = erro explícito, nunca "cliente novo".
    try {
      const cred = await empresaCertificado.obterCredenciaisAtivas(empresaId, userId);
      if (!cred?.pfxBuffer) throw new Error('sem certificado A1 ativo');
      const consultaAmbiente = ambiente === 'producao' ? 'producao' : 'restrita';
      // A verificação gasta 1 dos 10 acessos diários da empresa (compartilhado com o histórico de folha).
      try {
        await require('./esocial-historico-folha.service').registrarAcesso(empresaId);
      } catch (_) { /* contador auxiliar: tabela pode não existir num escritório sem a tenant-108 */ }
      const r = await consultarIdentificadoresEmpregador({
        cnpj: emp.cnpj,
        tpEvt: 'S-1000',
        perApur: new Date().getFullYear(),
        credenciais: cred,
        ambiente: consultaAmbiente,
      });
      if (r.encontrou) {
        cenario = 'B';
        eventosEncontrados = r.eventos.map((e) => ({ tipo: 'S-1000', nrRecibo: e.nrRecibo, id: e.id }));
        aviso = 'S-1000 já existe na Receita — tratado como migração (não será reenviado). Confira no portal se há outros eventos de contador anterior.';
      } else {
        cenario = 'A';
        aviso = 'Nenhum S-1000 encontrado no nacional — cliente novo. Confira no portal eSocial se há eventos antes do 1º envio.';
      }
    } catch (e) {
      if (e.codigo === 'ESOCIAL_CONSULTA_DIAS_1_A_7') throw e;
      const msg = String(e.message || '');
      const servidorFora = /HTTP 5\d\d/.test(msg);
      const err = new Error(servidorFora
        ? 'O eSocial não respondeu (erro no servidor do governo). Nada foi verificado nem enviado — tente de novo em alguns minutos.'
        : `Não foi possível verificar no eSocial: ${msg.slice(0, 200)}. Nada foi verificado nem enviado.`);
      err.status = 502;
      err.detalhe = msg.slice(0, 800);
      throw err;
    }
  }

  const resultado = {
    cnpj: emp.cnpj,
    razaoSocial: emp.razao_social,
    cenario,
    cenarioLabel: cenario === 'A' ? 'Cliente novo (greenfield)' : 'Migração — histórico existente',
    eventosEncontrados,
    mock: isMock(modoOperacao),
    aviso,
  };

  const enc = encryptSensitiveFields('esocial_consulta_nacional', {
    resultado: JSON.stringify(resultado),
    eventos_encontrados: JSON.stringify(eventosEncontrados),
  });

  await pool.query(
    `INSERT INTO esocial_consulta_nacional (empresa_id, socio_id, tipo_consulta, ambiente, resultado, eventos_encontrados, cenario)
     VALUES ($1,$2,'identificadores_completo',$3,$4::jsonb,$5::jsonb,$6)`,
    [empresaId, socioId || null, ambiente, enc.resultado, enc.eventos_encontrados, cenario]
  );

  return resultado;
}

module.exports = { consultarHistoricoNacional, consultaFoiDegradada };
