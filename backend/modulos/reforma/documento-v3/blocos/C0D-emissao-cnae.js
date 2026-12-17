// /**
//  * Bloco C0D — Emissão por atividade (CNAE) — ponte antes da base legal.
//  * Leve: CNAE · nome · tipo · receita · % · fator. Sem auditoria monstro.
//  * Fora = emitido sem CNAE no cadastro (lista curta; detalhe na auditoria).
//  */
// 'use strict';
//
// const { esc } = require('../tema');
//
// const META = {
//   id: 'C0D',
//   titulo: 'Emissão por atividade',
//   descricao: 'Classificação da emissão por CNAE (janela RBT12)',
// };
//
// function fBRL2(n) {
//   return (Number(n) || 0).toLocaleString('pt-BR', {
//     minimumFractionDigits: 2,
//     maximumFractionDigits: 2,
//   });
// }
//
// function fPct(n) {
//   const v = Number(n);
//   if (!Number.isFinite(v)) return '—';
//   return `${String(v).replace('.', ',')}%`;
// }
//
// function fFator(n) {
//   if (n == null || !Number.isFinite(Number(n))) return '—';
//   return String(Number(n)).replace('.', ',');
// }
//
// function tipoLabel(t) {
//   if (t === 'servico') return 'Serviço';
//   if (t === 'comercio') return 'Comércio';
//   return '—';
// }
//
// function cellCod(l) {
//   if (l.tipo === 'comercio') {
//     const ncms = l.ncms || [];
//     return ncms.length
//       ? esc(ncms.slice(0, 4).join(', ')) + (ncms.length > 4 ? '…' : '')
//       : '—';
//   }
//   const dets = l.codigosDetalhe || [];
//   if (dets.length) {
//     return dets.slice(0, 3).map((d) => {
//       const n = d.nome ? ` — ${esc(d.nome)}` : '';
//       return `<b>${esc(d.codigo)}</b>${n}`;
//     }).join('<br>') + (dets.length > 3 ? '<br>…' : '');
//   }
//   const cods = l.codigos || [];
//   return cods.length
//     ? esc(cods.slice(0, 4).join(', ')) + (cods.length > 4 ? '…' : '')
//     : '—';
// }
//
// /** Anexos SN da base CNAE (possível na atividade emitida). */
// function cellAnexo(l) {
//   const anexos = Array.isArray(l.anexosSn) ? l.anexosSn : [];
//   if (!anexos.length) return '—';
//   const txt = anexos.map((a) => esc(String(a))).join(' · ');
//   return l.fator_r ? `${txt} <span class="muted">(FR)</span>` : txt;
// }
//
// /**
//  * @param {{ emissaoCnae?: object }} ctx
//  */
// function render(ctx = {}) {
//   const data = ctx.emissaoCnae;
//   const linhas = data?.linhas || [];
//   const fora = data?.fora || [];
//
//   if (!linhas.length && !fora.length) {
//     return `<div class="bloco bloco-C0D" data-bloco="C0D">
//   <div class="sec">
//     <div class="c0d-cap">Emissão por atividade</div>
//     <hr class="c0d-cap-rule">
//     <p class="txt muted">Sem notas classificadas por CNAE na janela RBT12.</p>
//   </div>
// </div>`;
//   }
//
//   const ini = data.competenciaInicial || '';
//   const fim = data.competenciaFinal || '';
//   const janela = ini && fim && ini !== fim
//     ? `${esc(ini)}–${esc(fim)}`
//     : esc(ini || fim || 'RBT12');
//
//   const rows = linhas.map((l, i) => {
//     const zebra = i % 2 ? ' zebra' : '';
//     const nome = l.cnaeNome ? ` — ${esc(l.cnaeNome)}` : '';
//     return `<tr class="${zebra.trim()}">
//       <td><b>${esc(l.cnae)}</b>${nome}</td>
//       <td>${cellCod(l)}</td>
//       <td>${cellAnexo(l)}</td>
//       <td>${esc(tipoLabel(l.tipo))}</td>
//       <td class="r">${fBRL2(l.receita)}</td>
//       <td class="r">${fPct(l.pctTotal != null ? l.pctTotal : l.pct)}</td>
//       <td class="r">${fFator(l.fatorAliquota)}</td>
//       <td class="r">${l.notas || '—'}</td>
//     </tr>`;
//   }).join('');
//
//   const tabelaPrincipal = linhas.length
//     ? `<div class="satable-wrap"><table class="satable satable--bate">
//       <thead><tr>
//         <th>CNAE</th>
//         <th>Cód. / NCM</th>
//         <th>Anexo</th>
//         <th>Tipo</th>
//         <th class="r">Receita</th>
//         <th class="r">% emissão</th>
//         <th class="r">Fator</th>
//         <th class="r">Notas</th>
//       </tr></thead>
//       <tbody>${rows}</tbody>
//     </table></div>`
//     : '';
//
//   let tabelaFora = '';
//   if (fora.length) {
//     const rowsFora = fora.map((l, i) => {
//       const zebra = i % 2 ? ' zebra' : '';
//       return `<tr class="${zebra.trim()}">
//         <td>Sem atividade no cadastro</td>
//         <td>${cellCod(l)}</td>
//         <td>—</td>
//         <td>${esc(tipoLabel(l.tipo))}</td>
//         <td class="r">${fBRL2(l.receita)}</td>
//         <td class="r">${fPct(l.pctTotal)}</td>
//         <td class="r">${l.notas || '—'}</td>
//       </tr>`;
//     }).join('');
//     tabelaFora = `
//     <div class="sec-h" style="margin-top:12px"><div class="bar"></div><h2>Emissão sem atividade no cadastro</h2></div>
//     <div class="satable-wrap"><table class="satable satable--bate">
//       <thead><tr>
//         <th>Situação</th>
//         <th>Cód. / NCM</th>
//         <th>Anexo</th>
//         <th>Tipo</th>
//         <th class="r">Receita</th>
//         <th class="r">% emissão</th>
//         <th class="r">Notas</th>
//       </tr></thead>
//       <tbody>${rowsFora}</tbody>
//     </table></div>
//     <div class="leg">Só o que a nota trouxe e não casou com CNAE do CNPJ. Detalhe na auditoria.</div>`;
//   }
//
//   return `<div class="bloco bloco-C0D" data-bloco="C0D">
//   <div class="sec">
//     <div class="c0d-cap">Emissão por atividade</div>
//     <hr class="c0d-cap-rule">
//     ${tabelaPrincipal}
//     ${tabelaFora}
//     <div class="leg">Janela RBT12 (${janela}). Serviço = cód. NFS-e · Comércio = NCM. Anexo = base CNAE×SN (FR = Fator R). Explica o enquadramento abaixo.</div>
//   </div>
// </div>`;
// }
//
// module.exports = { META, render };

// ─────────────────────────────────────────────────────────────────────────────
// V3 ATIVA — emissão reconciliada pela evidência do documento fiscal
// ─────────────────────────────────────────────────────────────────────────────
'use strict';

const { esc } = require('../tema-v3');

const META = {
  id: 'C0D',
  titulo: 'Emissão por atividade',
  descricao: 'Saídas por evidência fiscal, sem inferir CNAE sem vínculo auditado',
};

function fBRL(centavos) {
  return (Number(centavos) / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  });
}

function fPct(valor) {
  return valor == null ? '—' : Number(valor).toLocaleString('pt-BR', {
    minimumFractionDigits: 2, maximumFractionDigits: 2,
  }) + '%';
}

function tipoLabel(tipo) {
  if (tipo === 'mercadoria') return 'Comércio';
  if (tipo === 'servico') return 'Serviço';
  return 'Não determinado';
}

function resumoDescricoes(descricoes) {
  const texto = (descricoes || []).map((item) => String(item).replace(/\s+/g, ' ').trim())
    .filter(Boolean).join(' · ');
  if (!texto) return '';
  return texto.length > 92 ? texto.slice(0, 89).trimEnd() + '…' : texto;
}

function motorLabel(linha) {
  const estados = linha.estadosMotor || [];
  const fatores = linha.fatoresMotor || [];
  if (!estados.length) return '<span class="muted">Sem parcela</span>';
  const estado = estados.length === 1 ? estados[0] : 'múltiplos estados';
  if (fatores.length !== 1 || fatores[0] === 'sem_fator') {
    return esc(estado) + ' · <span class="muted">sem fator único</span>';
  }
  const fator = Number(fatores[0]).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  return esc(estado) + ' · fator ' + fator + (linha.fatorCravado ? ' confirmado' : ' (cenário)');
}

function fatorResumo(linha) {
  const fatores = linha.fatoresMotor || [];
  if (fatores.length !== 1 || fatores[0] === 'sem_fator') return '—';
  const fator = Number(fatores[0]).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  return fator + (linha.fatorCravado ? '' : '*');
}

function codigosResumo(linha) {
  const itens = linha.codigos || [];
  if (!itens.length) return '—';
  const limite = linha.tipo === 'servico' ? 3 : 4;
  return itens.slice(0, limite).map(function (item) {
    return linha.tipo === 'servico'
      ? '<b>' + esc(item.codigo) + '</b>'
      : esc(item.codigo);
  }).join(linha.tipo === 'servico' ? '<br>' : ', ') + (itens.length > limite ? '…' : '');
}

function cnaeResumo(linha) {
  const atividade = linha.atividadeReferencia;
  if (atividade) {
    return '<b>' + esc(atividade.codigo) + '</b>'
      + (atividade.descricao ? ' — ' + esc(atividade.descricao) : '');
  }
  const quantidade = (linha.atividadesCompativeis || []).length;
  return quantidade
    ? '<span class="muted">' + quantidade + ' atividades cadastrais possíveis</span>'
    : '<span class="muted">Vínculo CNAE pendente</span>';
}

function anexoResumo(linha) {
  const atividade = linha.atividadeReferencia;
  if (!atividade || !atividade.anexos?.length) return '—';
  return atividade.anexos.map(esc).join(' · ') + (atividade.fator_r ? ' <span class="muted">(FR)</span>' : '');
}

function receitaCabecalho(estab) {
  return estab
    ? '<th class="r">Matriz</th><th class="r">Filial</th><th class="r">Total</th>'
    : '<th class="r">Receita</th>';
}

function receitaCelulas(linha, estab) {
  if (!estab) return '<td class="r">' + fBRL(linha.valorCentavos) + '</td>';
  return '<td class="r">' + fBRL(linha.valorMatrizCentavos || 0) + '</td>'
    + '<td class="r">' + fBRL(linha.valorFilialCentavos || 0) + '</td>'
    + '<td class="r">' + fBRL(linha.valorCentavos) + '</td>';
}

function resumoHtml(data) {
  const estab = !!data.temEstabelecimentos;
  const linhas = (data.porTipo || []).map(function (linha) {
    return '<tr><td>' + cnaeResumo(linha)
      + '</td><td>' + codigosResumo(linha)
      + '</td><td>' + anexoResumo(linha)
      + '</td><td>' + esc(tipoLabel(linha.tipo)) + '</td>'
      + receitaCelulas(linha, estab)
      + '<td class="r">' + fPct(linha.percentual)
      + '</td><td class="r">' + fatorResumo(linha)
      + '</td><td class="r">' + linha.notas + '</td></tr>';
  }).join('');
  return '<div class="satable-wrap"><table class="satable satable--bate"><thead><tr>'
    + '<th>CNAE</th><th>Cód. / NCM</th><th>Anexo</th><th>Tipo</th>'
    + receitaCabecalho(estab)
    + '<th class="r">% emissão</th><th class="r">Fator</th><th class="r">Notas</th>'
    + '</tr></thead><tbody>' + linhas + '</tbody></table></div>';
}

const LIMITE_DETALHE_POR_GRUPO = 10;

function detalheHtml(data, modo = 'tela') {
  const tela = modo !== 'pdf';
  const estab = !!data.temEstabelecimentos;
  const colunas = 7 + (estab ? 2 : 0);
  const grupos = [
    { tipo: 'mercadoria', titulo: 'Comércio - NCMs' },
    { tipo: 'servico', titulo: 'Serviço - códigos NFS-e / NBS' },
    { tipo: 'indeterminado', titulo: 'Não determinado - códigos pendentes' },
  ];
  const linhas = grupos.map(function (grupo) {
    const itens = data.linhas.filter(function (linha) { return linha.tipo === grupo.tipo; })
      .sort(function (a, b) { return b.valorCentavos - a.valorCentavos || a.chave.localeCompare(b.chave); });
    if (!itens.length) return '';
    const visiveis = tela ? itens : itens.slice(0, LIMITE_DETALHE_POR_GRUPO);
    const ocultos = Math.max(0, itens.length - LIMITE_DETALHE_POR_GRUPO);
    const faixa = '<tr class="band c0d-band"><td colspan="' + colunas + '">' + esc(grupo.titulo) + '</td></tr>';
    const corpo = visiveis.map(function (linha, indice) {
      const resumo = resumoDescricoes(linha.descricoes);
      const descricao = resumo ? '<div class="c0d-desc">' + esc(resumo) + '</div>' : '';
      const extra = tela && indice >= LIMITE_DETALHE_POR_GRUPO
        ? ' class="c0d-extra" data-c0d-group="' + grupo.tipo + '" hidden' : '';
      return '<tr' + extra + '><td><b>' + esc(linha.fonte) + '</b>' + descricao
        + '</td><td>' + esc(linha.codigo || 'Não informado')
        + '</td><td>' + esc(tipoLabel(linha.tipo)) + '</td>'
        + receitaCelulas(linha, estab)
        + '<td class="r">' + fPct(linha.percentual)
        + '</td><td>' + motorLabel(linha)
        + '</td><td class="r">' + linha.notas + '</td></tr>';
    }).join('');
    if (!ocultos) return faixa + corpo;
    const complemento = tela
      ? '<tr class="c0d-more"><td colspan="' + colunas + '"><button type="button" class="c0d-toggle" data-c0d-toggle="' + grupo.tipo + '" aria-expanded="false">Mostrar mais ' + ocultos + ' código(s)</button></td></tr>'
      : '<tr class="c0d-omitidos"><td colspan="' + colunas + '">Exibidos os 10 códigos de maior receita neste grupo. ' + ocultos + ' código(s) adicionais permanecem no detalhamento da Tela.</td></tr>';
    return faixa + corpo + complemento;
  }).join('');
  return '<div class="rt3-cap c0d-detail-cap">Detalhamento fiscal por código</div>'
    + '<hr class="rt3-cap-rule c0d-detail-rule">'
    + '<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>'
    + '<th>Evidência</th><th>Código</th><th>Tipo</th>' + receitaCabecalho(estab)
    + '<th class="r">% emissão</th><th>Motor V3</th><th class="r">Notas</th>'
    + '</tr></thead><tbody>' + linhas + '</tbody></table></div>';
}

function tituloFaixa(texto) {
  return '<div class="sec-h c0d-faixa-h"><div class="bar"></div><h2>' + esc(texto) + '</h2></div>';
}

function corpo(data, modo) {
  if (!data || !data.linhas || !data.linhas.length) {
    return '<p class="txt muted">Não há notas de saída com valor conhecido nesta janela.</p>';
  }
  const incompleta = data.documentosSemValor
    ? '<div class="c0d-alerta">Há ' + data.documentosSemValor
      + ' nota(s) de saída sem valor conhecido; elas não foram silenciosamente tratadas como zero.</div>' : '';
  return resumoHtml(data)
    + '<div class="leg">Janela fiscal de 12 meses. Serviço = código NFS-e/NBS · Mercadoria = NCM. '
    + 'CNAE/Anexo é referência cadastral revisada, não prova isolada do vínculo da operação. '
    + '* fator apresentado como cenário quando ainda depende de confirmação.</div>'
    + incompleta + detalheHtml(data, modo || 'tela')
    + '<div class="leg">Fechamento documental: R$ ' + fBRL(data.totalLinhasCentavos)
    + (data.temEstabelecimentos
      ? ' (matriz R$ ' + fBRL(data.totalMatrizCentavos)
        + ' · filial R$ ' + fBRL(data.totalFilialCentavos) + ')'
      : '')
    + '. Resumo e detalhe são reconciliados em centavos contra as notas de saída.</div>';
}

function render(ctx = {}) {
  const data = ctx.emissaoAtividade;
  if (!data) throw new Error('DOCUMENTO_V3_C0D_CONTEXTO_AUSENTE');
  const modo = ctx.modoDocumento || 'tela';
  const cabeca = '<div class="rt3-bloco bloco-C0D" data-bloco="C0D"><div class="sec">'
    + '<div class="rt3-cap">Emissão por atividade</div><hr class="rt3-cap-rule">';
  if (ctx.emissaoAtividadeFilial && ctx.emissaoAtividadePessoaJuridica) {
    return cabeca
      + tituloFaixa('Matriz') + corpo(data, modo)
      + tituloFaixa('Filial') + corpo(ctx.emissaoAtividadeFilial, modo)
      + tituloFaixa('Pessoa jurídica') + corpo(ctx.emissaoAtividadePessoaJuridica, modo)
      + '</div></div>';
  }
  return cabeca + corpo(data, modo) + '</div></div>';
}

function css() {
  return [
    '.bloco-C0D .txt{font-size:9px;line-height:1.45;margin:0 0 8px}',
    '.bloco-C0D .c0d-desc{max-width:180px;margin-top:2px;font-size:6.8px;line-height:1.25;color:#5a6473}',
    '.bloco-C0D .c0d-detail-cap{margin-top:16px}',
    '.bloco-C0D .c0d-detail-rule{margin-bottom:10px}',
    '.bloco-C0D .c0d-band td{padding:4px 6px;text-transform:uppercase;letter-spacing:.35px}',
    '.bloco-C0D .c0d-omitidos td{padding:5px 7px;text-align:center;color:#697386;font-size:6.8px;font-style:italic}',
    '.bloco-C0D .c0d-alerta{margin-top:7px;padding:6px 8px;border:1px solid #d9dee7;border-radius:6px;background:#f8fafc;color:#5a6473;font-size:7.5px}',
    '.bloco-C0D .leg{margin-top:7px}',
    '.bloco-C0D .c0d-faixa-h{display:flex;align-items:center;gap:6px;margin:12px 0 4px;break-after:avoid}',
    '.bloco-C0D .c0d-faixa-h .bar{width:4px;height:11px;background:var(--gold);border-radius:2px}',
    '.bloco-C0D .c0d-faixa-h h2{font-size:10px;font-weight:800;letter-spacing:.7px;text-transform:uppercase;margin:0;color:#1f2733!important}',
  ].join('\n');
}

module.exports = { META, render, css, motorLabel, resumoDescricoes, resumoHtml, detalheHtml, LIMITE_DETALHE_POR_GRUPO };
