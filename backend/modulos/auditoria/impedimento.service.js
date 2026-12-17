const { getActiveTenantPool } = require('../../nucleo/tenant/tenant-context');
const { runWithSerproContext, getStore } = require('../../utils/serproRequestContext');
const { isSimplesNacional, isMei } = require('../../utils/regimeTributario');
const { chave, validarEntrada } = require('./impedimento');

async function registrar(usuario, entrada) {
  if (!usuario?.id) throw Object.assign(new Error('Não autenticado.'), { status: 401 });
  const { competencia, acao, observacao } = validarEntrada(entrada);
  const pool = getActiveTenantPool();
  if (!pool) throw new Error('Contexto do escritório obrigatório.');
  const { regime, empresaId, ano, mes, tipo, motivo, valor } = entrada;
  const service = require(`../serpro/${regime}-entrega.service`);
  // Status SN consulta painel: esta ação documental jamais autoriza Serpro pago.
  return runWithSerproContext({ ...getStore(), permitirSerpro: false }, async () => {
    const status = await service.statusAuditoria(usuario.id, empresaId, ano, mes);
    if (!status) throw Object.assign(new Error('Empresa não encontrada.'), { status: 404 });
    const regimeEmpresa = status.empresa?.regime;
    const esperado = isMei(regimeEmpresa) ? 'mei' : isSimplesNacional(regimeEmpresa) ? 'sn' : 'lp';
    if (regime !== esperado) throw Object.assign(new Error('Regime incompatível com a empresa.'), { status: 400 });
    const doc = status.documentos.find((d) => d.tipo === tipo && d.aplica);
    if (!doc || (acao === 'registrar' ? !doc.podeRegistrarImpedimento : !doc.justificado)) {
      throw Object.assign(new Error('O estado desta guia mudou. Recarregue a auditoria.'), { status: 409 });
    }
    const evento = {
      acao, observacao, em: new Date().toISOString(),
      responsavelId: usuario.id, responsavel: usuario.nome || usuario.name || usuario.email || String(usuario.id),
      ...(acao === 'registrar' ? { motivo, valor, valorBase: doc.valorEsperado ?? doc.totalDevido ?? null } : {}),
    };
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const gravado = await client.query(
        `INSERT INTO empresa_obrigacao_entrega
          (empresa_id, user_id, competencia, tipo, feito, feito_em, arquivos, observacao, atualizado_em)
         VALUES ($1, $2, $3, $4, $5, NOW(), $6::jsonb, $7, NOW())
         ON CONFLICT (empresa_id, competencia, tipo) DO UPDATE SET
          feito = EXCLUDED.feito, feito_em = NOW(), user_id = EXCLUDED.user_id,
          arquivos = jsonb_build_object('metodo', 'impedimento_manual', 'historico',
            COALESCE(empresa_obrigacao_entrega.arquivos->'historico', '[]'::jsonb) || (EXCLUDED.arquivos->'historico')),
          observacao = EXCLUDED.observacao, atualizado_em = NOW()
         WHERE (empresa_obrigacao_entrega.arquivos->'historico'->-1->>'em') IS NOT DISTINCT FROM $8::text`,
        [empresaId, usuario.id, competencia, chave(regime, tipo), acao === 'registrar',
          JSON.stringify({ metodo: 'impedimento_manual', historico: [evento] }), observacao,
          doc.historicoImpedimentos?.at(-1)?.em || null]);
      if (gravado.rowCount !== 1) throw Object.assign(new Error('O registro mudou. Recarregue a auditoria.'), { status: 409 });
      if (regime === 'lp') await client.query(
        `UPDATE empresa_apuracao_lp SET fechado_em = NULL, manifesto_entrega = NULL, atualizado_em = NOW()
         WHERE empresa_id = $1 AND competencia = $2 AND fechado_em IS NOT NULL`, [empresaId, competencia]);
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally { client.release(); }
    return service.statusAuditoria(usuario.id, empresaId, ano, mes);
  });
}
module.exports = { registrar };
