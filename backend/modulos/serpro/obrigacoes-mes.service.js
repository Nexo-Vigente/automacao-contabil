/**
 * Controle mensal de obrigações entregues por empresa.
 */
const { pool } = require('../../config/database');
const { decryptSensitiveFields } = require('../../utils/encryptFields');
const empresasService = require('../../services/empresas.service');
const pgdasTransmissaoService = require('./pgdas-transmissao.service');
const certificadoService = require('./empresa-certificado.service');
const quadroService = require('../../services/quadro.service');
const lpEntregaService = require('./lp-entrega.service');
const snEntregaService = require('./sn-entrega.service');
const meiEntregaService = require('./mei-entrega.service');

const TIPOS_OBRIGACAO = {
  mit: { label: 'MIT', ordem: 1 },
  dctfweb: { label: 'DCTFWeb', ordem: 2 },
  efd: { label: 'EFD', ordem: 3 },
  esocial: { label: 'e-Social', ordem: 4 },
  iss: { label: 'ISS', ordem: 5 },
  pgdas_recibo: { label: 'PGDAS — Recibo', ordem: 6 },
  pgdas_declaracao: { label: 'PGDAS — Declaração', ordem: 7 },
  das_guia: { label: 'DAS (guia)', ordem: 8 },
  das: { label: 'DAS', ordem: 6 },
  parcelamento: { label: 'Parcel.', ordem: 7 },
};

const TIPOS_POR_REGIME = {
  lucro_presumido: ['mit', 'efd', 'esocial', 'iss', 'parcelamento'],
  simples_nacional: ['das', 'esocial', 'parcelamento'],
  mei: ['das', 'parcelamento'],
  lucro_real: ['mit', 'efd', 'esocial', 'iss', 'parcelamento'],
};

function competenciaParam(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  if (!y || m < 1 || m > 12) return null;
  return `${y}${String(m).padStart(2, '0')}`;
}

/**
 * Separa status da competência de referência (rotina mensal) do backlog do ano.
 * @param {boolean} mesRefPronto — auditoria/DAS da competência ref. concluída (mesmo sem fechar).
 */
function calcularMetricasCarteiraMes(mesesStatus, refMes, refAno, anoNum, mesRefPronto = false) {
  const pendenciasAno = mesesStatus.filter((s) => s === 'atraso').length;
  let mesRefStatus = 'futuro';
  if (anoNum === refAno && refMes >= 1 && refMes <= 12) {
    mesRefStatus = mesesStatus[refMes - 1] || 'futuro';
  }
  const mesRefFechado = mesRefStatus === 'ok';
  const pronto = mesRefFechado || mesRefPronto === true;
  return {
    pendenciasAno,
    mesRefStatus,
    mesRefOk: mesRefFechado,
    mesRefPronto: pronto,
    mesRefPendente: !pronto && mesRefStatus === 'atual',
    pendente: !pronto && mesRefStatus !== 'futuro',
    /** Compatibilidade — total de meses em atraso no ano (não inclui ref. atual). */
    pendencias: pendenciasAno,
  };
}

function inferirSemMovimentoApuracao(row) {
  if (!row) return true;
  const mit = row.mit_json || {};
  if (mit.SemMovimento === true || mit.dadosIniciais?.semMovimento === true) return true;
  if (mit.SemMovimento === false) return false;
  return Number(row.receita_mes) <= 0;
}

function dctfwebAplicaCarteira(apuracaoRow) {
  if (!apuracaoRow?.transmitido_em) return false;
  return !inferirSemMovimentoApuracao(apuracaoRow);
}

function normalizarRegime(regime) {
  const r = String(regime || '').toLowerCase().trim();
  if (r.includes('mei')) return 'mei';
  if (r.includes('simples')) return 'simples_nacional';
  if (r.includes('real')) return 'lucro_real';
  if (r.includes('presumido')) return 'lucro_presumido';
  return 'outro';
}

function tiposAplicaveis(regime) {
  const key = normalizarRegime(regime);
  return TIPOS_POR_REGIME[key] || ['iss', 'parcelamento'];
}

function colunasVisiveis(linhas) {
  const set = new Set();
  for (const row of linhas) {
    for (const t of row.tiposAplicaveis) set.add(t);
  }
  return Object.keys(TIPOS_OBRIGACAO)
    .filter((t) => set.has(t))
    .sort((a, b) => TIPOS_OBRIGACAO[a].ordem - TIPOS_OBRIGACAO[b].ordem);
}

function montarStatusTipo(tipo, registro, apuracaoMit, pgdasEntrega) {
  if (tipo === 'das' && pgdasEntrega) {
    const obs = pgdasEntrega.sem_movimento
      ? 'PGDAS sem movimento'
      : pgdasEntrega.numero_das
        ? 'Declarado + guia DAS'
        : pgdasEntrega.das_erro
          ? 'Declarado (guia pendente)'
          : 'PGDAS transmitido';
    return {
      feito: true,
      feitoEm: pgdasEntrega.transmitido_em,
      protocolo: pgdasEntrega.numero_declaracao,
      origem: 'pgdas',
      observacao: obs,
    };
  }
  if (registro) {
    if (registro.feito) {
      return {
        feito: true,
        feitoEm: registro.feito_em,
        protocolo: registro.protocolo,
        origem: 'manual',
        observacao: registro.observacao,
      };
    }
    return {
      feito: false,
      feitoEm: null,
      protocolo: registro.protocolo,
      origem: 'manual',
      observacao: registro.observacao,
    };
  }
  if (tipo === 'mit' && apuracaoMit?.transmitido) {
    return {
      feito: true,
      feitoEm: apuracaoMit.transmitidoEm,
      protocolo: apuracaoMit.protocolo || null,
      origem: 'apuracao',
      observacao: null,
    };
  }
  return { feito: false, feitoEm: null, protocolo: null, origem: null, observacao: null };
}

function parseArquivosPgdas(valor) {
  if (!valor) return {};
  if (typeof valor === 'object') return valor;
  try {
    return JSON.parse(valor);
  } catch (_) {
    return {};
  }
}

/**
 * Detalha os três comprovantes do SN. Transmissão automática só conta quando o
 * respectivo arquivo foi salvo; upload manual conta pela entrega já validada.
 * DAS sem movimento é dispensado, igual à aba Auditoria.
 */
function detalharDocumentosPgdas(empId, entregasMap, pgdasEntrega) {
  const arquivos = parseArquivosPgdas(pgdasEntrega?.arquivos);
  const defs = [
    ['pgdas_recibo', 'PGDAS — Recibo', 'recibo'],
    ['pgdas_declaracao', 'PGDAS — Declaração', 'declaracao'],
    ['das_guia', 'DAS (guia)', 'guiaDas'],
  ];

  return Object.fromEntries(defs.map(([tipo, label, arquivoKey]) => {
    const manual = entregasMap.get(`${empId}:${tipo}`);
    const arquivosManual = parseArquivosPgdas(manual?.arquivos);
    const dispensado = tipo === 'das_guia' && (
      pgdasEntrega?.sem_movimento === true
      || !!arquivosManual.isento
      || !!arquivosManual.semMovimento
    );
    const automatico = !!pgdasEntrega && (
      !!arquivos[arquivoKey]
      || (tipo === 'das_guia' && pgdasEntrega?.sem_movimento === true)
    );
    const feito = automatico || !!manual?.feito;
    return [tipo, {
      aplica: true,
      label,
      feito,
      feitoEm: manual?.feito_em || pgdasEntrega?.transmitido_em || null,
      protocolo: manual?.protocolo || pgdasEntrega?.numero_declaracao || null,
      origem: automatico ? 'pgdas' : (manual?.feito ? 'auditoria' : null),
      observacao: dispensado
        ? (pgdasEntrega?.sem_movimento
          ? 'DAS dispensado — PGDAS sem movimento'
          : (manual?.observacao || 'Sem faturamento — sem DAS a pagar'))
        : (manual?.observacao || null),
    }];
  }));
}

/**
 * Consolida os três documentos em `das` para consumidores legados, mas só
 * marca feito quando Recibo + Declaração + Guia (ou dispensa) estiverem ok.
 */
function reconciliarDasComAuditoria(dasStatus, empId, entregasMap, pgdasEntrega = null) {
  const documentos = detalharDocumentosPgdas(empId, entregasMap, pgdasEntrega);
  const lista = Object.values(documentos);
  const todosFeitos = lista.every((st) => st.feito);
  const maisRecente = lista
    .filter((st) => st.feitoEm)
    .sort((a, b) => new Date(b.feitoEm || 0) - new Date(a.feitoEm || 0))[0];

  return {
    das: {
      ...dasStatus,
      feito: todosFeitos,
      feitoEm: maisRecente?.feitoEm || null,
      protocolo: maisRecente?.protocolo || dasStatus?.protocolo || null,
      origem: todosFeitos ? (maisRecente?.origem || 'auditoria') : null,
      observacao: todosFeitos ? 'PGDAS completo (recibo + declaração + guia)' : null,
    },
    documentos,
  };
}

/** Tipos que contam para pendência no digest/carteira mensal. */
function tiposPendenciaCheck(regime) {
  const key = normalizarRegime(regime);
  if (key === 'simples_nacional') return ['pgdas_recibo', 'pgdas_declaracao', 'das_guia'];
  if (key === 'mei') return ['das'];
  if (key === 'lucro_presumido' || key === 'lucro_real') {
    return ['mit', 'efd', 'iss', 'esocial'];
  }
  return tiposAplicaveis(regime);
}

function empresaTemPendencia(row) {
  const tipos = tiposPendenciaCheck(row.regimeNorm || row.regime);
  if (tipos.some((t) => {
    const st = row.obrigacoes[t];
    return st && st.aplica && !st.feito;
  })) return true;
  const parc = row.obrigacoes?.parcelamento;
  return !!(parc && parc.aplica && !parc.feito);
}

/** Metadados estilo Kanban: certificado, etiquetas do cartão, anexos CNAE. */
async function enriquecerLinhasCarteira(userId, linhas) {
  const ids = (linhas || []).map((l) => l.empresaId).filter(Boolean);
  if (!ids.length) return linhas;

  const [empRes, certMap, etiqRes] = await Promise.all([
    pool.query(
      `SELECT id, cnae_fiscal, cnaes_secundarios, regime_tributario
       FROM empresas WHERE id = ANY($1::int[])`,
      [ids]
    ),
    certificadoService.mapaStatusPorEmpresaIds(ids),
    pool.query(
      `SELECT c.empresa_id, et.id, et.nome, et.cor
       FROM cartoes c
       INNER JOIN cartao_etiquetas ce ON ce.cartao_id = c.id
       INNER JOIN etiquetas et ON et.id = ce.etiqueta_id
       WHERE c.user_id = $1 AND c.empresa_id = ANY($2::int[])`,
      [userId, ids]
    ),
  ]);

  const empMap = new Map();
  for (const row of empRes.rows) {
    let cnaesSec = row.cnaes_secundarios;
    if (cnaesSec && typeof cnaesSec === 'string') {
      try { cnaesSec = JSON.parse(cnaesSec); } catch (_) { cnaesSec = []; }
    }
    empMap.set(row.id, { ...row, cnaes_secundarios: cnaesSec });
  }

  const etiqPorEmpresa = new Map();
  for (const row of etiqRes.rows) {
    const dec = decryptSensitiveFields('etiquetas', { nome: row.nome, cor: row.cor });
    if (!etiqPorEmpresa.has(row.empresa_id)) etiqPorEmpresa.set(row.empresa_id, []);
    etiqPorEmpresa.get(row.empresa_id).push({
      id: row.id,
      nome: dec.nome ?? row.nome,
      cor: dec.cor ?? row.cor,
    });
  }

  const anexosPorEmpresa = new Map();
  await Promise.all(
    ids.map(async (id) => {
      const emp = empMap.get(id);
      if (!emp) return;
      const anexos = await quadroService.getAnexosFromEmpresa(emp);
      anexosPorEmpresa.set(id, anexos);
    })
  );

  return linhas.map((linha) => ({
    ...linha,
    certificado: certMap[linha.empresaId] || { configurado: false },
    etiquetas: etiqPorEmpresa.get(linha.empresaId) || [],
    anexos: anexosPorEmpresa.get(linha.empresaId) || [],
  }));
}

/** Mapa ano SN: PGDAS (última transmissão/comp) + entregas de auditoria por competência. */
async function buscarMapaSnAnoPorEmpresa(empresaIds, ano) {
  const prefix = `${Number(ano)}`;
  const [pgdasRes, entregasRes] = await Promise.all([
    pool.query(
      `SELECT DISTINCT ON (empresa_id, competencia)
              empresa_id, competencia, numero_declaracao, sem_movimento, receita_pa, total_devido,
              numero_das, transmitido_em, arquivos, das_erro, payload_enviado
       FROM empresa_pgdas_transmissao
       WHERE empresa_id = ANY($1::int[]) AND competencia LIKE $2
       ORDER BY empresa_id, competencia, transmitido_em DESC NULLS LAST`,
      [empresaIds, `${prefix}%`]
    ),
    pool.query(
      `SELECT empresa_id, competencia, tipo, feito, feito_em, arquivos, protocolo, observacao
       FROM empresa_obrigacao_entrega
       WHERE empresa_id = ANY($1::int[]) AND competencia LIKE $2`,
      [empresaIds, `${prefix}%`]
    ),
  ]);

  const pgdasPorEmp = new Map();
  for (const row of pgdasRes.rows) {
    if (!pgdasPorEmp.has(row.empresa_id)) pgdasPorEmp.set(row.empresa_id, new Map());
    pgdasPorEmp.get(row.empresa_id).set(row.competencia, row);
  }

  const entregasPorEmp = new Map();
  for (const row of entregasRes.rows) {
    if (!entregasPorEmp.has(row.empresa_id)) entregasPorEmp.set(row.empresa_id, new Map());
    const porComp = entregasPorEmp.get(row.empresa_id);
    if (!porComp.has(row.competencia)) porComp.set(row.competencia, new Map());
    porComp.get(row.competencia).set(row.tipo, row);
  }

  const mapa = new Map();
  for (const id of empresaIds) {
    mapa.set(id, {
      pgdas: pgdasPorEmp.get(id) || new Map(),
      entregas: entregasPorEmp.get(id) || new Map(),
    });
  }
  return mapa;
}

function obrigacoesSnFromAuditoria(st) {
  const obrigacoes = {
    das: {
      aplica: true,
      label: TIPOS_OBRIGACAO.das.label,
      feito: false,
      feitoEm: null,
      protocolo: null,
      origem: null,
      observacao: null,
    },
    esocial: {
      aplica: false,
      label: TIPOS_OBRIGACAO.esocial.label,
      feito: null,
      feitoEm: null,
      protocolo: null,
      origem: null,
      observacao: null,
    },
    parcelamento: {
      aplica: false,
      label: TIPOS_OBRIGACAO.parcelamento.label,
      feito: false,
      feitoEm: null,
      protocolo: null,
      origem: null,
      observacao: null,
    },
  };

  for (const doc of st?.documentos || []) {
    if (doc.tipo === 'parcelamento_info' || String(doc.tipo || '').startsWith('parc_')) continue;
    if (doc.tipo === 'pgdas_recibo' || doc.tipo === 'pgdas_declaracao' || doc.tipo === 'das_guia') {
      if (doc.aplica && !doc.ok) obrigacoes.das.feito = false;
      else if (doc.ok) obrigacoes.das.feito = true;
      obrigacoes.das.feitoEm = doc.feitoEm || obrigacoes.das.feitoEm;
      obrigacoes.das.protocolo = st?.documentos?.find((d) => d.numeroDeclaracao)?.numeroDeclaracao || null;
      obrigacoes.das.origem = obrigacoes.das.feito ? 'pgdas' : null;
      obrigacoes.das.observacao = doc.observacao || (obrigacoes.das.feito ? 'Auditoria SN ok' : null);
      obrigacoes[doc.tipo] = statusObrigacaoFromDoc(
        doc,
        TIPOS_OBRIGACAO[doc.tipo]?.label || doc.label || doc.tipo
      );
      continue;
    }
    if (doc.tipo === 'esocial') {
      obrigacoes.esocial = statusObrigacaoFromDoc(doc, TIPOS_OBRIGACAO.esocial.label);
    }
  }

  obrigacoes.parcelamento = consolidarParcelamento(st?.documentos);

  if (st?.podeFechar) {
    obrigacoes.das.feito = true;
    obrigacoes.das.origem = 'pgdas';
    obrigacoes.das.observacao = obrigacoes.das.observacao || 'Auditoria SN completa';
  }

  return obrigacoes;
}

/**
 * Carteira anual Simples — bolinhas alinhadas à aba Auditoria (PGDAS + e-Social + parcelamento).
 */
async function listarCarteiraSimplesAno(userId, ano, ref = null) {
  const anoNum = Number(ano);
  if (!anoNum || anoNum < 2000) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }

  const refMes = ref?.mes ?? (() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.getMonth() + 1;
  })();
  const refAno = ref?.ano ?? anoNum;

  const todasEmpresas = await empresasService.listarFiscais(userId);
  const empresas = filtrarEmpresasPorRegime(todasEmpresas, 'sn');
  const ids = empresas.map((e) => e.id);

  if (!ids.length) {
    return {
      ano: anoNum,
      ref: { ano: refAno, mes: refMes },
      resumo: { total: 0, pendentes: 0, completas: 0 },
      linhas: [],
    };
  }

  const compRef = competenciaParam(refAno, refMes);

  const [mapaSn, ctxSn] = await Promise.all([
    buscarMapaSnAnoPorEmpresa(ids, anoNum),
    lpEntregaService.carregarContextoCarteiraLp(ids, anoNum),
  ]);

  const linhas = empresas.map((emp) => {
    const { pgdas, entregas } = mapaSn.get(emp.id) || {
      pgdas: new Map(),
      entregas: new Map(),
    };
    const mesesStatus = [];
    let pgdasNoAno = 0;

    for (let m = 1; m <= 12; m += 1) {
      const comp = `${anoNum}${String(m).padStart(2, '0')}`;
      const stMes = snEntregaService.statusAuditoriaSnFromCache({
        empresaId: emp.id,
        competencia: comp,
        empresa: emp,
        pgdasRow: pgdas.get(comp) || null,
        entregas: entregas.get(comp) || new Map(),
        ctx: ctxSn,
      });
      const auditoriaOk = stMes.podeFechar;

      if (auditoriaOk) {
        mesesStatus.push('ok');
        pgdasNoAno += 1;
      } else if (anoNum > refAno || (anoNum === refAno && m > refMes)) {
        mesesStatus.push('futuro');
      } else if (m === refMes && anoNum === refAno) {
        mesesStatus.push('atual');
      } else {
        mesesStatus.push('atraso');
      }
    }

    const stRef = snEntregaService.statusAuditoriaSnFromCache({
      empresaId: emp.id,
      competencia: compRef,
      empresa: emp,
      pgdasRow: pgdas.get(compRef) || null,
      entregas: entregas.get(compRef) || new Map(),
      ctx: ctxSn,
    });

    const obrigacoes = obrigacoesSnFromAuditoria(stRef);

    const metricas = calcularMetricasCarteiraMes(
      mesesStatus,
      refMes,
      refAno,
      anoNum,
      stRef.podeFechar
    );

    return {
      empresaId: emp.id,
      razaoSocial: emp.razao_social,
      nomeFantasia: emp.nome_fantasia,
      cnpj: emp.cnpj,
      regime: emp.regime_tributario,
      regimeNorm: normalizarRegime(emp.regime_tributario),
      municipio: emp.municipio,
      uf: emp.uf,
      tiposAplicaveis: ['das', 'esocial', 'parcelamento'],
      obrigacoes,
      ...metricas,
      mesesStatus,
      pgdasNoAno,
    };
  });

  linhas.sort(
    (a, b) =>
      (b.mesRefPronto - a.mesRefPronto) ||
      (a.pendenciasAno - b.pendenciasAno) ||
      (a.nomeFantasia || a.razaoSocial || '').localeCompare(
        b.nomeFantasia || b.razaoSocial || '',
        'pt-BR'
      )
  );

  const pendentes = linhas.filter((r) => !r.mesRefPronto).length;
  const linhasEnriquecidas = await enriquecerLinhasCarteira(userId, linhas);

  return {
    ano: anoNum,
    ref: { ano: refAno, mes: refMes },
    resumo: {
      total: linhasEnriquecidas.length,
      pendentes,
      completas: linhasEnriquecidas.length - pendentes,
    },
    linhas: linhasEnriquecidas,
  };
}

function obrigacoesMeiFromAuditoria(stRef) {
  const guia = stRef?.itens?.das_guia;
  const obrigacoes = {
    das: {
      aplica: true,
      label: TIPOS_OBRIGACAO.das.label,
      feito: !!guia?.ok,
      feitoEm: guia?.feitoEm || null,
      protocolo: null,
      origem: guia?.ok ? 'pgmei' : null,
      observacao: guia?.observacao || (guia?.ok ? 'Guia DAS MEI ok' : null),
    },
    parcelamento: consolidarParcelamento(stRef?.documentos),
  };

  return obrigacoes;
}

/** Mapa ano MEI: entregas (guia DAS + parcelamentos) por competência. */
async function buscarMapaMeiAnoPorEmpresa(empresaIds, ano) {
  const prefix = `${Number(ano)}`;
  const entregasRes = await pool.query(
    `SELECT empresa_id, competencia, tipo, feito, feito_em, arquivos, protocolo, observacao
     FROM empresa_obrigacao_entrega
     WHERE empresa_id = ANY($1::int[]) AND competencia LIKE $2`,
    [empresaIds, `${prefix}%`]
  );

  const entregasPorEmp = new Map();
  for (const row of entregasRes.rows) {
    if (!entregasPorEmp.has(row.empresa_id)) entregasPorEmp.set(row.empresa_id, new Map());
    if (!entregasPorEmp.get(row.empresa_id).has(row.competencia)) {
      entregasPorEmp.get(row.empresa_id).set(row.competencia, new Map());
    }
    entregasPorEmp.get(row.empresa_id).get(row.competencia).set(row.tipo, row);
  }

  return entregasPorEmp;
}

/**
 * Carteira anual MEI — bolinhas alinhadas à guia PGMEI + parcelamento.
 */
async function listarCarteiraMeiAno(userId, ano, ref = null) {
  const anoNum = Number(ano);
  if (!anoNum || anoNum < 2000) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }

  const refMes = ref?.mes ?? (() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.getMonth() + 1;
  })();
  const refAno = ref?.ano ?? anoNum;

  const todasEmpresas = await empresasService.listarFiscais(userId);
  const empresas = filtrarEmpresasPorRegime(todasEmpresas, 'mei');
  const ids = empresas.map((e) => e.id);

  if (!ids.length) {
    return {
      ano: anoNum,
      ref: { ano: refAno, mes: refMes },
      resumo: { total: 0, pendentes: 0, completas: 0 },
      linhas: [],
    };
  }

  const compRef = competenciaParam(refAno, refMes);
  const [mapaMei, ctxMei] = await Promise.all([
    buscarMapaMeiAnoPorEmpresa(ids, anoNum),
    lpEntregaService.carregarContextoCarteiraLp(ids, anoNum),
  ]);

  const linhas = empresas.map((emp) => {
    const entregas = mapaMei.get(emp.id) || new Map();
    const parcRows = ctxMei.parcelamentosPorEmpresa?.get(emp.id) || [];
    const mesesStatus = [];
    let guiasNoAno = 0;

    for (let m = 1; m <= 12; m += 1) {
      const comp = `${anoNum}${String(m).padStart(2, '0')}`;
      const stMes = meiEntregaService.statusAuditoriaMeiFromCache({
        empresaId: emp.id,
        competencia: comp,
        entregas: entregas.get(comp) || new Map(),
        parcRows,
        empresa: emp,
      });
      const auditoriaOk = stMes.podeFechar;

      if (auditoriaOk) {
        mesesStatus.push('ok');
        guiasNoAno += 1;
      } else if (anoNum > refAno || (anoNum === refAno && m > refMes)) {
        mesesStatus.push('futuro');
      } else if (m === refMes && anoNum === refAno) {
        mesesStatus.push('atual');
      } else {
        mesesStatus.push('atraso');
      }
    }

    const stRef = meiEntregaService.statusAuditoriaMeiFromCache({
      empresaId: emp.id,
      competencia: compRef,
      entregas: entregas.get(compRef) || new Map(),
      parcRows,
      empresa: emp,
    });

    const obrigacoes = obrigacoesMeiFromAuditoria(stRef);
    const metricas = calcularMetricasCarteiraMes(
      mesesStatus,
      refMes,
      refAno,
      anoNum,
      stRef.podeFechar
    );

    return {
      empresaId: emp.id,
      razaoSocial: emp.razao_social,
      nomeFantasia: emp.nome_fantasia,
      cnpj: emp.cnpj,
      regime: emp.regime_tributario,
      regimeNorm: normalizarRegime(emp.regime_tributario),
      municipio: emp.municipio,
      uf: emp.uf,
      tiposAplicaveis: ['das', 'parcelamento'],
      obrigacoes,
      ...metricas,
      mesesStatus,
      guiasNoAno,
    };
  });

  linhas.sort(
    (a, b) =>
      (b.mesRefPronto - a.mesRefPronto) ||
      (a.pendenciasAno - b.pendenciasAno) ||
      (a.nomeFantasia || a.razaoSocial || '').localeCompare(
        b.nomeFantasia || b.razaoSocial || '',
        'pt-BR'
      )
  );

  const pendentes = linhas.filter((r) => !r.mesRefPronto).length;
  const linhasEnriquecidas = await enriquecerLinhasCarteira(userId, linhas);

  return {
    ano: anoNum,
    ref: { ano: refAno, mes: refMes },
    resumo: {
      total: linhasEnriquecidas.length,
      pendentes,
      completas: linhasEnriquecidas.length - pendentes,
    },
    linhas: linhasEnriquecidas,
  };
}

/** Mapa ano LP: apurações + entregas de auditoria por competência. */
async function buscarMapaLpAnoPorEmpresa(empresaIds, ano) {
  const prefix = `${Number(ano)}`;
  const [apuracaoRes, entregasRes] = await Promise.all([
    pool.query(
      `SELECT empresa_id, competencia, fechado_em, transmitido_em, protocolo_mit, mit_json, receita_mes,
              resultado, dctf_transmitido_em, dctf_numero_recibo, manifesto_entrega
       FROM empresa_apuracao_lp
       WHERE empresa_id = ANY($1::int[])
         AND competencia LIKE $2`,
      [empresaIds, `${prefix}%`]
    ),
    pool.query(
      `SELECT empresa_id, competencia, tipo, feito, feito_em, arquivos, protocolo, observacao
       FROM empresa_obrigacao_entrega
       WHERE empresa_id = ANY($1::int[])
         AND competencia LIKE $2`,
      [empresaIds, `${prefix}%`]
    ),
  ]);

  const apuracaoPorComp = new Map();
  for (const row of apuracaoRes.rows) {
    if (!apuracaoPorComp.has(row.empresa_id)) apuracaoPorComp.set(row.empresa_id, new Map());
    apuracaoPorComp.get(row.empresa_id).set(row.competencia, row);
  }

  const entregasPorEmp = new Map();
  for (const row of entregasRes.rows) {
    if (!entregasPorEmp.has(row.empresa_id)) entregasPorEmp.set(row.empresa_id, new Map());
    const porComp = entregasPorEmp.get(row.empresa_id);
    if (!porComp.has(row.competencia)) porComp.set(row.competencia, new Map());
    porComp.get(row.competencia).set(row.tipo, row);
  }

  const mapa = new Map();
  for (const id of empresaIds) {
    mapa.set(id, {
      apuracao: apuracaoPorComp.get(id) || new Map(),
      entregas: entregasPorEmp.get(id) || new Map(),
    });
  }
  return mapa;
}

function observacaoFromDoc(doc, ok) {
  if (ok) return doc?.observacao || 'Comprovante validado';
  return doc?.observacao || null;
}

function statusObrigacaoFromDoc(doc, label) {
  const aplica = !!doc?.aplica;
  const ok = !!doc?.ok;
  const status = {
    aplica,
    label,
    feito: aplica ? ok : null,
    feitoEm: doc?.feitoEm || null,
    protocolo: doc?.protocolo || null,
    origem: ok ? 'auditoria' : null,
    observacao: observacaoFromDoc(doc, ok),
    justificado: !!doc?.justificado,
  };
  if (doc?.receitaPa != null && Number.isFinite(Number(doc.receitaPa))) {
    status.receitaPa = Number(doc.receitaPa);
  }
  return status;
}

function consolidarParcelamento(docs) {
  const vigentes = (docs || []).filter((d) => String(d.tipo || '').startsWith('parc_') && d.aplica);
  if (!vigentes.length) {
    return {
      aplica: false,
      label: TIPOS_OBRIGACAO.parcelamento.label,
      feito: false,
      feitoEm: null,
      protocolo: null,
      origem: null,
      observacao: null,
      justificado: false,
    };
  }
  const todosOk = vigentes.every((d) => d.ok);
  const just = vigentes.find((d) => d.justificado) || null;
  const ref = just || vigentes.find((d) => d.ok) || vigentes[0];
  return {
    ...statusObrigacaoFromDoc({ ...ref, aplica: true, ok: todosOk, justificado: !!just }, TIPOS_OBRIGACAO.parcelamento.label),
    aplica: true,
    feito: todosOk,
  };
}

function preencherObrigacoesAusentes(obrigacoes) {
  const out = { ...obrigacoes };
  for (const [tipo, meta] of Object.entries(TIPOS_OBRIGACAO)) {
    if (!out[tipo]) {
      out[tipo] = {
        aplica: false,
        label: meta.label,
        feito: null,
        feitoEm: null,
        protocolo: null,
        origem: null,
        observacao: null,
      };
    }
  }
  return out;
}

function obrigacoesLpFromAuditoria(st) {
  const obrigacoes = {};
  for (const doc of st?.documentos || []) {
    if (doc.tipo === 'parcelamento_info' || String(doc.tipo || '').startsWith('parc_')) continue;
    if (obrigacoes[doc.tipo] && !doc.aplica) continue;
    obrigacoes[doc.tipo] = statusObrigacaoFromDoc(
      doc,
      doc.label || TIPOS_OBRIGACAO[doc.tipo]?.label || doc.tipo
    );
  }
  obrigacoes.parcelamento = consolidarParcelamento(st?.documentos);
  if (!obrigacoes.esocial) {
    obrigacoes.esocial = {
      aplica: false,
      label: TIPOS_OBRIGACAO.esocial.label,
      feito: null,
      feitoEm: null,
      protocolo: null,
      origem: null,
      observacao: null,
    };
  }
  return obrigacoes;
}

function entregaComArquivo(reg) {
  if (!reg?.feito) return false;
  const arq = reg.arquivos || {};
  if (arq.isento) return true;
  const tem = !!(arq.recibo || arq.guia || arq.comprovante || arq.principal);
  return tem && arq.validacao?.valido === true;
}

/**
 * Carteira anual Lucro Presumido — bolinhas alinhadas à aba Auditoria (comprovantes validados).
 */
async function listarCarteiraLpAno(userId, ano, ref = null) {
  const anoNum = Number(ano);
  if (!anoNum || anoNum < 2000) {
    const err = new Error('Ano inválido.');
    err.status = 400;
    throw err;
  }

  const refMes = ref?.mes ?? (() => {
    const d = new Date();
    d.setMonth(d.getMonth() - 1);
    return d.getMonth() + 1;
  })();
  const refAno = ref?.ano ?? anoNum;

  const todasEmpresas = await empresasService.listarFiscais(userId);
  const empresas = filtrarEmpresasPorRegime(todasEmpresas, 'lp');
  const ids = empresas.map((e) => e.id);

  if (!ids.length) {
    return {
      ano: anoNum,
      ref: { ano: refAno, mes: refMes },
      resumo: { total: 0, pendentes: 0, completas: 0 },
      linhas: [],
    };
  }

  const [mapaLp, ctxLp] = await Promise.all([
    buscarMapaLpAnoPorEmpresa(ids, anoNum),
    lpEntregaService.carregarContextoCarteiraLp(ids, anoNum),
  ]);
  const compRef = competenciaParam(refAno, refMes);

  const linhas = empresas.map((emp) => {
    const { apuracao, entregas } = mapaLp.get(emp.id) || {
      apuracao: new Map(),
      entregas: new Map(),
    };
    const mesesStatus = [];
    let lpNoAno = 0;

    for (let m = 1; m <= 12; m += 1) {
      const comp = `${anoNum}${String(m).padStart(2, '0')}`;
      const stMes = lpEntregaService.statusAuditoriaLpFromCache({
        empresaId: emp.id,
        competencia: comp,
        empresa: emp,
        entregas: entregas.get(comp) || new Map(),
        apuracao: apuracao.get(comp) || null,
        ctx: ctxLp,
      });
      const auditoriaOk = stMes.podeFechar;

      if (auditoriaOk) {
        mesesStatus.push('ok');
        lpNoAno += 1;
      } else if (anoNum > refAno || (anoNum === refAno && m > refMes)) {
        mesesStatus.push('futuro');
      } else if (m === refMes && anoNum === refAno) {
        mesesStatus.push('atual');
      } else {
        mesesStatus.push('atraso');
      }
    }

    const stRef = lpEntregaService.statusAuditoriaLpFromCache({
      empresaId: emp.id,
      competencia: compRef,
      empresa: emp,
      entregas: entregas.get(compRef) || new Map(),
      apuracao: apuracao.get(compRef) || null,
      ctx: ctxLp,
    });

    const obrigacoes = obrigacoesLpFromAuditoria(stRef);
    const tiposCheck = (stRef.documentos || [])
      .filter((d) => d.aplica && d.tipo !== 'parcelamento_info')
      .map((d) => (d.tipo.startsWith('parc_') ? 'parcelamento' : d.tipo));
    const tiposUnicos = [...new Set(tiposCheck)];

    const metricas = calcularMetricasCarteiraMes(
      mesesStatus,
      refMes,
      refAno,
      anoNum,
      stRef.podeFechar
    );

    return {
      empresaId: emp.id,
      razaoSocial: emp.razao_social,
      nomeFantasia: emp.nome_fantasia,
      cnpj: emp.cnpj,
      regime: emp.regime_tributario,
      regimeNorm: normalizarRegime(emp.regime_tributario),
      municipio: emp.municipio,
      uf: emp.uf,
      tiposAplicaveis: tiposUnicos.length ? tiposUnicos : ['mit', 'efd', 'iss', 'parcelamento'],
      obrigacoes,
      ...metricas,
      mesesStatus,
      lpNoAno,
    };
  });

  linhas.sort(
    (a, b) =>
      (b.mesRefPronto - a.mesRefPronto) ||
      (a.pendenciasAno - b.pendenciasAno) ||
      (a.nomeFantasia || a.razaoSocial || '').localeCompare(
        b.nomeFantasia || b.razaoSocial || '',
        'pt-BR'
      )
  );

  const pendentes = linhas.filter((r) => !r.mesRefPronto).length;
  const linhasEnriquecidas = await enriquecerLinhasCarteira(userId, linhas);

  return {
    ano: anoNum,
    ref: { ano: refAno, mes: refMes },
    resumo: {
      total: linhasEnriquecidas.length,
      pendentes,
      completas: linhasEnriquecidas.length - pendentes,
    },
    linhas: linhasEnriquecidas,
  };
}

function filtrarEmpresasPorRegime(empresas, regime) {
  if (!regime) return empresas;
  const r = String(regime).toLowerCase().trim();
  if (r === 'sn' || r === 'simples') {
    return empresas.filter((e) => normalizarRegime(e.regime_tributario) === 'simples_nacional');
  }
  if (r === 'mei') {
    return empresas.filter((e) => normalizarRegime(e.regime_tributario) === 'mei');
  }
  if (r === 'lp' || r === 'lucro') {
    return empresas.filter((e) => {
      const norm = normalizarRegime(e.regime_tributario);
      return norm === 'lucro_presumido' || norm === 'lucro_real';
    });
  }
  return empresas;
}

async function listarMes(userId, ano, mes, { filtro = 'todos', busca = '', regime = null } = {}) {
  const competencia = competenciaParam(ano, mes);
  if (!competencia) {
    const err = new Error('Ano e mês inválidos.');
    err.status = 400;
    throw err;
  }

  const todasEmpresas = await empresasService.listarFiscais(userId);
  const empresas = filtrarEmpresasPorRegime(todasEmpresas, regime);
  const ids = empresas.map((e) => e.id);
  if (!ids.length) {
    return {
      competencia,
      ano: Number(ano),
      mes: Number(mes),
      colunas: [],
      resumo: { total: 0, pendentes: 0, completas: 0 },
      linhas: [],
    };
  }

  const anoNum = Number(ano);
  const lpIds = empresas
    .filter((e) => {
      const n = normalizarRegime(e.regime_tributario);
      return n === 'lucro_presumido' || n === 'lucro_real';
    })
    .map((e) => e.id);
  const snIds = empresas
    .filter((e) => normalizarRegime(e.regime_tributario) === 'simples_nacional')
    .map((e) => e.id);
  const meiIds = empresas
    .filter((e) => normalizarRegime(e.regime_tributario) === 'mei')
    .map((e) => e.id);

  const [entregasRes, apuracaoRes, pgdasMap, ctxAud, mapaLp, mapaSn, mapaMei] = await Promise.all([
    pool.query(
      `SELECT empresa_id, tipo, feito, feito_em, protocolo, observacao
       FROM empresa_obrigacao_entrega
       WHERE competencia = $1 AND empresa_id = ANY($2::int[])`,
      [competencia, ids]
    ),
    pool.query(
      `SELECT empresa_id, transmitido_em, protocolo_mit
       FROM empresa_apuracao_lp
       WHERE competencia = $1 AND empresa_id = ANY($2::int[])`,
      [competencia, ids]
    ),
    pgdasTransmissaoService.buscarUltimaPorCompetencia(ids, competencia),
    lpEntregaService.carregarContextoCarteiraLp(ids, anoNum),
    lpIds.length ? buscarMapaLpAnoPorEmpresa(lpIds, anoNum) : Promise.resolve(new Map()),
    snIds.length ? buscarMapaSnAnoPorEmpresa(snIds, anoNum) : Promise.resolve(new Map()),
    meiIds.length ? buscarMapaMeiAnoPorEmpresa(meiIds, anoNum) : Promise.resolve(new Map()),
  ]);

  const entregasMap = new Map();
  for (const row of entregasRes.rows) {
    entregasMap.set(`${row.empresa_id}:${row.tipo}`, row);
  }

  const apuracaoMap = new Map();
  for (const row of apuracaoRes.rows) {
    apuracaoMap.set(row.empresa_id, {
      transmitido: !!row.transmitido_em,
      transmitidoEm: row.transmitido_em,
      protocolo: row.protocolo_mit,
    });
  }

  const buscaNorm = String(busca || '').trim().toLowerCase();

  let linhas = empresas.map((emp) => {
    const regimeNorm = normalizarRegime(emp.regime_tributario);
    let aplicaveis = tiposAplicaveis(emp.regime_tributario);
    let obrigacoes = {};

    if (regimeNorm === 'lucro_presumido' || regimeNorm === 'lucro_real') {
      const { apuracao, entregas } = mapaLp.get(emp.id) || {
        apuracao: new Map(),
        entregas: new Map(),
      };
      const st = lpEntregaService.statusAuditoriaLpFromCache({
        empresaId: emp.id,
        competencia,
        empresa: emp,
        entregas: entregas.get(competencia) || new Map(),
        apuracao: apuracao.get(competencia) || null,
        ctx: ctxAud,
      });
      obrigacoes = preencherObrigacoesAusentes(obrigacoesLpFromAuditoria(st));
      aplicaveis = Object.keys(obrigacoes).filter((t) => obrigacoes[t]?.aplica);
    } else if (regimeNorm === 'simples_nacional') {
      const { pgdas, entregas } = mapaSn.get(emp.id) || {
        pgdas: new Map(),
        entregas: new Map(),
      };
      const st = snEntregaService.statusAuditoriaSnFromCache({
        empresaId: emp.id,
        competencia,
        empresa: emp,
        pgdasRow: pgdas.get(competencia) || pgdasMap.get(emp.id) || null,
        entregas: entregas.get(competencia) || new Map(),
        ctx: ctxAud,
      });
      obrigacoes = preencherObrigacoesAusentes(obrigacoesSnFromAuditoria(st));
      aplicaveis = Object.keys(obrigacoes).filter((t) => obrigacoes[t]?.aplica);
    } else if (regimeNorm === 'mei') {
      const entregas = mapaMei.get(emp.id) || new Map();
      const parcRows = ctxAud.parcelamentosPorEmpresa?.get(emp.id) || [];
      const st = meiEntregaService.statusAuditoriaMeiFromCache({
        empresaId: emp.id,
        competencia,
        entregas: entregas.get(competencia) || new Map(),
        parcRows,
        empresa: emp,
      });
      obrigacoes = preencherObrigacoesAusentes(obrigacoesMeiFromAuditoria(st));
      aplicaveis = Object.keys(obrigacoes).filter((t) => obrigacoes[t]?.aplica);
    } else {
      const apuracaoMit = apuracaoMap.get(emp.id);
      const pgdasEntrega = pgdasMap.get(emp.id);
      for (const tipo of Object.keys(TIPOS_OBRIGACAO)) {
        const aplica = aplicaveis.includes(tipo);
        const reg = entregasMap.get(`${emp.id}:${tipo}`);
        const status = aplica
          ? montarStatusTipo(tipo, reg, apuracaoMit, pgdasEntrega)
          : null;
        obrigacoes[tipo] = aplica
          ? { aplica: true, label: TIPOS_OBRIGACAO[tipo].label, ...status }
          : { aplica: false, label: TIPOS_OBRIGACAO[tipo].label, feito: null };
      }
    }

    return {
      empresaId: emp.id,
      razaoSocial: emp.razao_social,
      nomeFantasia: emp.nome_fantasia,
      cnpj: emp.cnpj,
      regime: emp.regime_tributario,
      regimeNorm,
      municipio: emp.municipio,
      uf: emp.uf,
      tiposAplicaveis: aplicaveis,
      obrigacoes,
      pendente: false,
    };
  });

  for (const row of linhas) {
    row.pendente = empresaTemPendencia(row);
  }

  const totalCarteira = empresas.length;
  const pendentes = linhas.filter((row) => row.pendente).length;

  if (buscaNorm) {
    linhas = linhas.filter((row) => {
      const hay = [
        row.razaoSocial,
        row.nomeFantasia,
        row.cnpj,
        row.municipio,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(buscaNorm);
    });
  }

  if (filtro === 'pendentes') {
    linhas = linhas.filter((row) => row.pendente);
  } else if (filtro === 'completas') {
    linhas = linhas.filter((row) => !row.pendente);
  }

  return {
    competencia,
    ano: Number(ano),
    mes: Number(mes),
    colunas: colunasVisiveis(
      empresas.map((e) => ({ tiposAplicaveis: tiposAplicaveis(e.regime_tributario) }))
    ),
    resumo: {
      total: totalCarteira,
      pendentes,
      completas: totalCarteira - pendentes,
      exibidas: linhas.length,
    },
    linhas,
  };
}

async function atualizarEntrega(userId, empresaId, { competencia, tipo, feito, protocolo, observacao }) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;

  const tipoNorm = String(tipo || '').toLowerCase().trim();
  if (!TIPOS_OBRIGACAO[tipoNorm]) {
    const err = new Error('Tipo de obrigação inválido.');
    err.status = 400;
    throw err;
  }

  const comp = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  if (comp.length !== 6) {
    const err = new Error('Competência inválida (AAAAMM).');
    err.status = 400;
    throw err;
  }

  const aplicaveis = tiposAplicaveis(empresa.regime_tributario);
  if (!aplicaveis.includes(tipoNorm)) {
    const err = new Error('Esta obrigação não se aplica ao regime da empresa.');
    err.status = 400;
    throw err;
  }

  const marcarFeito = !!feito;
  const proto = protocolo != null ? String(protocolo).trim().slice(0, 200) : null;
  const obs = observacao != null ? String(observacao).trim().slice(0, 500) : null;

  const r = await pool.query(
    `INSERT INTO empresa_obrigacao_entrega
       (empresa_id, user_id, competencia, tipo, feito, feito_em, protocolo, observacao, atualizado_em)
     VALUES ($1, $2, $3, $4, $5, CASE WHEN $5 THEN NOW() ELSE NULL END, $6, $7, NOW())
     ON CONFLICT (empresa_id, competencia, tipo)
     DO UPDATE SET
       feito = EXCLUDED.feito,
       feito_em = CASE WHEN EXCLUDED.feito THEN COALESCE(empresa_obrigacao_entrega.feito_em, NOW()) ELSE NULL END,
       protocolo = COALESCE(EXCLUDED.protocolo, empresa_obrigacao_entrega.protocolo),
       observacao = COALESCE(EXCLUDED.observacao, empresa_obrigacao_entrega.observacao),
       user_id = EXCLUDED.user_id,
       atualizado_em = NOW()
     RETURNING *`,
    [empresaId, userId, comp, tipoNorm, marcarFeito, proto || null, obs || null]
  );

  return {
    empresaId,
    competencia: comp,
    tipo: tipoNorm,
    feito: r.rows[0].feito,
    feitoEm: r.rows[0].feito_em,
    protocolo: r.rows[0].protocolo,
    observacao: r.rows[0].observacao,
  };
}

module.exports = {
  TIPOS_OBRIGACAO,
  listarMes,
  listarCarteiraSimplesAno,
  listarCarteiraMeiAno,
  listarCarteiraLpAno,
  enriquecerLinhasCarteira,
  atualizarEntrega,
  competenciaParam,
  tiposAplicaveis,
  tiposPendenciaCheck,
  detalharDocumentosPgdas,
  reconciliarDasComAuditoria,
};
