/**
 * Integração fiscal Lucro Presumido → razão.
 * Apuração LP / MIT: um lançamento por imposto devido (PIS, COFINS, ISS, IRPJ, CSLL).
 */
const { pool } = require('../../../config/database');
const { isLucroPresumido } = require('../../../utils/regimeTributario');
const { assertEmpresa, competenciaParam, competenciaFromDate, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const {
  parseJsonField,
  ultimoDiaCompetencia,
  normalizarData,
  mapContas,
} = require('./integracao.helpers');

const ORIGENS_IMPOSTO_LP = {
  pis: 'apuracao_lp_pis',
  cofins: 'apuracao_lp_cofins',
  iss: 'apuracao_lp_iss',
  irpj: 'apuracao_lp_irpj',
  csll: 'apuracao_lp_csll',
};

function impostosFromMitJson(mitJson) {
  if (!mitJson?.Debitos) return null;
  const d = mitJson.Debitos;
  const sumGrupo = (grupo) => {
    const lista = d[grupo]?.ListaDebitos;
    if (!Array.isArray(lista)) return 0;
    return lista.reduce((s, item) => s + (Number(item.ValorDebito) || 0), 0);
  };
  const pis = round2(sumGrupo('PisPasep'));
  const cofins = round2(sumGrupo('Cofins'));
  const irpj = round2(sumGrupo('Irpj'));
  const csll = round2(sumGrupo('Csll'));
  return {
    pis: { valor: pis, devidoNoMes: pis > 0 },
    cofins: { valor: cofins, devidoNoMes: cofins > 0 },
    irpj: { valorTotal: irpj, devidoNoMes: irpj > 0 },
    csll: { valor: csll, devidoNoMes: csll > 0 },
    // MIT federal não comprova ausência de ISS municipal.
  };
}

function resolverImpostosLp(row) {
  const resultado = parseJsonField(row.resultado, {});
  const imp = resultado.impostos || {};
  // Apuração salva, inclusive zero explícito, prevalece sobre MIT antigo.
  if (Object.keys(imp).length) {
    return { impostos: imp, fonte: 'apuracao' };
  }
  const mitJson = parseJsonField(row.mit_json, null);
  const fromMit = impostosFromMitJson(mitJson);
  if (fromMit) {
    return { impostos: fromMit, fonte: 'mit_json' };
  }
  return { impostos: imp, fonte: 'apuracao' };
}

function resumoImpostosLp(impostos, competencia = null) {
  if (!impostos) return [];
  const itens = [];
  const push = (chave, nome, imp, usarTotal = false) => {
    if (competencia && ['irpj', 'csll'].includes(chave)
      && Number(String(competencia).slice(-2)) % 3 !== 0) return;
    if (!imp?.devidoNoMes) return;
    const v = round2(usarTotal ? (imp.valorTotal ?? imp.valor ?? 0) : (imp.valor ?? imp.valorTotal ?? 0));
    if (v <= 0) return;
    itens.push({ imposto: nome, valor: v, origem: ORIGENS_IMPOSTO_LP[chave] });
  };
  push('pis', 'PIS', impostos.pis);
  push('cofins', 'COFINS', impostos.cofins);
  push('iss', 'ISS', impostos.iss);
  push('irpj', 'IRPJ', impostos.irpj, true);
  push('csll', 'CSLL', impostos.csll);
  return itens;
}

async function buscarApuracaoLp(empresaId, comp) {
  const r = await pool.query(
    `SELECT * FROM empresa_apuracao_lp WHERE empresa_id = $1 AND competencia = $2`,
    [empresaId, comp]
  );
  return r.rows[0] || null;
}

function competenciaApuracaoLp(row, compFallback) {
  const c = String(row?.competencia || compFallback || '').replace(/\D/g, '').slice(0, 6);
  return c.length === 6 ? c : compFallback;
}

function dataApuracaoLp(row, compFallback) {
  const comp = competenciaApuracaoLp(row, compFallback);
  const candidatos = [row?.transmitido_em, row?.fechado_em].filter(Boolean);
  for (const cand of candidatos) {
    const data = normalizarData(cand, comp);
    if (competenciaFromDate(data) === comp) return data;
  }
  return ultimoDiaCompetencia(comp);
}

async function importarMit(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  if (!isLucroPresumido(empresa.regime_tributario)) {
    return { ignorado: true, motivo: 'Empresa não é Lucro Presumido — use integração DAS.' };
  }

  const comp = competenciaParam(ano, mes);
  if (!comp) throw new Error('Ano e mês válidos são obrigatórios para integrar a apuração.');
  const row = await buscarApuracaoLp(empresaId, comp);
  if (!row) {
    return { gerados: 0, motivo: 'Apuração LP não encontrada — execute a apuração no módulo fiscal.' };
  }

  const compApur = competenciaApuracaoLp(row, comp);
  const { impostos, fonte } = resolverImpostosLp(row);
  const itens = [
    { key: 'pis', nome: 'PIS', imp: impostos.pis, deb: 'deducaoPis', cred: 'pisCofinsRecolher', usarTotal: false },
    { key: 'cofins', nome: 'COFINS', imp: impostos.cofins, deb: 'deducaoCofins', cred: 'pisCofinsRecolher', usarTotal: false },
    { key: 'iss', nome: 'ISS', imp: impostos.iss, deb: 'deducaoIss', cred: 'issRecolher', usarTotal: false },
    { key: 'irpj', nome: 'IRPJ', imp: impostos.irpj, deb: 'provisaoIrpj', cred: 'irpjLpRecolher', usarTotal: true },
    { key: 'csll', nome: 'CSLL', imp: impostos.csll, deb: 'provisaoCsll', cred: 'csllRecolher', usarTotal: false },
  ];

  const client = await pool.connect();
  const detalhes = [];
  let gerados = 0;
  let ignorados = 0;
  let substituidos = 0;
  let estornados = 0;
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1::integer, hashtext($2))', [empresaId, `ctb-lp-${compApur}`]);
    // Só migra origens fiscais conhecidas. Receita, pagamentos e lançamentos manuais
    // não entram nesta seleção. A nota deve pertencer à mesma empresa/competência.
    const legados = await client.query(
      `SELECT l.id, l.origem, l.origem_id FROM lancamento l
       WHERE l.empresa_id = $1 AND l.status <> 'estornado' AND (
         (l.origem = 'apuracao_lp' AND l.origem_id = $2) OR
         (l.origem = ANY($4::text[]) AND l.competencia = $3 AND EXISTS (
           SELECT 1 FROM empresa_faturamento_notas n
           WHERE n.empresa_id = $1 AND n.id::text = l.origem_id AND n.competencia = $3
         ))) ORDER BY l.id FOR UPDATE`,
      [empresaId, row.id, compApur, ['faturamento_pis', 'faturamento_cofins', 'faturamento_iss']]
    );
    for (const legado of legados.rows) {
      const chaves = legado.origem === 'apuracao_lp' ? Object.keys(ORIGENS_IMPOSTO_LP) : [legado.origem.replace('faturamento_', '')];
      if (chaves.some((chave) => !impostos[chave] || typeof impostos[chave].devidoNoMes !== 'boolean')) {
        throw new Error('Apuração incompleta para substituir impostos legados. Revise a apuração no módulo fiscal.');
      }
      if (await lancamentoService.removerIntegracao(client, empresaId, legado.origem, legado.origem_id, userId)) estornados += 1;
    }
    const contas = await mapContas(empresaId, client);
    const dataLanc = dataApuracaoLp(row, comp);

    for (const item of itens) {
      if (!item.imp || typeof item.imp.devidoNoMes !== 'boolean') continue;
      const trimestralForaDoFechamento = ['irpj', 'csll'].includes(item.key) && Number(compApur.slice(-2)) % 3 !== 0;
      if (trimestralForaDoFechamento && item.imp.devidoNoMes) {
        throw new Error(`${item.nome} marcado como devido fora do fechamento trimestral. Revise a apuração fiscal ${compApur}.`);
      }
      const valorFonte = item.usarTotal
        ? (item.imp.valorTotal ?? item.imp.valor)
        : (item.imp.valor ?? item.imp.valorTotal);
      if (item.imp.devidoNoMes && (valorFonte == null || valorFonte === '')) {
        throw new Error(`Valor de ${item.nome} ausente na apuração fiscal.`);
      }
      const v = round2(valorFonte ?? 0);
      if (!Number.isFinite(v) || v < 0) throw new Error(`Valor inválido de ${item.nome} na apuração fiscal.`);
      const origem = ORIGENS_IMPOSTO_LP[item.key];
      const duplicados = await client.query(
        `SELECT id FROM lancamento WHERE empresa_id = $1 AND origem = $2
           AND origem_id = $3 AND status <> 'estornado' ORDER BY id FOR UPDATE`,
        [empresaId, origem, row.id]
      );
      // Duplicidades antigas da identidade exata não podem sobreviver à revalidação.
      // Reverte todas e repõe uma única versão; outras identidades ficam intactas.
      if (duplicados.rows.length > 1) {
        for (const _duplicado of duplicados.rows) {
          if (await lancamentoService.removerIntegracao(client, empresaId, origem, row.id, userId)) estornados += 1;
        }
      }
      if (!item.imp.devidoNoMes || v <= 0) {
        if (await lancamentoService.removerIntegracao(client, empresaId, origem, row.id, userId)) estornados += 1;
        continue;
      }
      const resultado = await lancamentoService.sincronizarIntegracao(client, {
        empresaId,
        userId,
        data: dataLanc,
        historico: `Provisão ${item.nome} — ${compApur}`,
        documento: row.protocolo_mit,
        origem,
        origemId: row.id,
        partidas: [
          { contaId: contas[item.deb], debito: v, credito: 0 },
          { contaId: contas[item.cred], debito: 0, credito: v },
        ],
      });
      if (resultado.criado) gerados += 1;
      else if (resultado.atualizado) substituidos += 1;
      else ignorados += 1;
      detalhes.push({ imposto: item.nome, valor: v, ignorado: !resultado.criado && !resultado.atualizado, atualizado: resultado.atualizado });
    }

    await client.query('COMMIT');
    if (!gerados && !ignorados && !substituidos && !estornados) {
      return { gerados: 0, motivo: 'Nenhum imposto devido no mês (apuração/MIT).' };
    }
    return {
      gerados,
      ignorados,
      substituidos,
      estornados,
      competencia: compApur,
      fonte,
      detalhes,
      totalDevido: detalhes.filter((d) => !d.ignorado).reduce((s, d) => s + d.valor, 0),
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  importarMit,
  resolverImpostosLp,
  resumoImpostosLp,
};
