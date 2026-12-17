/**
 * Planilha XLSX do estudo livre (mesmo JSON do gerar_estudo).
 */
const XLSX = require('xlsx');
const { normalizarEstudo, slugArquivo } = require('../nucleo/consultor/estudo-livre-normalizar');

function limparCelula(v) {
  return String(v == null ? '' : v).replace(/\[\[|\]\]/g, '').trim();
}

function montarAoa(estudo) {
  const aoa = [];
  aoa.push(['Título', estudo.titulo]);
  if (estudo.subtitulo) aoa.push(['Subtítulo', estudo.subtitulo]);
  if (estudo.empresa) aoa.push(['Empresa', estudo.empresa]);
  if (estudo.resumo) {
    aoa.push([]);
    aoa.push(['Resumo executivo']);
    aoa.push([estudo.resumo]);
  }
  estudo.secoes.forEach((sec) => {
    aoa.push([]);
    aoa.push([sec.titulo]);
    sec.paragrafos.forEach((p) => aoa.push([limparCelula(p)]));
    sec.lista.forEach((item) => aoa.push([`• ${limparCelula(item)}`]));
    if (sec.destaque) aoa.push(['Destaque', limparCelula(sec.destaque)]);
    if (sec.tabela) {
      aoa.push(sec.tabela.cabecalhos.map(limparCelula));
      sec.tabela.linhas.forEach((row) => aoa.push(row.map(limparCelula)));
    }
  });
  if (estudo.conclusao) {
    aoa.push([]);
    aoa.push(['Conclusão']);
    aoa.push([estudo.conclusao]);
  }
  if (estudo.referencias?.length) {
    aoa.push([]);
    aoa.push(['Referências']);
    estudo.referencias.forEach((r) => aoa.push([limparCelula(r)]));
  }
  return aoa;
}

function render(params) {
  const estudo = normalizarEstudo(params);
  const ws = XLSX.utils.aoa_to_sheet(montarAoa(estudo));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Estudo');
  const data = new Date().toISOString().slice(0, 10);
  return {
    buffer: XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }),
    filename: `Estudo-${slugArquivo(estudo.titulo)}-${data}.xlsx`,
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    tipo: 'estudo_livre_xlsx',
  };
}

module.exports = { render, montarAoa };
