'use strict';

const crypto = require('crypto');

function criarTelemetriaLiberacao({ agora = () => new Date(), emitir = null } = {}) {
  const eventos = [];

  function registrar(tipo, dados = {}) {
    const evento = Object.freeze({
      id: crypto.randomUUID(),
      tipo: String(tipo),
      tenantId: String(dados.tenantId || ''),
      origem: String(dados.origem || ''),
      execucaoId: String(dados.execucaoId || ''),
      motor: dados.motor ? String(dados.motor) : null,
      codigo: dados.codigo ? String(dados.codigo) : null,
      ocorridoEm: agora().toISOString(),
    });
    eventos.push(evento);
    if (typeof emitir === 'function') {
      try {
        const envio = emitir(evento);
        if (envio && typeof envio.catch === 'function') envio.catch(() => {});
      } catch (_) { /* telemetria nunca controla a importação */ }
    }
    return evento;
  }

  return Object.freeze({
    registrar,
    listar() { return [...eventos]; },
    limpar() { eventos.splice(0, eventos.length); },
  });
}

module.exports = { criarTelemetriaLiberacao };
