const { pool } = require('../../config/database');
const { decryptSensitiveFieldsArray } = require('../../utils/encryptFields');
const financeiro = require('./financeiro.service');

function isoDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(`${String(value).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function addMonths(date, amount) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + amount, 1));
}

function dueDate(year, month, day) {
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function normalizeRange(inicio, fim) {
  const now = new Date();
  const first = inicio ? new Date(`${inicio}T12:00:00Z`) : new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1));
  const last = fim ? new Date(`${fim}T12:00:00Z`) : addMonths(first, 3);
  if (Number.isNaN(first.getTime()) || Number.isNaN(last.getTime()) || first > last) {
    const err = new Error('Período inválido.'); err.status = 400; throw err;
  }
  return { inicio: isoDate(first), fim: isoDate(last) };
}

async function listar({ inicio, fim, tenant } = {}) {
  const range = normalizeRange(inicio, fim);
  const carteira = await financeiro.resumoCarteira(null, tenant);
  const cfgRes = await pool.query('SELECT * FROM financeiro_cliente_config');
  const configs = new Map(cfgRes.rows.map((r) => [Number(r.empresa_id), r]));
  const gravadosRes = await pool.query(
    `SELECT r.*, e.razao_social, e.nome_fantasia
       FROM financeiro_recebiveis r
       LEFT JOIN empresas e ON e.id = r.empresa_id
      WHERE r.vencimento BETWEEN $1 AND $2
      ORDER BY r.vencimento, r.id`,
    [range.inicio, range.fim]
  );
  const gravados = decryptSensitiveFieldsArray('empresas', gravadosRes.rows);
  const porChave = new Map(gravados.map((r) => [r.chave, r]));
  const titulos = [];
  const hoje = new Date();
  const inicioPadrao = dueDate(hoje.getFullYear(), hoje.getMonth(), 1);

  for (const empresa of carteira.empresas) {
    if (!empresa.temCps || !empresa.incluidoNaReceita) continue;
    const cfg = configs.get(Number(empresa.empresaId));
    if (cfg && cfg.ativo === false) continue;
    const dia = Number(cfg?.dia_vencimento || empresa.diaVencimento || 20);
    const valor = Number(cfg?.valor_mensal || empresa.valorMensal || 0);
    // Ao ativar o módulo, não inventa inadimplência retroativa para toda a carteira.
    // Histórico anterior só aparece quando já foi persistido ou configurado explicitamente.
    const inicioCobranca = isoDate(cfg?.inicio_mensalidade) || inicioPadrao;
    let cursor = new Date(`${range.inicio.slice(0, 7)}-01T12:00:00Z`);
    const end = new Date(`${range.fim.slice(0, 7)}-01T12:00:00Z`);
    while (cursor <= end) {
      const vencimento = dueDate(cursor.getUTCFullYear(), cursor.getUTCMonth(), dia);
      if (vencimento >= range.inicio && vencimento <= range.fim && vencimento >= inicioCobranca) {
        const comp = `${vencimento.slice(0, 7)}-01`;
        const chave = `mensalidade:${empresa.empresaId}:${vencimento.slice(0, 7)}`;
        const salvo = porChave.get(chave);
        titulos.push({
          id: salvo?.id || null,
          chave,
          empresaId: empresa.empresaId,
          empresa: empresa.nomeFantasia || empresa.razaoSocial,
          tipo: 'mensalidade',
          competencia: comp,
          vencimento,
          descricao: salvo?.descricao || `Honorários mensais · ${vencimento.slice(0, 7)}`,
          valor: Number(salvo?.valor || valor),
          status: salvo?.status || 'aberto',
          pagoEm: isoDate(salvo?.pago_em),
          valorPago: salvo?.valor_pago == null ? null : Number(salvo.valor_pago),
          origem: salvo?.origem || 'cps',
        });
        porChave.delete(chave);
      }
      cursor = addMonths(cursor, 1);
    }
  }

  for (const r of porChave.values()) {
    titulos.push({
      id: r.id,
      chave: r.chave,
      empresaId: r.empresa_id == null ? null : Number(r.empresa_id),
      empresa: r.cliente_nome || r.nome_fantasia || r.razao_social || 'Avulso',
      semCliente: r.empresa_id == null,
      tipo: r.tipo,
      competencia: isoDate(r.competencia),
      vencimento: isoDate(r.vencimento),
      descricao: r.descricao,
      valor: Number(r.valor),
      status: r.status,
      pagoEm: isoDate(r.pago_em),
      valorPago: r.valor_pago == null ? null : Number(r.valor_pago),
      origem: r.origem,
    });
  }

  titulos.sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.empresa.localeCompare(b.empresa));
  const hojeIso = isoDate(new Date());
  const kpis = titulos.reduce((acc, t) => {
    if (t.status === 'pago') acc.recebido += t.valorPago ?? t.valor;
    if (t.status === 'aberto') {
      acc.emAberto += t.valor;
      if (t.vencimento < hojeIso) acc.vencido += t.valor;
    }
    return acc;
  }, { emAberto: 0, vencido: 0, recebido: 0, quantidade: titulos.length });
  const configsOut = cfgRes.rows.map((c) => ({
    empresaId: Number(c.empresa_id),
    inicioMensalidade: isoDate(c.inicio_mensalidade),
    valorMensal: c.valor_mensal == null ? null : Number(c.valor_mensal),
    diaVencimento: c.dia_vencimento == null ? null : Number(c.dia_vencimento),
    ativo: c.ativo !== false,
  }));
  return { periodo: range, kpis, titulos, configs: configsOut };
}

async function atualizarStatus(chave, body = {}) {
  const status = ['aberto', 'pago', 'cancelado'].includes(body.status) ? body.status : null;
  if (!status) { const err = new Error('Status inválido.'); err.status = 400; throw err; }
  const [tipo, empresaIdRaw, competenciaRaw] = String(chave).split(':');
  let base = null;
  if (tipo === 'mensalidade') {
    const empresaId = Number(empresaIdRaw);
    const resumo = await financeiro.resumoCarteira(null, body.tenant);
    const empresa = resumo.empresas.find((e) => e.empresaId === empresaId && e.temCps);
    if (!empresa || !/^\d{4}-\d{2}$/.test(competenciaRaw || '')) {
      const err = new Error('Título recorrente não encontrado.'); err.status = 404; throw err;
    }
    const cfg = await pool.query('SELECT * FROM financeiro_cliente_config WHERE empresa_id = $1', [empresaId]);
    const dia = Number(cfg.rows[0]?.dia_vencimento || empresa.diaVencimento || 20);
    const [year, month] = competenciaRaw.split('-').map(Number);
    base = {
      empresaId,
      tipo: 'mensalidade',
      competencia: `${competenciaRaw}-01`,
      vencimento: dueDate(year, month - 1, dia),
      descricao: `Honorários mensais · ${competenciaRaw}`,
      valor: Number(cfg.rows[0]?.valor_mensal || empresa.valorMensal),
      origem: 'cps',
    };
  } else {
    const existing = await pool.query('SELECT * FROM financeiro_recebiveis WHERE chave = $1', [chave]);
    if (!existing.rows[0]) { const err = new Error('Título não encontrado.'); err.status = 404; throw err; }
    const r = existing.rows[0];
    base = { empresaId: r.empresa_id, tipo: r.tipo, competencia: r.competencia, vencimento: r.vencimento, descricao: r.descricao, valor: r.valor, origem: r.origem };
  }
  const pagoEm = status === 'pago' ? (body.pagoEm || isoDate(new Date())) : null;
  const valorPago = status === 'pago' ? Number(body.valorPago || base.valor) : null;
  const result = await pool.query(
    `INSERT INTO financeiro_recebiveis
       (empresa_id, chave, tipo, competencia, vencimento, descricao, valor, status, pago_em, valor_pago, origem)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (chave) DO UPDATE SET status=EXCLUDED.status, pago_em=EXCLUDED.pago_em,
       valor_pago=EXCLUDED.valor_pago, atualizado_em=NOW()
     RETURNING *`,
    [base.empresaId, chave, base.tipo, base.competencia, base.vencimento, base.descricao, base.valor, status, pagoEm, valorPago, base.origem]
  );
  return result.rows[0];
}

async function salvarConfig(empresaId, body = {}) {
  const dia = body.diaVencimento == null ? null : Number(body.diaVencimento);
  const valor = body.valorMensal == null || body.valorMensal === '' ? null : Number(body.valorMensal);
  if (dia != null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) { const err = new Error('Dia de vencimento inválido.'); err.status = 400; throw err; }
  if (valor != null && (!Number.isFinite(valor) || valor <= 0)) { const err = new Error('Valor mensal inválido.'); err.status = 400; throw err; }
  const result = await pool.query(
    `INSERT INTO financeiro_cliente_config (empresa_id, inicio_mensalidade, valor_mensal, dia_vencimento, ativo)
     VALUES ($1,$2,$3,$4,COALESCE($5,TRUE))
     ON CONFLICT (empresa_id) DO UPDATE SET inicio_mensalidade=EXCLUDED.inicio_mensalidade,
       valor_mensal=EXCLUDED.valor_mensal, dia_vencimento=EXCLUDED.dia_vencimento,
       ativo=EXCLUDED.ativo, atualizado_em=NOW()
     RETURNING *`,
    [Number(empresaId), body.inicioMensalidade || null, valor, dia, body.ativo]
  );
  return result.rows[0];
}

/**
 * Título avulso (implementação, venda, serviço extra…).
 * Cliente da carteira é opcional: sem `empresaId`, vale o nome livre (`clienteNome`).
 * `jaRecebido` grava o título como pago na data informada (ex.: venda já recebida no Pix).
 */
async function criarTitulo(body = {}) {
  const falha = (status, msg) => { const err = new Error(msg); err.status = status; return err; };
  const empresaId = body.empresaId == null || body.empresaId === '' ? null : Number(body.empresaId);
  if (empresaId != null && (!Number.isInteger(empresaId) || empresaId <= 0)) throw falha(400, 'Cliente inválido.');
  const clienteNome = String(body.clienteNome || '').trim().slice(0, 120) || null;
  const tipo = ['implementacao', 'outro'].includes(body.tipo) ? body.tipo : null;
  if (!tipo) throw falha(400, 'Tipo inválido.');
  const vencimento = isoDate(body.vencimento);
  if (!vencimento) throw falha(400, 'Informe a data.');
  const descricao = String(body.descricao || '').trim();
  if (!descricao || descricao.length > 160) throw falha(400, 'Informe a descrição (até 160 caracteres).');
  const valor = Math.round(Number(body.valor) * 100) / 100;
  if (!Number.isFinite(valor) || valor <= 0) throw falha(400, 'Valor inválido.');
  if (empresaId != null) {
    const existe = await pool.query('SELECT id FROM empresas WHERE id = $1', [empresaId]);
    if (!existe.rows[0]) throw falha(404, 'Cliente não encontrado.');
  }
  const parcelas = body.parcelas == null || body.parcelas === '' ? 1 : Number(body.parcelas);
  if (!Number.isInteger(parcelas) || parcelas < 1 || parcelas > 120) throw falha(400, 'Parcelas: de 1 a 120.');
  const jaRecebido = body.jaRecebido === true;
  const pagoEm = jaRecebido ? (isoDate(body.recebidoEm) || vencimento) : null;
  const grupo = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [ano, mes, dia] = vencimento.split('-').map(Number);
  const criados = [];
  // Parcelado: um título por mês, mesmo dia (ajustado ao fim do mês). "Já recebido" vale só para a 1ª.
  for (let k = 0; k < parcelas; k += 1) {
    const base = new Date(Date.UTC(ano, mes - 1 + k, 1));
    const venc = dueDate(base.getUTCFullYear(), base.getUTCMonth(), dia);
    const desc = parcelas > 1 ? `${descricao} · parcela ${k + 1} de ${parcelas}` : descricao;
    const pago = jaRecebido && k === 0;
    const r = await pool.query(
      `INSERT INTO financeiro_recebiveis
         (empresa_id, cliente_nome, chave, tipo, vencimento, descricao, valor, status, pago_em, valor_pago, origem)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'manual') RETURNING chave, status`,
      [empresaId, empresaId ? null : clienteNome, `manual:${empresaId ?? 'avulso'}:${grupo}:${k + 1}`, tipo, venc, desc, valor,
        pago ? 'pago' : 'aberto', pago ? pagoEm : null, pago ? valor : null]
    );
    criados.push(r.rows[0]);
  }
  return { chave: criados[0].chave, status: criados[0].status, titulos: criados };
}

/**
 * Exclui título lançado (implementação/avulso). Mensalidade vem do CPS: não se
 * exclui, cancela-se o mês — senão ela reapareceria na próxima leitura.
 */
async function excluirTitulo(chave) {
  if (String(chave).startsWith('mensalidade:')) {
    const err = new Error('Mensalidade vem do CPS: use Cancelar para tirar este mês.'); err.status = 400; throw err;
  }
  const r = await pool.query('DELETE FROM financeiro_recebiveis WHERE chave = $1 RETURNING chave', [chave]);
  if (!r.rows[0]) { const err = new Error('Título não encontrado.'); err.status = 404; throw err; }
  return { chave: r.rows[0].chave };
}

module.exports = { listar, atualizarStatus, salvarConfig, criarTitulo, excluirTitulo };
