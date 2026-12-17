/** Integra o valor bruto mensal informado em Configurações > e-Social — Pró-labore. */
const { pool } = require('../../../config/database');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const {
  ultimoDiaCompetencia,
  mapContas,
  partidasProvisaoProlabore,
} = require('./integracao.helpers');

const ORIGEM = 'prolabore_configurado';

function dataIso(valor) {
  if (!valor) return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, '0')}-${String(valor.getDate()).padStart(2, '0')}`;
  }
  const texto = String(valor);
  return /^\d{4}-\d{2}-\d{2}/.test(texto) ? texto.slice(0, 10) : null;
}

function competenciaEhFutura(comp, agora = new Date()) {
  const atual = `${agora.getFullYear()}${String(agora.getMonth() + 1).padStart(2, '0')}`;
  return String(comp) > atual;
}

function resumirProlaboresConfigurados(rows, comp, { ignorarFuturo = false, agora = new Date() } = {}) {
  if (ignorarFuturo && competenciaEhFutura(comp, agora)) {
    return { competencia: comp, registros: 0, valor: 0, disponivel: false, futura: true };
  }
  const fim = ultimoDiaCompetencia(comp);
  const elegiveis = (rows || []).filter((row) => {
    const inicio = dataIso(row.data_inicio_esocial);
    return Number(row.pro_labore_mensal || 0) > 0 && (!inicio || inicio <= fim);
  });
  return {
    competencia: comp,
    registros: elegiveis.length,
    valor: elegiveis.reduce((total, row) => round2(total + Number(row.pro_labore_mensal || 0)), 0),
    disponivel: elegiveis.length > 0,
    futura: false,
  };
}

async function listarProlaboresConfigurados(empresaId, db = pool) {
  const { rows } = await db.query(
    `SELECT id, ordem, pro_labore_mensal, data_inicio_esocial
     FROM empresa_socios
     WHERE empresa_id = $1
       AND ativo_esocial = true
       AND COALESCE(pro_labore_mensal, 0) > 0
     ORDER BY ordem, id`,
    [empresaId]
  );
  return rows;
}

async function importarProlaboreConfigurado(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  if (competenciaEhFutura(comp)) {
    return { competencia: comp, registros: 0, valor: 0, gerados: 0, motivo: 'Competência futura não provisionada.' };
  }

  const rows = await listarProlaboresConfigurados(empresaId);
  const resumo = resumirProlaboresConfigurados(rows, comp);
  if (!resumo.disponivel) {
    return { ...resumo, gerados: 0, motivo: 'Nenhum pró-labore ativo cadastrado em Configurações para esta competência.' };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::integer, hashtext($2))', [empresaId, `prolabore-${comp}`]);
    const oficial = await client.query(
      `SELECT 1 FROM lancamento
       WHERE empresa_id=$1 AND competencia=$2 AND origem='prolabore'
         AND COALESCE(status, 'ativo') <> 'estornado'
       LIMIT 1`,
      [empresaId, comp]
    );
    if (oficial.rowCount) {
      await client.query('COMMIT');
      return { ...resumo, gerados: 0, motivo: 'Pró-labore documentado já lançado; ele prevalece sobre Configurações.' };
    }

    // A configuração confirmada substitui a antiga estimativa genérica de um salário mínimo.
    const estimativaEstornada = await lancamentoService.removerIntegracao(
      client, empresaId, 'prolabore_estimado', Number(comp), userId
    );
    const contas = await mapContas(empresaId, client);
    const sync = await lancamentoService.sincronizarIntegracao(client, {
      empresaId,
      userId,
      data: ultimoDiaCompetencia(comp),
      historico: `PRÓ-LABORE CONFIGURADO — ${resumo.registros} sócio(s) — ${comp}`,
      documento: `CONFIG-PL-${comp}`,
      origem: ORIGEM,
      origemId: Number(comp),
      partidas: partidasProvisaoProlabore(contas, resumo.valor),
    });
    await client.query('COMMIT');
    return {
      ...resumo,
      gerados: sync.criado ? 1 : 0,
      corrigidos: sync.atualizado ? 1 : 0,
      ignorados: !sync.criado && !sync.atualizado ? 1 : 0,
      estimativaEstornada,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  ORIGEM,
  competenciaEhFutura,
  resumirProlaboresConfigurados,
  listarProlaboresConfigurados,
  importarProlaboreConfigurado,
};
