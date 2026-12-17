/**
 * Leitura de banco do documento 3.001 — empresa, competência e notas.
 *
 * Só lê. Não calcula imposto, não decide enquadramento, não consulta a base
 * `auditoria_fiscal/V3/`: isso é do `motor-v3/`. Quem junta os dois é o
 * `contexto.js`.
 *
 * **O pool vem de fora, sempre.** Este módulo nunca procura banco: recebe o
 * pool do tenant já resolvido (`req.db.tenant`) e falha se não vier. Num SaaS
 * multi-tenant, módulo que escolhe banco sozinho é vazamento esperando data.
 *
 * Isolamento: nada de `documento-v2/` nem dos `*-leve-v2.js`. Do resto da
 * plataforma entram só duas coisas, ambas infraestrutura e não desenho de
 * documento: o leitor de empresas (que já faz o recorte por carteira e
 * decifra os campos sensíveis) e o decifrador das notas.
 */
'use strict';

const empresasService = require('../../../services/empresas.service');
const cnaeAnexoSimples = require('../../../services/cnae-anexo-simples.service');

function exigirPool(dbPool) {
  if (!dbPool || typeof dbPool.query !== 'function') {
    throw new Error('DOCUMENTO_V3_DADOS_POOL_AUSENTE');
  }
  return dbPool;
}

function exigirEmpresaId(empresaId) {
  const id = Number(empresaId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('DOCUMENTO_V3_DADOS_EMPRESA_ID_INVALIDO');
  return id;
}

function digitos(v) {
  return String(v == null ? '' : v).replace(/\D/g, '');
}

/** CNAEs são cadastro; não inferem tratamento tributário. */
function atividadesCadastrais(emp) {
  const out = [];
  const vistos = new Set();
  const incluir = (codigo, descricao, principal) => {
    const cod = digitos(codigo).slice(0, 7);
    if (!cod || vistos.has(cod)) return;
    vistos.add(cod);
    // Gate obrigatório: só ficha individualmente revisada entra no documento.
    // Os outros 1.075 CNAEs do arquivo-mestre não herdam a camada heurística.
    const ficha = cnaeAnexoSimples.obterAnalisePublica(cod);
    out.push(Object.freeze({
      codigo: cod,
      descricao: String(descricao || '').trim() || null,
      principal: !!principal,
      anexos: Object.freeze(ficha?.anexos || []),
      fator_r: !!ficha?.fator_r,
      fichaRevisada: ficha?.cobertura === 'ficha_revisada',
    }));
  };
  incluir(emp?.cnae_fiscal || emp?.cnae_principal, emp?.cnae_fiscal_descricao, true);
  const secundarios = Array.isArray(emp?.cnaes_secundarios) ? emp.cnaes_secundarios : [];
  for (const item of secundarios) {
    if (item == null) continue;
    if (typeof item === 'string' || typeof item === 'number') incluir(item, null, false);
    else incluir(
      item.codigo || item.cnae || item.code,
      item.descricao || item.descricao_cnae || item.nome || item.texto,
      false
    );
  }
  return Object.freeze(out);
}

/** Só o Anexo confirmado no cadastro; nunca sugestão automática por CNAE. */
function anexosCadastrais(emp) {
  const permitidos = new Set(['I', 'II', 'III', 'IV', 'V']);
  const ordem = ['I', 'II', 'III', 'IV', 'V'];
  const origem = Array.isArray(emp?.anexos_simples_efetivos)
    ? emp.anexos_simples_efetivos
    : Array.isArray(emp?.anexos_simples_manual) ? emp.anexos_simples_manual : [];
  return Object.freeze([...new Set(origem
    .map((a) => String(a || '').replace(/ANEXO\s*/i, '').trim().toUpperCase())
    .filter((a) => permitidos.has(a)))]
    .sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b)));
}

/** Normaliza para AAAAMM. Devolve null quando não é competência. */
function normalizarCompetencia(valor) {
  const so = String(valor == null ? '' : valor).replace(/\D/g, '');
  return /^\d{6}$/.test(so) ? so : null;
}

/** As 12 competências anteriores ao PA, da mais antiga à mais nova (RBT12 do PGDAS). */
function janelaRbt12(competenciaFim) {
  const fim = normalizarCompetencia(competenciaFim);
  if (!fim) throw new Error('DOCUMENTO_V3_DADOS_COMPETENCIA_INVALIDA');
  const ano = Number(fim.slice(0, 4));
  const mes = Number(fim.slice(4, 6));
  if (mes < 1 || mes > 12) throw new Error('DOCUMENTO_V3_DADOS_COMPETENCIA_INVALIDA');
  const janela = [];
  for (let i = 12; i >= 1; i -= 1) {
    const d = new Date(Date.UTC(ano, mes - 1 - i, 1));
    janela.push(`${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return janela;
}

/** Notas de saída que contam como receita. Entrada, contábil e cancelada ficam fora. */
const FILTRO_RECEITA = `
  empresa_id = $1
  AND situacao IS DISTINCT FROM 'cancelada'
  AND COALESCE(apenas_contabil, false) = false
  AND COALESCE(impacta_faturamento, COALESCE(sentido, 'emitida') = 'emitida') = true
`;

/**
 * Última competência com receita, ou a solicitada quando ela vier.
 * Sem receita, usa a última competência documental apenas como data de referência.
 * Se a empresa ainda não tem documento algum, usa o mês corrente. Isso não cria
 * faturamento: a camada fiscal continuará vazia e a simulação ficará indisponível.
 */
async function resolverCompetencia({ dbPool, empresaId, solicitada = null } = {}) {
  const db = exigirPool(dbPool);
  const id = exigirEmpresaId(empresaId);
  const pedida = normalizarCompetencia(solicitada);
  if (pedida) return pedida;
  const r = await db.query(
    `SELECT competencia FROM empresa_faturamento_notas
      WHERE ${FILTRO_RECEITA}
        AND COALESCE(valor_receita, valor_servico, 0) > 0
      ORDER BY competencia DESC LIMIT 1`,
    [id]
  );
  const achada = normalizarCompetencia(r.rows?.[0]?.competencia);
  if (achada) return achada;
  const documental = await db.query(
    `SELECT competencia FROM empresa_faturamento_notas
      WHERE empresa_id = $1 AND competencia ~ '^20[0-9]{4}$'
      ORDER BY competencia DESC LIMIT 1`,
    [id]
  );
  const referenciaDocumental = normalizarCompetencia(documental.rows?.[0]?.competencia);
  if (referenciaDocumental) return referenciaDocumental;
  const hoje = new Date();
  return `${hoje.getFullYear()}${String(hoje.getMonth() + 1).padStart(2, '0')}`;
}

/** Competências com receita dentro da janela, da mais nova para a mais antiga (para o seletor de mês). */
async function listarCompetenciasComReceita({ dbPool, empresaId, janela } = {}) {
  const db = exigirPool(dbPool);
  const id = exigirEmpresaId(empresaId);
  const comps = (janela || []).map(normalizarCompetencia).filter(Boolean);
  if (!comps.length) return [];
  const r = await db.query(
    `SELECT competencia FROM empresa_faturamento_notas
      WHERE ${FILTRO_RECEITA} AND competencia = ANY($2::text[])
      GROUP BY competencia ORDER BY competencia DESC`,
    [id, comps]
  );
  return (r.rows || []).map(({ competencia }) => {
    const c = String(competencia);
    return { competencia: c, label: `${c.slice(4, 6)}/${c.slice(0, 4)}` };
  });
}

/** Empresa do tenant. `null` quando não pertence à carteira — quem decide o erro é o chamador. */
async function buscarEmpresa({ dbPool, empresaId, userId = null } = {}) {
  const db = exigirPool(dbPool);
  const id = exigirEmpresaId(empresaId);
  const emp = await empresasService.buscarPorId(id, userId, { dbPool: db });
  if (!emp) return null;
  return Object.freeze({
    id,
    razao: emp.razao_social || emp.nome_fantasia || emp.nome || null,
    fantasia: emp.nome_fantasia || null,
    cnpj: emp.cnpj || null,
    municipio: emp.municipio || emp.cidade || null,
    uf: emp.uf || null,
    regime: emp.regime_tributario || null,
    pasta: emp.numero_pasta || emp.pasta || null,
    anexos: anexosCadastrais(emp),
    atividades: atividadesCadastrais(emp),
    /** Registro cru, para o contexto extrair o que mais precisar sem nova consulta. */
    raw: emp,
  });
}

/**
 * Porta única: devolve empresa e janela que o `contexto.js` consome.
 * Documento/item fiscal pertence à `camada-fiscal-v3`, inclusive para evitar
 * uma consulta de saída paralela com contrato diferente.
 * Empresa ausente ou período sem nota falham — o motor não deve receber
 * fotografia pela metade.
 */
async function carregar({ dbPool, empresaId, competenciaSolicitada = null, userId = null } = {}) {
  const db = exigirPool(dbPool);
  const id = exigirEmpresaId(empresaId);
  const competenciaFim = await resolverCompetencia({ dbPool: db, empresaId: id, solicitada: competenciaSolicitada });
  const janela = janelaRbt12(competenciaFim);
  const [empresa, meses] = await Promise.all([
    buscarEmpresa({ dbPool: db, empresaId: id, userId }),
    listarCompetenciasComReceita({ dbPool: db, empresaId: id,
      janela: [...janela, competenciaFim] }),
  ]);
  if (!empresa) throw new Error('DOCUMENTO_V3_DADOS_EMPRESA_AUSENTE');
  return Object.freeze({
    empresa,
    competenciaFim,
    competenciaInicio: janela[0],
    janela,
    meses,
  });
}

module.exports = {
  carregar,
  buscarEmpresa,
  resolverCompetencia,
  listarCompetenciasComReceita,
  janelaRbt12,
  normalizarCompetencia,
  atividadesCadastrais,
  anexosCadastrais,
};
