/**
 * Integração fiscal Simples Nacional / MEI → razão.
 * Guia única DAS já persistida: Despesa tributária × DAS a recolher.
 * Este módulo é deliberadamente local-only. Ausência de PGDAS não dispara
 * consulta, reconstrução ou transmissão externa.
 */
const { pool } = require('../../../config/database');
const { isSimplesNacional } = require('../../../utils/regimeTributario');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const { mapContas, ultimoDiaCompetencia, partidasProvisaoDas } = require('./integracao.helpers');
const { buscarDasBase, buscarDasBases } = require('./integracao-das-base');

async function importarDas(userId, empresaId, ano, mes, fonte = 'auto') {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!isSimplesNacional(empresa.regime_tributario)) {
    return { ignorado: true, motivo: 'Empresa não é Simples Nacional — use integração LP.' };
  }

  const comp = competenciaParam(ano, mes);
  const bases = await buscarDasBases(empresaId, comp);
  if (fonte === 'das_guia' && bases.pgdas) {
    return {
      competencia: comp,
      gerados: 0,
      ignorados: 1,
      motivo: 'Existe PGDAS local para a competência; ele prevalece sobre a guia manual.',
    };
  }
  const base = await buscarDasBase(empresaId, comp, fonte);
  if (!base) {
    return {
      competencia: comp,
      gerados: 0,
      fonte: 'base_local',
      motivo: 'Guia DAS com competência e valor não encontrada na base local. Nenhuma consulta externa foi feita.',
    };
  }
  if (base.semMovimento) {
    return { gerados: 0, motivo: 'PGDAS sem movimento — nada a provisionar.' };
  }
  const valor = round2(base.valor);
  if (valor <= 0) {
    return { gerados: 0, motivo: 'A guia DAS existe, mas o valor não pôde ser lido com segurança.' };
  }

  const dataLanc = ultimoDiaCompetencia(comp);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Documento oficial substitui a reconstrução anterior por estorno
    // simétrico; nunca deixa estimativa e obrigação oficial somadas.
    const estimativaEstornada = await lancamentoService.removerIntegracao(
      client,
      empresaId,
      'das_estimado',
      Number(comp),
      userId
    );
    const guiaManualEstornada = base.tipo === 'pgdas_base' && bases.guiaManual
      ? await lancamentoService.removerIntegracao(
        client,
        empresaId,
        'das_guia_manual',
        bases.guiaManual.id,
        userId
      )
      : false;
    const contas = await mapContas(empresaId, client);
    const sync = await lancamentoService.sincronizarIntegracao(client, {
      empresaId,
      userId,
      data: dataLanc,
      historico: `Provisão DAS — ${base.tipo === 'guia_manual' ? 'guia enviada manualmente' : 'base PGDAS'} — ${comp}`,
      documento: base.numeroDocumento || `DAS-${comp}`,
      origem: base.origemLancamento,
      origemId: base.id,
      partidas: partidasProvisaoDas(contas, valor),
    });
    await client.query('COMMIT');
    return {
      gerados: sync.criado ? 1 : 0,
      corrigidos: sync.atualizado ? 1 : 0,
      ignorados: !sync.criado && !sync.atualizado ? 1 : 0,
      valor,
      numeroDas: base.numeroDocumento,
      estimativaEstornada,
      guiaManualEstornada,
      fonte: base.tipo,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  importarDas,
};
