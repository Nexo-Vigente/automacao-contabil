/**
 * Auditoria fiscal para o Consultor — mesma fonte do painel Auditoria e do digest Telegram.
 */
const obrigacoesMes = require('../modulos/serpro/obrigacoes-mes.service');
const lpEntrega = require('../modulos/serpro/lp-entrega.service');
const snEntrega = require('../modulos/serpro/sn-entrega.service');
const meiEntrega = require('../modulos/serpro/mei-entrega.service');
const empresasService = require('./empresas.service');
const { dataReferenciaSaoPaulo, competenciaReferenciaRotina } = require('../nucleo/consultor/data-referencia');
const fmt = require('../nucleo/consultor/formato-consultor');

const MAP_OBRIGACAO = {
  iss: 'iss',
  das: 'das',
  mit: 'mit',
  efd: 'efd',
  esocial: 'esocial',
  parcelamento: 'parcelamento',
  parcel: 'parcelamento',
  dctf: 'dctfweb',
  dctfweb: 'dctfweb',
  pgdas: 'das',
};

function resolverCompetencia(competencia) {
  const ref = dataReferenciaSaoPaulo();
  const comp = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  if (comp.length === 6) {
    return {
      ano: Number(comp.slice(0, 4)),
      mes: Number(comp.slice(4, 6)),
      competencia: comp,
    };
  }
  const rotina = competenciaReferenciaRotina(ref);
  return { ano: rotina.ano, mes: rotina.mes, competencia: rotina.competencia };
}

function normalizarObrigacaoFiltro(obrigacao) {
  const k = String(obrigacao || '').toLowerCase().trim();
  if (!k) return null;
  return MAP_OBRIGACAO[k] || null;
}

async function statusAuditoriaPorRegime(userId, empresaId, ano, mes, regime) {
  const r = String(regime || '').toLowerCase();
  if (r.includes('mei')) return meiEntrega.statusAuditoria(userId, empresaId, ano, mes);
  if (r.includes('simples')) return snEntrega.statusAuditoria(userId, empresaId, ano, mes);
  if (r.includes('presumido') || r.includes('real')) return lpEntrega.statusAuditoria(userId, empresaId, ano, mes);
  return null;
}

function formatarDocumento(doc) {
  if (!doc || doc.aplica === false) return null;
  const st = doc.ok ? 'OK' : 'PENDENTE';
  const valid = doc.validado ? ' validado' : '';
  const hint = doc.hint || doc.observacao || '';
  return `    → ${doc.label}: ${st}${valid}${hint ? ` — ${hint}` : ''}`;
}

function obrigacoesFaltandoLinha(linha) {
  const tipos = obrigacoesMes.tiposPendenciaCheck(linha.regimeNorm || linha.regime);
  return tipos
    .map((t) => linha.obrigacoes[t])
    .filter((st) => st && st.aplica && !st.feito)
    .map((st) => st.label);
}

function statusObrigacao(linha, tipo) {
  const st = linha.obrigacoes?.[tipo];
  if (!st) return { aplica: false, feito: false, label: tipo?.toUpperCase() || '?' };
  return st;
}

function fmtFeitoEm(st) {
  if (!st?.feitoEm) return '';
  return ` em ${fmt.fmtDataBr(st.feitoEm)}`;
}

async function formatarAuditoriaEmpresa(userId, empresaId, competenciaArg) {
  const { ano, mes, competencia } = resolverCompetencia(competenciaArg);
  const emp = await empresasService.buscarPorId(empresaId, userId);
  if (!emp) return 'Empresa não encontrada na carteira.';

  const mm = String(mes).padStart(2, '0');
  const audit = await statusAuditoriaPorRegime(userId, empresaId, ano, mes, emp.regime_tributario);
  const out = [
    `Auditoria — ${fmt.nomeExibicao(emp)}`,
    fmt.linhaEmpresaPublica({
      nome_fantasia: emp.nome_fantasia,
      razao_social: emp.razao_social,
      regime_tributario: emp.regime_tributario,
      municipio: emp.municipio,
      uf: emp.uf,
      cnpj: emp.cnpj,
    }),
    `Competência ${mm}/${ano} (${competencia})`,
    `[ref:${emp.id}] — use este ref em outras tools, não mostre ao contador`,
  ];

  if (audit?.documentos?.length) {
    out.push('', 'Documentos (painel Auditoria):');
    for (const doc of audit.documentos) {
      const linha = formatarDocumento(doc);
      if (linha) out.push(linha);
    }
    out.push(
      audit.podeFechar
        ? 'Status geral: COMPLETA.'
        : `Pendentes: ${(audit.pendentes || []).join(', ') || 'verificar no painel'}.`,
    );
  } else {
    const dados = await obrigacoesMes.listarMes(userId, ano, mes);
    const row = (dados.linhas || []).find((l) => l.empresaId === empresaId);
    if (!row) {
      out.push('Sem dados de obrigações para esta competência.');
    } else {
      const faltam = obrigacoesFaltandoLinha(row);
      const feitas = (row.tiposAplicaveis || [])
        .map((t) => row.obrigacoes[t])
        .filter((st) => st && st.aplica && st.feito)
        .map((st) => `${st.label}${fmtFeitoEm(st)}`);
      out.push(faltam.length ? `Pendentes: ${faltam.join(', ')}` : 'Pendentes: nenhuma.');
      if (feitas.length) out.push(`Entregues: ${feitas.join(', ')}`);
    }
  }

  return out.join('\n');
}

async function formatarAuditoriaMes(userId, { competencia, filtro = 'todos', obrigacao = null, busca = '' } = {}) {
  const ref = dataReferenciaSaoPaulo();
  const { ano, mes, competencia: comp } = resolverCompetencia(competencia);
  const mm = String(mes).padStart(2, '0');
  const tipoFiltro = normalizarObrigacaoFiltro(obrigacao);
  const labelObr = tipoFiltro
    ? (obrigacoesMes.TIPOS_OBRIGACAO[tipoFiltro]?.label || tipoFiltro.toUpperCase())
    : null;

  const dados = await obrigacoesMes.listarMes(userId, ano, mes, {
    filtro: filtro === 'pendentes' ? 'pendentes' : 'todos',
    busca,
  });

  const todas = dados.linhas || [];
  const out = [
    `AUDITORIA — competência ${mm}/${ano}`,
    `Hoje: ${ref.dataHoje} — ${dados.resumo?.total || 0} empresa(s) fiscal(is)`,
  ];

  if (tipoFiltro) {
    const aplica = todas.filter((l) => statusObrigacao(l, tipoFiltro).aplica);
    const pendentes = aplica.filter((l) => !statusObrigacao(l, tipoFiltro).feito);
    const entregues = aplica.filter((l) => statusObrigacao(l, tipoFiltro).feito);
    const naoAplica = todas.filter((l) => !statusObrigacao(l, tipoFiltro).aplica);

    out.push(`Obrigação: ${labelObr} — ${aplica.length} empresa(s) com esta obrigação no regime`);

    if (tipoFiltro === 'iss') {
      out.push('Nota: ISS na auditoria vale para Lucro Presumido/Real. Simples Nacional não entra nesta lista.');
    }

    out.push('', `PENDENTES (${pendentes.length}):`);
    if (!pendentes.length) {
      out.push('  (nenhuma)');
    } else {
      for (const l of pendentes) {
        const st = statusObrigacao(l, tipoFiltro);
        out.push(`  → ${fmt.linhaEmpresaInterna(l, `${labelObr} pendente${st.hint ? ` — ${st.hint}` : ''}`)}`);
      }
    }

    out.push('', `ENTREGUES (${entregues.length}):`);
    if (!entregues.length) {
      out.push('  (nenhuma)');
    } else {
      for (const l of entregues) {
        const st = statusObrigacao(l, tipoFiltro);
        out.push(`  → ${fmt.linhaEmpresaInterna(l, `${labelObr} OK${fmtFeitoEm(st)}`)}`);
      }
    }

    if (naoAplica.length && tipoFiltro === 'iss') {
      out.push('', `SEM ISS NESTA AUDITORIA (${naoAplica.length} — Simples/MEI ou isento):`);
      out.push(`  ${naoAplica.map((l) => fmt.nomeExibicao(l)).join(' · ')}`);
    }

    out.push(
      '',
      'INSTRUÇÃO PARA RESPOSTA: reformule em tabela markdown (Empresa | Regime | Município | Status).',
      'NÃO copie [ref:N] nem esta lista crua para o contador. NÃO invente empresas fora desta lista.',
      'ISS com vencimento no calendário de julho = competência junho.',
    );
    return out.join('\n');
  }

  let linhas = todas;
  if (filtro === 'pendentes') {
    linhas = linhas.filter((l) => l.pendente);
    out.push(`Filtro: empresas com alguma pendência (${linhas.length})`);
  }

  if (!linhas.length) {
    out.push('Nenhuma empresa neste filtro.');
    return out.join('\n');
  }

  const pendentes = linhas.filter((l) => l.pendente);
  const emDia = linhas.filter((l) => !l.pendente);

  if (pendentes.length) {
    out.push('', `PENDÊNCIAS (${pendentes.length}):`);
    for (const l of pendentes) {
      const faltam = obrigacoesFaltandoLinha(l);
      out.push(`  → ${fmt.linhaEmpresaInterna(l, `falta: ${faltam.join(', ') || 'verificar'}`)}`);
    }
  }

  if (emDia.length) {
    out.push('', `EM DIA (${emDia.length}): ${emDia.map((l) => fmt.nomeExibicao(l)).join(' · ')}`);
  }

  out.push(
    '',
    'INSTRUÇÃO: responda em português natural com tabela se útil. Não exponha [ref:N] ao contador.',
  );
  return out.join('\n');
}

module.exports = {
  formatarAuditoriaMes,
  formatarAuditoriaEmpresa,
  resolverCompetencia,
  nomeExibicao: fmt.nomeExibicao,
  linhaIdentificacao: fmt.linhaEmpresaInterna,
};
