'use strict';

const crypto = require('crypto');

function exigirFuncao(valor, codigo) {
  if (typeof valor !== 'function') throw new Error(codigo);
}

function pronta(execucao) {
  return !!execucao && execucao.estado === 'pronto' && execucao.completa !== false;
}

function erroV2(codigo, causa = null) {
  const erro = new Error(codigo);
  erro.code = codigo;
  erro.status = 422;
  if (causa) erro.cause = causa;
  return erro;
}

async function executarImportacaoControlada({
  tenantId, origem, seletor, telemetria,
  prepararV2, promoverV2, descartarV2 = async () => {},
  execucaoId = crypto.randomUUID(),
} = {}) {
  if (!seletor || typeof seletor.resolver !== 'function') throw new Error('IMPORTADOR_V2_SELETOR_INVALIDO');
  if (!telemetria || typeof telemetria.registrar !== 'function') throw new Error('IMPORTADOR_V2_TELEMETRIA_INVALIDA');
  const decisao = seletor.resolver({ tenantId, origem });
  const base = { tenantId: decisao.tenantId, origem: decisao.origem, execucaoId };

  if (!decisao.habilitado) {
    telemetria.registrar('execucao_bloqueada', { ...base, motor: 'v2', codigo: decisao.motivo || 'desabilitado' });
    throw erroV2('IMPORTADOR_V2_DESABILITADO');
  }

  exigirFuncao(prepararV2, 'IMPORTADOR_V2_PREPARADOR_INVALIDO');
  exigirFuncao(promoverV2, 'IMPORTADOR_V2_PROMOTOR_INVALIDO');
  exigirFuncao(descartarV2, 'IMPORTADOR_V2_DESCARTE_INVALIDO');
  telemetria.registrar('motor_selecionado', { ...base, motor: 'v2', codigo: 'habilitacao_explicita' });

  let preparada = null;
  let descartada = false;
  async function descartarSeguro(motivo) {
    if (!preparada || descartada) return;
    descartada = true;
    try { await descartarV2(preparada, { motivo }); }
    catch (_) { telemetria.registrar('descarte_falhou', { ...base, motor: 'v2', codigo: 'descarte_falhou' }); }
  }
  try {
    preparada = await prepararV2();
    if (!pronta(preparada)) {
      await descartarSeguro('execucao_incompleta');
      telemetria.registrar('execucao_bloqueada', { ...base, motor: 'v2', codigo: 'execucao_incompleta' });
      const falha = erroV2('IMPORTADOR_V2_EXECUCAO_INCOMPLETA');
      falha.bloqueios = Array.isArray(preparada?.detalhesBloqueios) && preparada.detalhesBloqueios.length
        ? preparada.detalhesBloqueios
        : (Array.isArray(preparada?.bloqueios) ? preparada.bloqueios : []);
      throw falha;
    }
    const confirmacao = seletor.resolver({ tenantId: decisao.tenantId, origem: decisao.origem });
    if (!confirmacao.habilitado) {
      await descartarSeguro('desabilitado_antes_da_promocao');
      telemetria.registrar('execucao_bloqueada', { ...base, motor: 'v2', codigo: 'desabilitado_antes_da_promocao' });
      throw erroV2('IMPORTADOR_V2_DESABILITADO_ANTES_DA_PROMOCAO');
    }
    const resultado = await promoverV2(preparada);
    telemetria.registrar('execucao_concluida', { ...base, motor: 'v2', codigo: 'promovido' });
    return Object.freeze({ motor: 'v2', motivo: 'habilitacao_explicita', execucaoId, resultado });
  } catch (erro) {
    await descartarSeguro('falha_v2');
    const falha = erro?.code?.startsWith('IMPORTADOR_V2_')
      ? erro
      : erroV2('IMPORTADOR_V2_FALHA_SEM_FALLBACK', erro);
    telemetria.registrar('execucao_falhou', { ...base, motor: 'v2', codigo: falha.code });
    throw falha;
  }
}

module.exports = { executarImportacaoControlada };
