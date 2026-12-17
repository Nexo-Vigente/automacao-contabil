'use strict';

const crypto = require('crypto');
const { criarDivergenciaSombra } = require('../contratos/divergencia-sombra');
const { criarRelatorioSombra } = require('../contratos/relatorio-sombra');

function serializar(valor) {
  if (Array.isArray(valor)) return `[${valor.map(serializar).join(',')}]`;
  if (valor && typeof valor === 'object') return `{${Object.keys(valor).sort().map((k) => `${JSON.stringify(k)}:${serializar(valor[k])}`).join(',')}}`;
  return JSON.stringify(valor);
}
function hash(valor) { return crypto.createHash('sha256').update(String(valor)).digest('hex'); }
function unico(valores, fallback) { const u = [...new Set(valores.filter(Boolean))]; return u.length === 1 ? u[0] : u.length ? 'misto' : fallback; }
function caminhoCanonico(valor) {
  return String(valor || '').trim().toLowerCase()
    .replace(/^nfse_(?:municipal|nacional)/, 'nfse')
    .replace(/^cfe_sat/, 'cfe');
}
function tokenEvidencia(evidencia) {
  if (!evidencia?.sha256 || !evidencia?.caminhoConteudo) return null;
  return `binario-posicao:${evidencia.sha256}|${caminhoCanonico(evidencia.caminhoConteudo)}`;
}
function tokenizar(grupo) {
  const identidadeNfse = grupo.identidadeCanonica?.tipo === 'identidade_composta_nfse'
    ? `nfse-verificacao:${grupo.identidadeCanonica.valor}` : null;
  return [...new Set([
    grupo.identidadeCanonica?.valor,
    ...(grupo.identidadeCanonica?.alternativas || []),
    identidadeNfse,
    ...(grupo.criteriosUniao || []).map((item) => item.identidade),
    ...(grupo.evidencias || []).map(tokenEvidencia),
    ...(grupo.evidencias || []).map((e) => `binario:${e.sha256}|${e.caminhoConteudo}`),
  ].filter(Boolean).map((v) => String(v).trim().toUpperCase()))];
}
function tokenizarLegado(obs) {
  return [...new Set([
    obs.identidade.valor,
    ...(obs.identidade.alternativas || []),
    ...(obs.evidencias || []).map(tokenEvidencia),
  ].filter(Boolean).map((v) => String(v).trim().toUpperCase()))];
}

function pontuarCorrespondencia(v2, legado) {
  const valorV2 = String(v2.identidade?.valor || '').trim().toUpperCase();
  const valorLegado = String(legado.identidade?.valor || '').trim().toUpperCase();
  if (valorV2 && valorV2 === valorLegado) return 1000;
  const tokensV2 = new Set(v2.tokens);
  const comuns = legado.tokens.filter((token) => tokensV2.has(token));
  if (!comuns.length) return 0;
  if (comuns.some((token) => token.startsWith('BINARIO-POSICAO:'))) return 900;
  if (comuns.some((token) => token.startsWith('BINARIO:'))) return 850;
  if (comuns.some((token) => token.startsWith('NFSE-VERIFICACAO:'))) return 800;
  if (tokensV2.has(valorLegado) || legado.tokens.includes(valorV2)) return 700;
  return 100;
}

function parcelasV2(projecoes) {
  const mapa = new Map();
  for (const p of projecoes) {
    const chave = `${p.decisao}|${p.familia}|${p.competencia || ''}`;
    if (!mapa.has(chave)) mapa.set(chave, { decisao: p.decisao, familia: p.familia, competencia: p.competencia, valorCentavos: p.valorProjetadoCentavos, regras: [] });
    else if (p.valorProjetadoCentavos !== null) mapa.get(chave).valorCentavos += p.valorProjetadoCentavos;
    mapa.get(chave).regras.push(p.regra);
  }
  return [...mapa.values()].map((p) => ({ ...p, regras: [...new Set(p.regras)].sort() }))
    .sort((a, b) => serializar(a).localeCompare(serializar(b)));
}
function snapshotV2(grupo, estado, projecoes) {
  return {
    identidade: grupo.identidadeCanonica,
    estado: estado?.estado || 'pendente',
    sentido: unico(projecoes.map((p) => p.sentido), 'indeterminado'),
    competencia: unico(projecoes.map((p) => p.competencia), null),
    parcelas: parcelasV2(projecoes),
    tokens: tokenizar(grupo),
  };
}
function snapshotLegado(observacoes) {
  const primeira = observacoes[0];
  return {
    identidade: primeira.identidade,
    estado: unico(observacoes.map((o) => o.estado), 'pendente'),
    sentido: unico(observacoes.map((o) => o.sentido), 'indeterminado'),
    competencia: unico(observacoes.map((o) => o.competencia), null),
    parcelas: observacoes.map((o) => ({
      decisao: o.decisao, familia: o.familia, competencia: o.competencia,
      valorCentavos: o.valorProjetadoCentavos, regras: [o.regra],
    })).sort((a, b) => serializar(a).localeCompare(serializar(b))),
    tokens: [...new Set(observacoes.flatMap(tokenizarLegado))],
    quantidadeRepresentacoes: observacoes.length,
  };
}
function parcelaComparavel(parcelas) {
  return parcelas.map(({ decisao, familia, competencia, valorCentavos }) => ({
    decisao,
    // Família não produz efeito financeiro quando ambos os motores excluem o
    // documento. Mantê-la aqui criava falsa divergência em notas canceladas.
    familia: decisao === 'excluir' ? 'sem_efeito_financeiro' : familia,
    competencia,
    valorCentavos,
  }));
}
function camposDiferentes(v2, legado) {
  if (!v2) return ['ausente_no_v2'];
  if (!legado) return ['ausente_no_legado'];
  const campos = [];
  for (const campo of ['estado', 'sentido', 'competencia']) if (v2[campo] !== legado[campo]) campos.push(campo);
  if (serializar(parcelaComparavel(v2.parcelas)) !== serializar(parcelaComparavel(legado.parcelas))) campos.push('parcelas_de_receita');
  if (legado.quantidadeRepresentacoes > 1) campos.push('duplicidade_no_legado');
  return campos;
}
function totais(snapshots) {
  const resultado = {};
  for (const snapshot of snapshots) {
    for (const p of snapshot?.parcelas || []) {
      if (p.decisao !== 'incluir' || !p.competencia || !['servico', 'comercio'].includes(p.familia)) continue;
      const chave = `${p.competencia}|${p.familia}`;
      resultado[chave] = (resultado[chave] || 0) + p.valorCentavos;
    }
  }
  return Object.fromEntries(Object.entries(resultado).sort(([a], [b]) => a.localeCompare(b)));
}
function classificacaoPadrao(v2, legado, campos) {
  if (campos.includes('ausente_no_v2')) {
    return { classificacao: 'decisao_profissional_pendente', motivo: 'O legado reconheceu um documento que o V2 não reconheceu; a evidência deve ser revisada antes de escolher o resultado.' };
  }
  if (campos.includes('ausente_no_legado')) {
    return { classificacao: 'limitacao_legado', motivo: 'O V2 reconheceu no mesmo manifesto um documento que o parser legado não produziu.' };
  }
  if ((v2?.parcelas || []).some((p) => p.decisao === 'revisar' && p.regras.includes('ESTADO_DOCUMENTAL_PENDENTE'))) {
    return { classificacao: 'diferenca_da_fonte', motivo: 'O legado decidiu com os arquivos disponíveis, mas a fonte entregue ao V2 não comprova cobertura integral de eventos.' };
  }
  if (campos.includes('duplicidade_no_legado')
      && campos.every((campo) => ['parcelas_de_receita', 'duplicidade_no_legado'].includes(campo))) {
    return { classificacao: 'correcao_comprovada_v2', motivo: 'O V2 consolidou representações documentais da mesma identidade fiscal que o observador legado manteve repetidas.' };
  }
  const regrasV2 = new Set((v2?.parcelas || []).flatMap((p) => p.regras || []));
  const legadoZeroFora = (legado?.parcelas || []).length > 0
    && legado.parcelas.every((p) => p.decisao === 'excluir' && p.valorCentavos === 0 && p.regras.includes('LEGADO_FORA_DO_FATURAMENTO'));
  const servicoPositivoV2 = (v2?.parcelas || []).length > 0
    && v2.parcelas.every((p) => p.decisao === 'incluir' && p.familia === 'servico' && p.valorCentavos > 0 && p.regras.includes('SERVICO_EMITIDO_ATIVO'));
  if (legadoZeroFora && servicoPositivoV2 && v2?.estado === 'ativo' && v2?.sentido === 'emitida') {
    return { classificacao: 'limitacao_legado', motivo: 'O legado zerou a NFS-e ativa, enquanto o V2 preservou o valor documental positivo do mesmo documento.' };
  }
  if (regrasV2.has('EMPRESA_NAO_IDENTIFICADA_NOS_PARTICIPANTES')) {
    return { classificacao: 'diferenca_da_fonte', motivo: 'O arquivo não identifica a empresa validada como emitente nem destinatária; o V2 o manteve fora do faturamento automático.' };
  }
  const correcaoDocumental = v2?.sentido === 'interna'
    || ['cancelado', 'substituido'].includes(v2?.estado)
    || String(v2?.estado || '').startsWith('devolvido_')
    || [...regrasV2].some((regra) => [
      'OPERACAO_ENTRE_ESTABELECIMENTOS_DA_EMPRESA',
      'DEVOLUCAO_DE_VENDA_EMITIDA_POR_CFOP',
      'DEVOLUCAO_DE_VENDA_RECEBIDA_COM_VINCULO',
      'CFOP_DOCUMENTADO_SEM_RECEITA',
    ].includes(regra));
  if (correcaoDocumental) {
    return { classificacao: 'correcao_comprovada_v2', motivo: 'O V2 aplicou uma relação documental explícita de operação interna, devolução ou parcela sem receita que o legado não representava.' };
  }
  return { classificacao: 'decisao_profissional_pendente', motivo: 'A diferença foi localizada, mas não há evidência suficiente neste relatório para declarar qual resultado está correto.' };
}

async function compararSombra({ identidades, estados, projecoes, legado, classificacoes = {}, agora = () => new Date() } = {}) {
  if (identidades?.versaoContrato !== 'manifesto-identidades.v1' || estados?.versaoContrato !== 'manifesto-estados.v1'
      || projecoes?.versaoContrato !== 'manifesto-projecoes.v1' || legado?.versaoContrato !== 'manifesto-observacoes-legado.v1') {
    throw new Error('IMPORTADOR_V2_SOMBRA_CONTRATO_INVALIDO');
  }
  if (identidades.tenantId !== legado.tenantId || identidades.empresaId !== legado.empresaId) throw new Error('IMPORTADOR_V2_SOMBRA_ESCOPO_DIVERGENTE');
  const estadoPorGrupo = new Map(estados.estados.map((e) => [e.grupoId, e]));
  const projecoesPorGrupo = new Map();
  for (const p of projecoes.projecoes) {
    if (!projecoesPorGrupo.has(p.grupoId)) projecoesPorGrupo.set(p.grupoId, []);
    projecoesPorGrupo.get(p.grupoId).push(p);
  }
  const v2 = identidades.grupos.map((g) => snapshotV2(g, estadoPorGrupo.get(g.id), projecoesPorGrupo.get(g.id) || []));
  const v2PorToken = new Map();
  for (const [indice, item] of v2.entries()) for (const token of item.tokens) {
    if (!v2PorToken.has(token)) v2PorToken.set(token, new Set());
    v2PorToken.get(token).add(indice);
  }
  const legadoPorV2 = v2.map(() => []);
  const legadoSemV2 = [];
  // Cada observação legada pertence a no máximo uma identidade V2. Quando uma
  // chave de protocolo antiga também aparece como alternativa em outra nota,
  // a chave canônica ou a evidência binária vencem a coincidência fraca.
  for (const obs of legado.observacoes) {
    const snapshot = snapshotLegado([obs]);
    const candidatos = new Set(snapshot.tokens.flatMap((token) => [...(v2PorToken.get(token) || [])]));
    let melhor = null;
    for (const indice of candidatos) {
      const pontos = pontuarCorrespondencia(v2[indice], snapshot);
      if (!melhor || pontos > melhor.pontos || (pontos === melhor.pontos && indice < melhor.indice)) melhor = { indice, pontos };
    }
    if (melhor?.pontos > 0) legadoPorV2[melhor.indice].push(obs);
    else legadoSemV2.push(obs);
  }
  const comparacoes = [];
  for (const [indice, itemV2] of v2.entries()) {
    const encontradas = legadoPorV2[indice];
    comparacoes.push({ v2: itemV2, legado: encontradas.length ? snapshotLegado(encontradas) : null });
  }
  for (const obs of legadoSemV2) comparacoes.push({ v2: null, legado: snapshotLegado([obs]) });

  const divergencias = [];
  const comparacoesContrato = comparacoes.map((comparacao) => {
    const campos = camposDiferentes(comparacao.v2, comparacao.legado);
    const identidade = comparacao.v2?.identidade || comparacao.legado?.identidade;
    const chave = String(identidade?.valor || 'sem-identidade');
    const id = `cmp_${hash(`${chave}|${serializar(campos)}`).slice(0, 24)}`;
    if (campos.length) {
      const voto = classificacoes[chave] || classificacoes[id] || classificacaoPadrao(comparacao.v2, comparacao.legado, campos);
      divergencias.push(criarDivergenciaSombra({
        id: `div_${hash(`${id}|${voto.classificacao}`).slice(0, 24)}`, identidade,
        camposDivergentes: campos, classificacao: voto.classificacao, motivo: voto.motivo,
        v2: comparacao.v2, legado: comparacao.legado, evidencias: voto.evidencias || [],
      }));
    }
    return Object.freeze({ id, identidade, resultado: campos.length ? 'divergente' : 'igual', camposDivergentes: Object.freeze(campos) });
  });
  const totaisV2 = totais(comparacoes.map((c) => c.v2).filter(Boolean));
  const totaisLegado = totais(comparacoes.map((c) => c.legado).filter(Boolean));
  const geradoEm = agora().toISOString();
  return criarRelatorioSombra({
    id: `sombra_${hash(`${identidades.id}|${legado.observacoes.map((o) => o.id).join('|')}|${geradoEm}`).slice(0, 24)}`,
    tenantId: identidades.tenantId, empresaId: identidades.empresaId, geradoEm,
    totais: { identidadesComparadas: comparacoesContrato.length, iguais: comparacoesContrato.filter((c) => c.resultado === 'igual').length, divergencias: divergencias.length },
    totaisV2, totaisLegado, comparacoes: comparacoesContrato, divergencias,
  });
}

module.exports = { compararSombra, pontuarCorrespondencia };
