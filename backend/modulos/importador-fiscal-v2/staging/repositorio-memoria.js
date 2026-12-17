'use strict';

const { criarLoteStaging } = require('../contratos/lote-staging');
const { reciboPromocao, reciboReversao } = require('./recibos');

function escopo(plano) { return `${plano.tenantId}\u0000${plano.empresaId}\u0000${plano.chaveExecucao}`; }
function instante(agora) { return agora().toISOString(); }

function criarRepositorioStagingMemoria({ hooks = {} } = {}) {
  const registros = new Map();
  const payloads = new Map();
  const chaves = new Map();
  const destinos = new Map();
  const filas = new Map();

  function contrato(registro) { return criarLoteStaging(registro); }
  function exigir(id) {
    const registro = registros.get(id);
    if (!registro) throw new Error('IMPORTADOR_V2_STAGING_NAO_ENCONTRADO');
    return registro;
  }
  async function serializar(id, operacao) {
    const anterior = filas.get(id) || Promise.resolve();
    const atual = anterior.catch(() => {}).then(operacao);
    filas.set(id, atual);
    try { return await atual; } finally { if (filas.get(id) === atual) filas.delete(id); }
  }

  async function registrar(plano) {
    const chave = escopo(plano);
    const existenteId = chaves.get(chave);
    if (existenteId) {
      const existente = exigir(existenteId);
      if (existente.payloadHash !== plano.payloadHash) throw new Error('IMPORTADOR_V2_STAGING_CHAVE_COM_PAYLOAD_DIVERGENTE');
      return contrato(existente);
    }
    const { payload, ...registro } = plano;
    registros.set(registro.id, { ...registro, promocao: null, reversao: null });
    payloads.set(registro.id, payload);
    chaves.set(chave, registro.id);
    return contrato(registros.get(registro.id));
  }

  async function promover(id, { agora = () => new Date() } = {}) {
    return serializar(id, async () => {
      const registro = exigir(id);
      if (registro.estado === 'bloqueado') throw new Error('IMPORTADOR_V2_STAGING_BLOQUEADO');
      if (registro.estado === 'revertido') throw new Error('IMPORTADOR_V2_STAGING_JA_REVERTIDO');
      if (registro.estado === 'promovido') return registro.promocao;
      const destino = Object.freeze({
        stagingId: registro.id, tenantId: registro.tenantId, empresaId: registro.empresaId,
        payloadHash: registro.payloadHash, payload: payloads.get(id), promovidoEm: instante(agora),
      });
      destinos.set(id, destino);
      try {
        if (hooks.aposGravarDestino) await hooks.aposGravarDestino({ staging: contrato(registro), destino });
        const recibo = reciboPromocao(registro, destino.promovidoEm);
        registros.set(id, { ...registro, estado: 'promovido', atualizadoEm: destino.promovidoEm, promocao: recibo });
        return recibo;
      } catch (erro) {
        destinos.delete(id);
        throw erro;
      }
    });
  }

  async function reverter(id, { agora = () => new Date() } = {}) {
    return serializar(id, async () => {
      const registro = exigir(id);
      if (registro.estado === 'revertido') return registro.reversao;
      if (registro.estado !== 'promovido') throw new Error('IMPORTADOR_V2_STAGING_NAO_PROMOVIDO');
      const destinoAnterior = destinos.get(id) || null;
      destinos.delete(id);
      try {
        if (hooks.aposRemoverDestino) await hooks.aposRemoverDestino({ staging: contrato(registro), destino: destinoAnterior });
        const executadoEm = instante(agora);
        const recibo = reciboReversao(registro, executadoEm);
        registros.set(id, { ...registro, estado: 'revertido', atualizadoEm: executadoEm, reversao: recibo });
        return recibo;
      } catch (erro) {
        if (destinoAnterior) destinos.set(id, destinoAnterior);
        throw erro;
      }
    });
  }

  return Object.freeze({
    registrar, promover, reverter,
    async buscar(id) { return registros.has(id) ? contrato(registros.get(id)) : null; },
    async buscarDestino(id) { return destinos.get(id) || null; },
    async listarDestinos() { return [...destinos.values()]; },
  });
}

module.exports = { criarRepositorioStagingMemoria };
