/**
 * Faturamento leve p/ PDF v2 — RBT12 via reforma-receita (sem montarDados).
 */
'use strict';

const { pool } = require('../../../config/database');
const reformaReceita = require('../reforma-receita.service');
const { listar12MesesAtePa } = require('../../../utils/pgdasReceitasOpcao');
const { carregarNotasProjecao } = require('./notas-projecao-v2');

/**
 * @param {number} empresaId
 * @param {{ competenciaReferencia?: string|null }} [opts]
 */
async function carregarFaturamentoLeve(empresaId, opts = {}) {
  const id = Number(empresaId);
  if (!id) return null;

  const override = String(opts.competenciaReferencia || '').replace(/\D/g, '');
  let pa = /^\d{6}$/.test(override) ? Number(override) : null;
  if (!pa) pa = await reformaReceita.resolverPeriodoApuracao(pool, id);

  const janelaPrevia = pa ? listar12MesesAtePa(pa).map(String) : [];
  const notasRows = await carregarNotasProjecao(id, janelaPrevia);
  const rbt = await reformaReceita.calcularRbt12(pool, id, pa, { rows: notasRows });
  const meses = Array.isArray(rbt.meses) ? rbt.meses : [];
  const paStr = rbt.pa != null ? String(rbt.pa) : null;
  const mesPa = paStr
    ? (meses.find((m) => String(m.competencia) === paStr) || null)
    : null;
  const faturamentoMes = reformaReceita.round2(Number(mesPa?.valor) || 0);
  const janela = Array.isArray(rbt.janela)
    ? rbt.janela.map((c) => String(c))
    : [];

  return {
    pa: paStr,
    paLabel: mesPa?.label || (paStr || null),
    faturamentoMes,
    faturamento12m: reformaReceita.round2(Number(rbt.rbt12) || 0),
    fonte: rbt.fonte || 'vazio',
    temSplitTipo: !!rbt.temSplitTipo,
    totalServico: reformaReceita.round2(Number(rbt.totalServico) || 0),
    totalComercio: reformaReceita.round2(Number(rbt.totalComercio) || 0),
    meses,
    janela,
    notasRows,
  };
}

module.exports = { carregarFaturamentoLeve };
