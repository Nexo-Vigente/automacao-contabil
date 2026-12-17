'use strict';

const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const planoContasService = require('./plano-contas.service');
const lancamentoService = require('./lancamento.service');
const { assertEmpresa, competenciaParam, round2 } = require('./contabilidade.helpers');
const { ultimoDiaCompetencia } = require('./integracao/integracao.helpers');
const { SPED_REF } = require('./sped-referencial.constants');
const cpsService = require('../cps/cps.service');

const ORIGEM = 'despesa_fixa';
const ORIGEM_HONORARIOS = 'honorarios_contabeis';
const CHAVE_CPS = 'cps_honorarios';
const REFERENCIAIS_DESPESA = new Set([
  SPED_REF.DESP_SERVICOS_PJ,
  SPED_REF.DESP_ALUGUEL,
  SPED_REF.DESP_CONSUMO,
  SPED_REF.DESP_ADMIN_OUTRAS,
]);

function numeroMonetario(valor) {
  if (typeof valor === 'number') return Number.isFinite(valor) ? round2(valor) : 0;
  const texto = String(valor ?? '').trim().replace(/\s/g, '');
  if (!texto) return 0;
  const normalizado = texto.includes(',')
    ? texto.replace(/\./g, '').replace(',', '.')
    : texto;
  const numero = Number(normalizado);
  return Number.isFinite(numero) ? round2(numero) : 0;
}

function competenciaNormalizada(valor) {
  const texto = String(valor || '').trim();
  const match = texto.match(/^(\d{4})-?(0[1-9]|1[0-2])/);
  return match ? `${match[1]}${match[2]}` : null;
}

function valorEscalonado(draft, competencia) {
  const faixas = draft?.valorEscalonado || draft?.valor_escalonado;
  if (!Array.isArray(faixas)) return 0;
  for (const faixa of faixas) {
    const desde = competenciaNormalizada(faixa?.desde) || '000001';
    const ate = competenciaNormalizada(faixa?.ate) || '999912';
    if (competencia >= desde && competencia <= ate) {
      const valor = numeroMonetario(faixa?.valor);
      if (valor > 0) return valor;
    }
  }
  return 0;
}

function resolverHonorariosCps(snapshot, competencia) {
  const draft = snapshot?.draft;
  if (!draft || typeof draft !== 'object') {
    return { disponivel: false, motivo: 'CPS sem configuração estruturada de honorários.' };
  }
  const inicio = competenciaNormalizada(draft.dataInicioVigencia || draft.data_inicio_vigencia);
  if (inicio && competencia < inicio) {
    return { disponivel: false, motivo: `CPS vigente a partir de ${inicio.slice(4, 6)}/${inicio.slice(0, 4)}.` };
  }

  let valor = valorEscalonado(draft, competencia);
  if (!valor) valor = numeroMonetario(draft.contadorValor);
  if (!valor) valor = numeroMonetario(draft.valorCustom);
  if (!valor) valor = numeroMonetario(draft.valor_mensal || draft.valorMensal);
  if (!valor && draft.planId) {
    try {
      valor = numeroMonetario(cpsService.resolvePlanForContract(draft.planId, {
        valor_mensal: draft.valorCustom,
        funcionarios_max: draft.funcionariosCustom,
        quantidade_funcionarios_folha: draft.qtdFuncionarios,
      })?.valor);
    } catch (_) { /* CPS antigo/incompleto: a tela informa a pendência. */ }
  }
  return valor > 0
    ? { disponivel: true, valor, vencimentoDia: Number(draft.diaVencimentoHonorarios || 20) || 20 }
    : { disponivel: false, motivo: 'Valor mensal não configurado no CPS.' };
}

function itemOrigemId(chave, competencia) {
  return chave === CHAVE_CPS ? competencia : `${chave}:${competencia}`;
}

async function contasDaDespesa(empresaId, nome, chave, referencialDespesa, client) {
  const slugBase = String(chave).replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
  const slugDespesa = chave === CHAVE_CPS ? 'desp:honorarios-contabeis' : `despesa-fixa:${slugBase}:despesa`;
  const slugPagar = chave === CHAVE_CPS ? 'passivo:honorarios-contabeis' : `despesa-fixa:${slugBase}:pagar`;
  const [despesa, pagar] = await Promise.all([
    planoContasService.ensureContaDespesa(empresaId, {
      referencialCodigo: referencialDespesa,
      nome,
      slug: slugDespesa,
    }, client),
    planoContasService.resolveContaPorReferencial(empresaId, SPED_REF.FORNECEDORES, {
      descricao: `${nome} a pagar`,
      slug: slugPagar,
      client,
    }),
  ]);
  return { despesa, pagar };
}

async function itemCps(snapshot, competencia) {
  const resolvido = resolverHonorariosCps(snapshot, competencia);
  return {
    chave: CHAVE_CPS,
    fonte: 'cps',
    origem: ORIGEM_HONORARIOS,
    nome: 'Honorários contábeis — CPS',
    competencia,
    valor: resolvido.valor || 0,
    configurado: !!resolvido.disponivel,
    motivo: resolvido.motivo || null,
    vencimentoDia: resolvido.vencimentoDia || null,
    referencialDespesa: SPED_REF.DESP_SERVICOS_PJ,
  };
}

async function itensManuais(empresaId, competencia) {
  const rows = await pool.query(
    `SELECT id, nome, valor, referencial_despesa, inicio_competencia, fim_competencia, dia_vencimento
       FROM contabilidade_despesa_fixa
      WHERE empresa_id=$1 AND ativo=true
        AND inicio_competencia <= $2
        AND (fim_competencia IS NULL OR fim_competencia >= $2)
      ORDER BY nome, id`,
    [empresaId, competencia]
  );
  return rows.rows.map((row) => ({
    chave: `cadastro_${row.id}`,
    cadastroId: Number(row.id),
    fonte: 'cadastro',
    origem: ORIGEM,
    nome: row.nome,
    competencia,
    valor: Number(row.valor || 0),
    configurado: Number(row.valor || 0) > 0,
    vencimentoDia: row.dia_vencimento == null ? null : Number(row.dia_vencimento),
    referencialDespesa: row.referencial_despesa,
  }));
}

async function listarCompetencia(empresaId, competencia, snapshot) {
  const itens = [await itemCps(snapshot, competencia), ...(await itensManuais(empresaId, competencia))];
  const lancados = await pool.query(
    `SELECT origem, origem_id FROM lancamento
      WHERE empresa_id=$1 AND origem = ANY($2::text[]) AND competencia=$3
        AND COALESCE(status, 'ativo') <> 'estornado'`,
    [empresaId, [ORIGEM, ORIGEM_HONORARIOS], competencia]
  );
  const origens = new Set(lancados.rows.map((row) => `${row.origem}:${row.origem_id}`));
  return itens.map((item) => ({
    ...item,
    origemId: itemOrigemId(item.chave, competencia),
    lancado: origens.has(`${item.origem}:${itemOrigemId(item.chave, competencia)}`),
  }));
}

function resumir(itens) {
  return {
    itens,
    documentos: itens.filter((item) => item.configurado).length,
    valor: round2(itens.reduce((soma, item) => soma + (item.configurado ? Number(item.valor || 0) : 0), 0)),
    lancados: itens.filter((item) => item.configurado && item.lancado).length,
  };
}

async function status(userId, empresaId, ano, mes) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const competencia = competenciaParam(ano, mes);
  const mensal = resumir(await listarCompetencia(empresaId, competencia, empresa.cps_snapshot));
  const porMes = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    listarCompetencia(empresaId, `${ano}${String(i + 1).padStart(2, '0')}`, empresa.cps_snapshot)));
  const todos = porMes.flat();
  const configurados = todos.filter((item) => item.configurado);
  const pendenciasUnicas = todos.filter((item, indice, lista) => !item.configurado
    && lista.findIndex((outro) => outro.chave === item.chave && !outro.configurado) === indice);
  return { mensal, anual: resumir([...configurados, ...pendenciasUnicas]) };
}

async function cadastrar(userId, empresaId, dados = {}) {
  if (!(await assertEmpresa(userId, empresaId))) return null;
  const nome = String(dados.nome || '').trim();
  const valor = numeroMonetario(dados.valor);
  const inicio = competenciaNormalizada(dados.inicioCompetencia);
  const fim = dados.fimCompetencia ? competenciaNormalizada(dados.fimCompetencia) : null;
  const dia = dados.diaVencimento == null || dados.diaVencimento === '' ? null : Number(dados.diaVencimento);
  const referencialDespesa = REFERENCIAIS_DESPESA.has(String(dados.referencialDespesa || ''))
    ? String(dados.referencialDespesa)
    : SPED_REF.DESP_ADMIN_OUTRAS;
  if (nome.length < 3 || nome.length > 120) throw Object.assign(new Error('Informe um nome entre 3 e 120 caracteres.'), { status: 400 });
  if (!(valor > 0)) throw Object.assign(new Error('Informe um valor mensal maior que zero.'), { status: 400 });
  if (!inicio) throw Object.assign(new Error('Informe a competência inicial.'), { status: 400 });
  if (fim && fim < inicio) throw Object.assign(new Error('A competência final não pode ser anterior à inicial.'), { status: 400 });
  if (dia != null && (!Number.isInteger(dia) || dia < 1 || dia > 31)) throw Object.assign(new Error('Dia de vencimento deve estar entre 1 e 31.'), { status: 400 });
  const result = await pool.query(
    `INSERT INTO contabilidade_despesa_fixa
      (empresa_id, nome, valor, referencial_despesa, inicio_competencia, fim_competencia, dia_vencimento, criado_por)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
    [empresaId, nome, valor, referencialDespesa, inicio, fim, dia, userId || null]
  );
  return result.rows[0];
}

async function provisionar(userId, empresaId, ano, mes, chave) {
  if (!(await assertEmpresa(userId, empresaId))) return null;
  const competencia = competenciaParam(ano, mes);
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  const itens = await listarCompetencia(empresaId, competencia, empresa?.cps_snapshot);
  const item = itens.find((atual) => atual.chave === chave);
  if (!item) throw Object.assign(new Error('Despesa fixa não encontrada nesta competência.'), { status: 404 });
  if (!item.configurado || !(item.valor > 0)) throw Object.assign(new Error(item.motivo || 'Despesa fixa sem valor configurado.'), { status: 422 });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sync = await provisionarItemNoClient(client, { userId, empresaId, competencia, item });
    await client.query('COMMIT');
    return { competencia, chave, valor: item.valor, criado: sync.criado, atualizado: sync.atualizado };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function provisionarItemNoClient(client, { userId, empresaId, competencia, item }) {
  const contas = await contasDaDespesa(
    empresaId,
    item.nome.replace(/ — CPS$/, ''),
    item.chave,
    item.referencialDespesa || SPED_REF.DESP_ADMIN_OUTRAS,
    client
  );
  return lancamentoService.sincronizarIntegracao(client, {
    empresaId,
    userId,
    data: ultimoDiaCompetencia(competencia),
    historico: `${item.nome} — competência ${competencia.slice(4, 6)}/${competencia.slice(0, 4)}`,
    documento: item.fonte === 'cps' ? 'CPS' : null,
    origem: item.origem,
    origemId: itemOrigemId(item.chave, competencia),
    partidas: [
      { contaId: contas.despesa.id, debito: item.valor, credito: 0 },
      { contaId: contas.pagar.id, debito: 0, credito: item.valor },
    ],
  });
}

module.exports = {
  ORIGEM,
  ORIGEM_HONORARIOS,
  CHAVE_CPS,
  numeroMonetario,
  competenciaNormalizada,
  resolverHonorariosCps,
  status,
  cadastrar,
  provisionar,
  provisionarItemNoClient,
};
