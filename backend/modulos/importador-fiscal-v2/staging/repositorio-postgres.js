'use strict';

const { criarLoteStaging } = require('../contratos/lote-staging');
const { reciboPromocao, reciboReversao } = require('./recibos');
const { validarSchema } = require('./schema-postgres');

function iso(valor) { return valor instanceof Date ? valor.toISOString() : String(valor); }
function registroDaLinha(linha) {
  return {
    id: linha.id, tenantId: linha.tenant_id, empresaId: linha.empresa_id,
    chaveExecucao: linha.chave_execucao, manifestoProjecoesId: linha.manifesto_projecoes_id,
    payloadHash: String(linha.payload_hash).trim(), estado: linha.estado,
    bloqueios: linha.bloqueios || [], totais: linha.totais || {},
    criadoEm: iso(linha.criado_em), atualizadoEm: iso(linha.atualizado_em),
    promocao: linha.promocao || null, reversao: linha.reversao || null,
  };
}

function criarRepositorioStagingPostgres({ pool, schema = 'public', hooks = {} } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') throw new Error('IMPORTADOR_V2_POSTGRES_POOL_INVALIDO');
  const s = validarSchema(schema);
  const tabelaStaging = `${s}.fat_import_v2_staging`;
  const tabelaDestino = `${s}.fat_import_v2_resultado_sombra`;

  async function buscarLinha(executor, id, sufixo = '') {
    const resultado = await executor.query(`SELECT * FROM ${tabelaStaging} WHERE id = $1 ${sufixo}`, [id]);
    return resultado.rows[0] || null;
  }

  async function registrar(plano) {
    await pool.query(`
      INSERT INTO ${tabelaStaging}
        (id, tenant_id, empresa_id, chave_execucao, manifesto_projecoes_id, payload_hash,
         estado, bloqueios, totais, payload, criado_em, atualizado_em)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10::jsonb,$11,$12)
      ON CONFLICT (tenant_id, empresa_id, chave_execucao) DO NOTHING
    `, [
      plano.id, plano.tenantId, plano.empresaId, plano.chaveExecucao,
      plano.manifestoProjecoesId, plano.payloadHash, plano.estado,
      JSON.stringify(plano.bloqueios), JSON.stringify(plano.totais), JSON.stringify(plano.payload),
      plano.criadoEm, plano.atualizadoEm,
    ]);
    const resultado = await pool.query(
      `SELECT * FROM ${tabelaStaging} WHERE tenant_id=$1 AND empresa_id=$2 AND chave_execucao=$3`,
      [plano.tenantId, plano.empresaId, plano.chaveExecucao]
    );
    const linha = resultado.rows[0];
    if (!linha) throw new Error('IMPORTADOR_V2_STAGING_REGISTRO_AUSENTE');
    if (String(linha.payload_hash).trim() !== plano.payloadHash) throw new Error('IMPORTADOR_V2_STAGING_CHAVE_COM_PAYLOAD_DIVERGENTE');
    return criarLoteStaging(registroDaLinha(linha));
  }

  async function promover(id, { agora = () => new Date() } = {}) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const linha = await buscarLinha(cliente, id, 'FOR UPDATE');
      if (!linha) throw new Error('IMPORTADOR_V2_STAGING_NAO_ENCONTRADO');
      const registro = registroDaLinha(linha);
      if (registro.estado === 'bloqueado') throw new Error('IMPORTADOR_V2_STAGING_BLOQUEADO');
      if (registro.estado === 'revertido') throw new Error('IMPORTADOR_V2_STAGING_JA_REVERTIDO');
      if (registro.estado === 'promovido') {
        await cliente.query('COMMIT');
        return registro.promocao;
      }
      const promovidoEm = agora().toISOString();
      await cliente.query(`
        INSERT INTO ${tabelaDestino}
          (staging_id, tenant_id, empresa_id, payload_hash, payload, promovido_em)
        VALUES ($1,$2,$3,$4,$5::jsonb,$6)
      `, [id, registro.tenantId, registro.empresaId, registro.payloadHash, JSON.stringify(linha.payload), promovidoEm]);
      const destino = { stagingId: id, tenantId: registro.tenantId, empresaId: registro.empresaId, payloadHash: registro.payloadHash, payload: linha.payload, promovidoEm };
      if (hooks.aposGravarDestino) await hooks.aposGravarDestino({ staging: criarLoteStaging(registro), destino, cliente });
      const recibo = reciboPromocao(registro, promovidoEm);
      await cliente.query(`UPDATE ${tabelaStaging} SET estado='promovido', promocao=$2::jsonb, atualizado_em=$3 WHERE id=$1`, [id, JSON.stringify(recibo), promovidoEm]);
      await cliente.query('COMMIT');
      return recibo;
    } catch (erro) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw erro;
    } finally { cliente.release(); }
  }

  async function reverter(id, { agora = () => new Date() } = {}) {
    const cliente = await pool.connect();
    try {
      await cliente.query('BEGIN');
      const linha = await buscarLinha(cliente, id, 'FOR UPDATE');
      if (!linha) throw new Error('IMPORTADOR_V2_STAGING_NAO_ENCONTRADO');
      const registro = registroDaLinha(linha);
      if (registro.estado === 'revertido') {
        await cliente.query('COMMIT');
        return registro.reversao;
      }
      if (registro.estado !== 'promovido') throw new Error('IMPORTADOR_V2_STAGING_NAO_PROMOVIDO');
      const destinoResultado = await cliente.query(`DELETE FROM ${tabelaDestino} WHERE staging_id=$1 RETURNING *`, [id]);
      if (hooks.aposRemoverDestino) await hooks.aposRemoverDestino({ staging: criarLoteStaging(registro), destino: destinoResultado.rows[0] || null, cliente });
      const executadoEm = agora().toISOString();
      const recibo = reciboReversao(registro, executadoEm);
      await cliente.query(`UPDATE ${tabelaStaging} SET estado='revertido', reversao=$2::jsonb, atualizado_em=$3 WHERE id=$1`, [id, JSON.stringify(recibo), executadoEm]);
      await cliente.query('COMMIT');
      return recibo;
    } catch (erro) {
      await cliente.query('ROLLBACK').catch(() => {});
      throw erro;
    } finally { cliente.release(); }
  }

  return Object.freeze({
    registrar, promover, reverter,
    async buscar(id) {
      const linha = await buscarLinha(pool, id);
      return linha ? criarLoteStaging(registroDaLinha(linha)) : null;
    },
    async buscarDestino(id) {
      const resultado = await pool.query(`SELECT * FROM ${tabelaDestino} WHERE staging_id=$1`, [id]);
      if (!resultado.rows[0]) return null;
      const linha = resultado.rows[0];
      return { stagingId: linha.staging_id, tenantId: linha.tenant_id, empresaId: linha.empresa_id, payloadHash: String(linha.payload_hash).trim(), payload: linha.payload, promovidoEm: iso(linha.promovido_em) };
    },
    async listarDestinos() {
      const resultado = await pool.query(`SELECT * FROM ${tabelaDestino} ORDER BY staging_id`);
      return resultado.rows.map((linha) => ({
        stagingId: linha.staging_id, tenantId: linha.tenant_id, empresaId: linha.empresa_id,
        payloadHash: String(linha.payload_hash).trim(), payload: linha.payload,
        promovidoEm: iso(linha.promovido_em),
      }));
    },
  });
}

module.exports = { criarRepositorioStagingPostgres };
