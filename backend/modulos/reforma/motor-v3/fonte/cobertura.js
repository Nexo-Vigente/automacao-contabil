/**
 * Reconciliação independente da base auditada contra as Normas compiladas.
 *
 * Não decide tratamento. Apenas prova que estruturas executáveis não sumiram na
 * fronteira JSON → Norma. Texto narrativo sem código é contado como orientação;
 * hipótese sem seletor é pendência explícita, nunca considerada coberta por CNAE.
 */
'use strict';

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

function codigosDaLinha(row) {
  if (!row || typeof row !== 'object') return [];
  const out = [];
  const add = (tipo, valor, min = 1) => {
    const d = digitos(typeof valor === 'object' ? (valor?.codigo || valor?.nbs) : valor);
    if (d.length >= min) out.push({ tipo, valor: tipo === 'nbs' && d.length === 7 ? `${d}0` : d });
  };
  add('cnae', row.cnae, 7);
  if (Array.isArray(row.nbs)) row.nbs.forEach((v) => add('nbs', v, 5));
  else add('nbs', row.nbs || row.codigo_nbs, 5);
  const listaServico = (v) => v == null ? []
    : Array.isArray(v) ? v : String(v).split(/[\/;,]|\s+e\s+/i);
  listaServico(row.item_lc116).forEach((v) => add('item_lc116', v, 3));
  listaServico(row.codigo_servico).forEach((v) => add('codigo_servico', v, 3));
  add('cclasstrib', row.cClassTrib || row.cclasstrib, 5);
  return out;
}

function percorrer(node, contexto, saida, vistos = new Set()) {
  if (!node || typeof node !== 'object' || vistos.has(node)) return;
  vistos.add(node);
  if (Array.isArray(node)) {
    node.forEach((v) => percorrer(v, contexto, saida, vistos));
    return;
  }
  const ctx = { ...contexto, bloco: node.id || node.bloco || contexto.bloco || null };
  const solto = codigosDaLinha(node);
  if (solto.some((c) => c.tipo === 'cclasstrib')) {
    saida.push({
      status: 'duvida', row: node, bloco: ctx.bloco,
      codigos: solto.filter((c) => c.tipo === 'cclasstrib'), origem: contexto.origem,
    });
  }
  for (const status of ['entra', 'duvida', 'excluido']) {
    if (!Array.isArray(node[status])) continue;
    for (const row of node[status]) {
      if (typeof row === 'string') {
        saida.push({ status, narrativa: row, bloco: ctx.bloco, codigos: [], origem: contexto.origem });
        continue;
      }
      saida.push({
        status, row, bloco: row?.bloco || ctx.bloco,
        codigos: codigosDaLinha(row), origem: contexto.origem,
      });
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (['entra', 'duvida', 'excluido'].includes(k)) continue;
    percorrer(v, ctx, saida, vistos);
  }
}

function contemAncora(norma, codigo, status, bloco) {
  return (norma.ancoras || []).some((a) => a.tipo === codigo.tipo && a.valor === codigo.valor
    && (!status || a.origem === status)
    && (!bloco || String(a.inciso || '') === String(bloco)));
}

function contemExclusao(norma, codigo, bloco) {
  return (norma.exclusoes || []).some((e) => e.tipo === codigo.tipo
    && (e.valores || []).includes(codigo.valor)
    && (!bloco || !e.escopo?.inciso || String(e.escopo.inciso) === String(bloco)));
}

function auditar(base, normas) {
  const erros = [];
  const pendencias = [];
  const totais = {
    servicos: base.servicos.length, linhasCodificadas: 0, codigos: 0,
    narrativas: 0, blocos: 0, tratamentos: 0, normasServico: 0,
  };
  const normasServico = normas.filter((n) => String(n.origem?.arquivo || '').startsWith('serv_art_'));
  totais.normasServico = normasServico.length;

  for (const { arquivo, doc } of base.servicos) {
    const artigo = String(doc.artigo);
    const ns = normasServico.filter((n) => String(n.artigoEnquadramento) === artigo
      && n.origem?.arquivo === arquivo);
    const rt = doc.regra_tributaria || {};
    const blocos = Array.isArray(rt.blocos) ? rt.blocos : [];
    const tratamentos = Array.isArray(rt.tratamentos) ? rt.tratamentos : [];
    totais.blocos += blocos.length;
    totais.tratamentos += tratamentos.length;

    for (const bloco of blocos) {
      if (!ns.some((n) => n.origem?.caminho?.startsWith('regra_tributaria.blocos[')
        && (!bloco.id || (n.ancoras || []).some((a) => a.inciso === bloco.id)))) {
        erros.push({ arquivo, tipo: 'bloco_nao_compilado', id: bloco.id || null });
      }
    }
    if (tratamentos.length && ns.length < tratamentos.length) {
      erros.push({ arquivo, tipo: 'tratamento_nao_compilado', esperado: tratamentos.length, obtido: ns.length });
    }

    const linhas = [];
    percorrer(doc.mapa_operacional, { origem: 'mapa_operacional', bloco: null }, linhas);
    for (const [nome, bloco] of Object.entries(doc.blocos_operacionais || {})) {
      percorrer(bloco, { origem: `blocos_operacionais.${nome}`, bloco: nome }, linhas);
    }
    for (const linha of linhas) {
      if (!linha.codigos.length) { totais.narrativas += 1; continue; }
      totais.linhasCodificadas += 1;
      totais.codigos += linha.codigos.length;
      for (const codigo of linha.codigos) {
        const ok = linha.status === 'excluido'
          ? ns.some((n) => contemExclusao(n, codigo, linha.bloco))
          : ns.some((n) => contemAncora(n, codigo, linha.status, linha.bloco));
        if (!ok) {
          const perda = {
            arquivo,
            tipo: linha.status === 'excluido' ? 'exclusao_nao_compilada' : 'ancora_nao_compilada',
            status: linha.status, bloco: linha.bloco, codigo,
          };
          // Dúvida auditada sem hipótese de destino é uma lacuna jurídica explícita,
          // não autorização para inventar fator nem motivo para ocultá-la no residual.
          if (linha.status === 'duvida') pendencias.push({ ...perda, tipo: 'duvida_sem_hipotese_executavel' });
          else erros.push(perda);
        }
      }
    }
    for (const n of ns.filter((x) => !(x.ancoras || []).length)) {
      pendencias.push({ arquivo, norma: n.id, tipo: 'hipotese_sem_seletor_executavel', artigo: n.artigo });
    }
  }

  return Object.freeze({
    ok: erros.length === 0,
    totais: Object.freeze(totais),
    erros: Object.freeze(erros),
    pendencias: Object.freeze(pendencias),
  });
}

function exigir(base, normas) {
  const resultado = auditar(base, normas);
  if (!resultado.ok) {
    const amostra = resultado.erros.slice(0, 5).map((e) => JSON.stringify(e)).join(' · ');
    throw new Error(`MOTOR_LC214_COBERTURA_INCOMPLETA: ${resultado.erros.length} perda(s) · ${amostra}`);
  }
  return resultado;
}

module.exports = { auditar, exigir, codigosDaLinha, percorrer };
