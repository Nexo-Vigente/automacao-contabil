'use strict';

const fs = require('fs');
const path = require('path');
const { pool } = require('../../../config/database');
const leitorAuditoria = require('../../auditoria/leitor');
const { extrairValorGuiaDas, extrairNumeroGuiaDas } = require('../../auditoria/validadores/_guia-das');
const { resolverArquivoEntrega } = require('../../../utils/storage-paths');
const { round2 } = require('../contabilidade.helpers');
const { pastaDoAmbiente } = require('../../../nucleo/ambiente/compartimento-simulado');

function storageSnRoot() {
  return pastaDoAmbiente(process.env.SN_STORAGE_DIR || path.join(__dirname, '..', '..', '..', 'storage', 'sn'));
}

async function enriquecerGuiaManual(row) {
  const arquivos = typeof row.arquivos === 'string' ? JSON.parse(row.arquivos) : (row.arquivos || {});
  const extraido = arquivos.validacao?.extraido || {};
  let valor = round2(extraido.valorTotalDocumento || extraido.valor || 0);
  let numeroDocumento = extraido.numeroDocumento || null;
  if (valor > 0) return { valor, numeroDocumento, arquivos };

  const fullPath = resolverArquivoEntrega(storageSnRoot(), row.empresa_id, row.competencia, arquivos);
  if (!fullPath || !fs.existsSync(fullPath)) return { valor: 0, numeroDocumento, arquivos };
  const buf = fs.readFileSync(fullPath);
  const leitura = await leitorAuditoria.ler(buf, path.basename(fullPath));
  valor = round2(extrairValorGuiaDas(leitura.texto) || 0);
  numeroDocumento = numeroDocumento || extrairNumeroGuiaDas(leitura.texto);
  if (valor > 0) {
    arquivos.validacao = arquivos.validacao || {};
    arquivos.validacao.extraido = {
      ...(arquivos.validacao.extraido || {}),
      valorTotalDocumento: valor,
      numeroDocumento,
    };
    await pool.query(
      `UPDATE empresa_obrigacao_entrega SET arquivos=$1::jsonb, atualizado_em=NOW() WHERE id=$2`,
      [JSON.stringify(arquivos), row.id]
    );
  }
  return { valor, numeroDocumento, arquivos };
}

async function buscarDasBases(empresaId, competencia) {
  const pgdas = await pool.query(
    `SELECT id, empresa_id, competencia, total_devido, numero_das, numero_declaracao, sem_movimento
     FROM empresa_pgdas_transmissao
     WHERE empresa_id=$1 AND competencia=$2
     ORDER BY transmitido_em DESC LIMIT 1`,
    [empresaId, competencia]
  );
  let pgdasBase = null;
  if (pgdas.rows.length) {
    const row = pgdas.rows[0];
    pgdasBase = {
      id: row.id,
      competencia,
      tipo: 'pgdas_base',
      origemLancamento: 'pgdas',
      valor: round2(row.total_devido),
      numeroDocumento: row.numero_das || row.numero_declaracao || null,
      semMovimento: !!row.sem_movimento,
    };
  }

  const manual = await pool.query(
    `SELECT id, empresa_id, competencia, arquivos
     FROM empresa_obrigacao_entrega
     WHERE empresa_id=$1 AND competencia=$2 AND tipo='das_guia' AND feito=true
       AND arquivos->'validacao'->>'valido'='true'
     ORDER BY atualizado_em DESC NULLS LAST, id DESC LIMIT 1`,
    [empresaId, competencia]
  );
  let guiaManual = null;
  if (manual.rows.length) {
    const row = manual.rows[0];
    const doc = await enriquecerGuiaManual(row);
    guiaManual = {
      id: row.id,
      competencia,
      tipo: 'guia_manual',
      origemLancamento: 'das_guia_manual',
      valor: doc.valor,
      numeroDocumento: doc.numeroDocumento,
      semMovimento: false,
    };
  }
  return { pgdas: pgdasBase, guiaManual };
}

async function buscarDasBase(empresaId, competencia, fonte = 'auto') {
  const bases = await buscarDasBases(empresaId, competencia);
  if (fonte === 'pgdas') return bases.pgdas;
  if (fonte === 'das_guia') return bases.guiaManual;
  return bases.pgdas || bases.guiaManual || null;
}

module.exports = { buscarDasBase, buscarDasBases, enriquecerGuiaManual };
