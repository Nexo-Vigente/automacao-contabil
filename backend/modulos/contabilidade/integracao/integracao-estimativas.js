/** Reconstruções gerenciais quando faltam PGDAS e folha oficiais. */
const { pool } = require('../../../config/database');
const { getTenantContext } = require('../../../nucleo/tenant/tenant-context');
const { TABELAS_SIMPLES } = require('../../../utils/tabelasSimplesNacional');
const { assertEmpresa, competenciaParam, round2 } = require('../contabilidade.helpers');
const lancamentoService = require('../lancamento.service');
const {
  ultimoDiaCompetencia,
  mapContas,
  notaDoBanco,
  partidasProvisaoDas,
  partidasProvisaoProlabore,
} = require('./integracao.helpers');
const {
  sqlNotasComFonte,
  selecionarCanonicas,
} = require('./integracao-fontes');

const SALARIO_MINIMO = {
  2021: Array(12).fill(1100),
  2022: Array(12).fill(1212),
  2023: [1302, 1302, 1302, 1302, 1320, 1320, 1320, 1320, 1320, 1320, 1320, 1320],
  2024: Array(12).fill(1412),
  2025: Array(12).fill(1518),
  2026: Array(12).fill(1621),
};

function salarioMinimo(ano, mes) {
  return SALARIO_MINIMO[Number(ano)]?.[Number(mes) - 1] || null;
}

function faixaSimples(anexo, rbt12) {
  const tabela = TABELAS_SIMPLES[`anexo_${anexo}`] || [];
  return tabela.find((f) => rbt12 >= f.RBT12_de && rbt12 <= f.RBT12_ate) || tabela[0] || null;
}

function calcularComponente(receita, rbt12, anexo) {
  const faixa = faixaSimples(anexo, rbt12);
  if (!faixa || receita <= 0) return { anexo, receita: round2(receita), das: 0 };
  const aliquotaEfetiva = rbt12 > 0
    ? (rbt12 * faixa.aliquota_nominal - faixa.parcela_a_deduzir) / rbt12
    : faixa.aliquota_nominal;
  return {
    anexo,
    receita: round2(receita),
    faixa: faixa.faixa,
    aliquotaNominal: faixa.aliquota_nominal,
    parcelaDeduzir: faixa.parcela_a_deduzir,
    aliquotaEfetiva,
    das: round2(receita * aliquotaEfetiva),
  };
}

function ehDocumentoSemeadoDemo(nota) {
  return /^DEMO-E-/i.test(String(nota?.chave_acesso || '').trim());
}

function fonteBaseEstimativa(nota, { permitirDemo = false } = {}) {
  if (['xml', 'sieg'].includes(nota?._fonte_importacao)) return nota._fonte_importacao;
  if (permitirDemo && ehDocumentoSemeadoDemo(nota)) return 'demo';
  return null;
}

function selecionarBaseEstimativaDas(notas, opcoes = {}) {
  const rastreadas = (notas || []).filter((nota) => (
    fonteBaseEstimativa(nota, opcoes)
    && String(nota.situacao || 'ativa').toLowerCase() === 'ativa'
  ));
  return selecionarCanonicas(rastreadas, rastreadas);
}

function construirMemoriaDas(notasOriginais, ano, mes, opcoes = {}) {
  const comp = competenciaParam(ano, mes);
  const inicio = new Date(Number(ano), Number(mes) - 13, 1);
  const inicioComp = `${inicio.getFullYear()}${String(inicio.getMonth() + 1).padStart(2, '0')}`;
  const notas = (notasOriginais || []).filter((row) => (
    row.competencia >= inicioComp && row.competencia <= comp
  ));
  // A estimativa fiscal tem uma base única XML + SIEG. Se o mesmo documento
  // entrou pelos dois canais, só a linha canônica participa do cálculo.
  const { selecionadas, duplicadas } = selecionarBaseEstimativaDas(notas, opcoes);
  const porMes = new Map();
  const porFonte = {
    xml: { documentos: 0, valor: 0 },
    sieg: { documentos: 0, valor: 0 },
    demo: { documentos: 0, valor: 0 },
  };
  for (const row of selecionadas) {
    if (!porMes.has(row.competencia)) porMes.set(row.competencia, { comercio: 0, servicos: 0 });
    const grupo = ['nfe', 'nfce', 'sat'].includes(String(row.origem).toLowerCase()) ? 'comercio' : 'servicos';
    const valorReceita = Number(row.valor_receita == null ? row.valor_servico : row.valor_receita) || 0;
    porMes.get(row.competencia)[grupo] += valorReceita;
    if (row.competencia === comp) {
      const fonte = fonteBaseEstimativa(row, opcoes);
      porFonte[fonte].documentos += 1;
      porFonte[fonte].valor = round2(porFonte[fonte].valor + valorReceita);
    }
  }
  let rbt12 = 0;
  let mesesComDado = 0;
  for (const [c, valores] of porMes.entries()) {
    if (c < comp) {
      rbt12 += valores.comercio + valores.servicos;
      if (valores.comercio + valores.servicos > 0) mesesComDado += 1;
    }
  }
  const atual = porMes.get(comp) || { comercio: 0, servicos: 0 };
  const componentes = [
    calcularComponente(atual.comercio, rbt12, 'I'),
    calcularComponente(atual.servicos, rbt12, 'III'),
  ].filter((x) => x.receita > 0);
  const competenciaPorId = new Map(notas.map((row) => [Number(row.id), row.competencia]));
  return {
    competencia: comp,
    rbt12: round2(rbt12),
    mesesComDado,
    confianca: mesesComDado >= 12 ? 'alta' : mesesComDado >= 6 ? 'media' : 'baixa',
    natureza: 'estimativa',
    fontesBase: ['xml', 'sieg', ...(porFonte.demo.documentos > 0 ? ['demo'] : [])],
    documentosConsiderados: porFonte.xml.documentos + porFonte.sieg.documentos + porFonte.demo.documentos,
    documentosBaseRbt12: selecionadas.length,
    duplicidadesContidas: duplicadas.filter((item) => (
      competenciaPorId.get(Number(item.notaId)) === comp
    )).length,
    duplicidadesBaseRbt12: duplicadas.length,
    porFonte,
    componentes,
    receita: round2(componentes.reduce((s, x) => s + x.receita, 0)),
    dasEstimado: round2(componentes.reduce((s, x) => s + x.das, 0)),
  };
}

async function memoriaDasEstimado(empresaId, ano, mes) {
  const comp = competenciaParam(ano, mes);
  const inicio = new Date(Number(ano), Number(mes) - 13, 1);
  const inicioComp = `${inicio.getFullYear()}${String(inicio.getMonth() + 1).padStart(2, '0')}`;
  const dados = await pool.query(
    sqlNotasComFonte({ periodoIntervalo: true }),
    [empresaId, inicioComp, comp, 'emitida']
  );
  const permitirDemo = getTenantContext()?.tenant?.ambiente_tipo === 'demo';
  return construirMemoriaDas(dados.rows.map(notaDoBanco), ano, mes, { permitirDemo });
}

async function memoriasDasEstimadoAno(empresaId, ano) {
  const inicioComp = `${Number(ano) - 1}01`;
  const fimComp = `${Number(ano)}12`;
  const dados = await pool.query(
    sqlNotasComFonte({ periodoIntervalo: true }),
    [empresaId, inicioComp, fimComp, 'emitida']
  );
  const notas = dados.rows.map(notaDoBanco);
  const permitirDemo = getTenantContext()?.tenant?.ambiente_tipo === 'demo';
  return Array.from(
    { length: 12 },
    (_, indice) => construirMemoriaDas(notas, ano, indice + 1, { permitirDemo })
  );
}

async function importarDasEstimado(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const memoria = await memoriaDasEstimado(empresaId, ano, mes);
  if (memoria.dasEstimado <= 0) return { ...memoria, gerados: 0, motivo: 'Sem receita emitida no mês.' };
  const pgdasLocal = await pool.query(
    `SELECT id FROM empresa_pgdas_transmissao
     WHERE empresa_id = $1 AND competencia = $2
       AND COALESCE(sem_movimento, false) = false AND COALESCE(total_devido, 0) > 0
     LIMIT 1`,
    [empresaId, memoria.competencia]
  );
  if (pgdasLocal.rowCount) {
    return {
      ...memoria,
      gerados: 0,
      bloqueadaPorDocumentoOficial: true,
      motivo: 'PGDAS local com valor já disponível. A memória estimada foi calculada para comparação, mas não foi lançada no razão.',
    };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const contas = await mapContas(empresaId, client);
    const resumo = memoria.componentes.map((x) => `Anexo ${x.anexo} ${round2(x.aliquotaEfetiva * 100)}%`).join(' + ');
    const sync = await lancamentoService.sincronizarIntegracao(client, {
      empresaId, userId, data: ultimoDiaCompetencia(memoria.competencia),
      historico: `DAS ESTIMADO — ${memoria.competencia} — ${resumo} — RBT12 R$ ${memoria.rbt12.toFixed(2)} — confiança ${memoria.confianca}`,
      documento: `EST-DAS-${memoria.competencia}`,
      origem: 'das_estimado', origemId: Number(memoria.competencia),
      partidas: partidasProvisaoDas(contas, memoria.dasEstimado),
    });
    await client.query('COMMIT');
    return {
      ...memoria,
      gerados: sync.criado ? 1 : 0,
      corrigidos: sync.atualizado ? 1 : 0,
      ignorados: !sync.criado && !sync.atualizado ? 1 : 0,
    };
  } catch (err) {
    await client.query('ROLLBACK'); throw err;
  } finally { client.release(); }
}

async function importarProlaboreEstimado(userId, empresaId, ano, mes) {
  const empresa = await assertEmpresa(userId, empresaId);
  if (!empresa) return null;
  const comp = competenciaParam(ano, mes);
  const valor = salarioMinimo(ano, mes);
  if (!valor) return { competencia: comp, gerados: 0, motivo: 'Salário mínimo não configurado para este ano.' };
  if (Number(ano) === new Date().getFullYear() && Number(mes) > new Date().getMonth() + 1) {
    return { competencia: comp, gerados: 0, motivo: 'Competência futura não estimada.' };
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const oficial = await client.query(
      `SELECT 1 FROM lancamento WHERE empresa_id=$1 AND competencia=$2 AND origem='prolabore' LIMIT 1`,
      [empresaId, comp]
    );
    if (oficial.rowCount) {
      await client.query('COMMIT'); return { competencia: comp, valor, gerados: 0, motivo: 'Pró-labore oficial já lançado.' };
    }
    const contas = await mapContas(empresaId, client);
    const sync = await lancamentoService.sincronizarIntegracao(client, {
      empresaId, userId, data: ultimoDiaCompetencia(comp),
      historico: `PRÓ-LABORE ESTIMADO — 1 salário mínimo — ${comp}`,
      documento: `EST-PL-${comp}`,
      origem: 'prolabore_estimado', origemId: Number(comp),
      partidas: partidasProvisaoProlabore(contas, valor),
    });
    await client.query('COMMIT');
    return {
      competencia: comp,
      valor,
      gerados: sync.criado ? 1 : 0,
      corrigidos: sync.atualizado ? 1 : 0,
      ignorados: !sync.criado && !sync.atualizado ? 1 : 0,
    };
  } catch (err) {
    await client.query('ROLLBACK'); throw err;
  } finally { client.release(); }
}

module.exports = {
  salarioMinimo,
  ehDocumentoSemeadoDemo,
  fonteBaseEstimativa,
  selecionarBaseEstimativaDas,
  construirMemoriaDas,
  memoriaDasEstimado,
  memoriasDasEstimadoAno,
  importarDasEstimado,
  importarProlaboreEstimado,
};
