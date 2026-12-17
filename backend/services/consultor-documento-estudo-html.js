/**
 * PDF de estudo livre — conteúdo JSON estruturado pelo Consultor (Fase 7B).
 */
const docPdf = require('../modulos/cps/escritorio-documento-pdf.service');
const { normalizarEstudo, slugArquivo } = require('../nucleo/consultor/estudo-livre-normalizar');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function fmtTexto(p) {
  let s = esc(p);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  s = s.replace(/\*([^*]+)\*/g, '<i>$1</i>');
  // [[ ]] — marcador de destaque do chat — no PDF vira realce; remove marcadores soltos/sem par.
  s = s.replace(/\[\[\s*([^[\]]*?)\s*\]\]/g, '<span class="est-hl">$1</span>');
  s = s.replace(/\[\[|\]\]/g, '');
  return s;
}

/** Remove marcadores [[ ]] pra testar alinhamento numérico da célula. */
function celulaLimpa(cell) {
  return String(cell == null ? '' : cell).replace(/\[\[|\]\]/g, '').trim();
}

function tabelaHtml(t) {
  if (!t) return '';
  const th = t.cabecalhos.map((c) => `<th>${esc(celulaLimpa(c))}</th>`).join('');
  const rows = t.linhas.map((row, ri) => {
    const cls = ri % 2 === 1 ? ' class="zebra"' : '';
    const tds = row.map((cell, ci) => {
      const alin = ci > 0 && /^[\dR$%.,+\-() ]+$/.test(celulaLimpa(cell)) ? ' class="r"' : '';
      return `<td${alin}>${fmtTexto(cell)}</td>`;
    }).join('');
    return `<tr${cls}>${tds}</tr>`;
  }).join('');
  return `<table class="satable est-table"><thead><tr>${th}</tr></thead><tbody>${rows}</tbody></table>`;
}

function secaoHtml(sec) {
  const parts = [];
  parts.push(`<div class="sec"><div class="sec-h"><div class="bar"></div><h2>${esc(sec.titulo)}</h2></div>`);
  if (sec.destaque) {
    parts.push(`<div class="alerta"><div class="at">Destaque</div><p>${fmtTexto(sec.destaque)}</p></div>`);
  }
  sec.paragrafos.forEach((p) => {
    parts.push(`<p class="txt">${fmtTexto(p)}</p>`);
  });
  if (sec.lista.length) {
    parts.push('<ul class="est-list">');
    sec.lista.forEach((item) => {
      parts.push(`<li>${fmtTexto(item)}</li>`);
    });
    parts.push('</ul>');
  }
  if (sec.tabela) parts.push(tabelaHtml(sec.tabela));
  parts.push('</div>');
  return parts.join('');
}

async function montarHtml({ tenantSlug, ...input }) {
  const estudo = normalizarEstudo(input);
  const theme = await docPdf.getPdfTheme(tenantSlug);
  const emitido = new Date().toLocaleString('pt-BR');

  const idParts = [`<div>Emitido: <b>${esc(emitido)}</b></div>`];
  if (estudo.empresa) idParts.unshift(`<div>Empresa: <b>${esc(estudo.empresa)}</b></div>`);
  const idbar = `<div class="idbar">${idParts.join('')}</div>`;

  let resumoHtml = '';
  if (estudo.resumo) {
    resumoHtml = `<div class="alerta"><div class="at">Resumo executivo</div><p>${fmtTexto(estudo.resumo)}</p></div>`;
  }

  const secoesHtml = estudo.secoes.map(secaoHtml).join('');

  let conclusaoHtml = '';
  if (estudo.conclusao) {
    conclusaoHtml = `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Conclusao</h2></div><p class="txt">${fmtTexto(estudo.conclusao)}</p></div>`;
  }

  let refsHtml = '';
  if (estudo.referencias.length) {
    refsHtml = `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Referencias</h2></div><ul class="est-list">${estudo.referencias.map((r) => `<li>${fmtTexto(r)}</li>`).join('')}</ul></div>`;
  }

  let avisoHtml = '';
  if (estudo.aviso) {
    avisoHtml = `<p class="est-aviso">${fmtTexto(estudo.aviso)}</p>`;
  } else {
    avisoHtml = '<p class="est-aviso">Documento elaborado com base na conversa e nos dados consultados. Valores e conclusoes devem ser validados pelo contador responsavel antes de uso comercial ou entrega ao cliente.</p>';
  }

  const extraCss = `
.est-list{margin:8px 0 12px 20px;font-size:11px;line-height:1.55;color:var(--ink)}
.est-list li{margin:4px 0}
.est-table{margin:10px 0 4px}
.est-hl{font-weight:700;color:var(--gold)}
.est-aviso{font-size:9px;color:var(--muted);line-height:1.45;margin-top:16px;border-top:1px solid var(--line);padding-top:10px}
.goldrule{height:4px;background:var(--gold)}
`;

  const subtitulo = estudo.subtitulo
    ? `<p class="lead">${fmtTexto(estudo.subtitulo)}</p>`
    : '<p class="lead">Estudo condensado a partir da análise do <b>Consultor</b> — material de apoio ao contador.</p>';

  const head = await docPdf.headerPageHtml('ESTUDO', 'CONSULTOR IA', tenantSlug);
  const page = `<div class="page">${head}
<div class="body">
  <div class="title">Estudo: <em>${esc(estudo.titulo)}</em></div>
  ${subtitulo}
  ${idbar}
  ${resumoHtml}
  ${secoesHtml}
  ${conclusaoHtml}
  ${refsHtml}
  ${avisoHtml}
  ${docPdf.assinaturaContadorHtml(theme)}
</div>
${docPdf.footHtml('pagina 1 de 1', theme, `Estudo gerado pelo Consultor – ${esc(theme.nome || '')}.`)}</div>`;

  const html = await docPdf.wrapDocumentHtml(page, tenantSlug);
  return html.replace('</style></head>', `${extraCss}</style></head>`);
}

function nomeArquivo(input) {
  // Aceita string (só o título) OU o objeto do estudo. O caller renderEstudoLivre
  // passa a string `titulo`; se re-normalizasse o objeto aqui, uma string caía em
  // {} e lançava "Informe titulo do estudo" DEPOIS do PDF já pronto (bug prod).
  const titulo = typeof input === 'string' ? input : normalizarEstudo(input).titulo;
  return `estudo-${slugArquivo(titulo || 'Estudo')}.pdf`;
}

module.exports = { montarHtml, nomeArquivo, normalizarEstudo };
