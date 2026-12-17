const CORES_PADRAO = Object.freeze({
  primaria: '#17365d',
  secundaria: '#b08d2f',
});

function paraCentavos(valor) {
  const numero = Number(valor || 0);
  if (!Number.isFinite(numero)) {
    throw new TypeError(`Valor monetário inválido: ${valor}`);
  }
  return Math.round((numero + Number.EPSILON) * 100);
}

function deCentavos(centavos) {
  return Number(centavos || 0) / 100;
}

function somarValores(itens, seletor = (item) => item) {
  return deCentavos((itens || []).reduce(
    (total, item) => total + paraCentavos(seletor(item)),
    0,
  ));
}

function formatarMoeda(valor) {
  return Number(valor || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatarData(valor) {
  if (!valor) return '—';
  const texto = String(valor);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(texto);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const data = valor instanceof Date ? valor : new Date(valor);
  return Number.isNaN(data.getTime())
    ? texto
    : data.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

function escaparHtml(valor) {
  return String(valor ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function corSegura(valor, fallback) {
  const cor = String(valor || '').trim();
  return /^#[0-9a-f]{6}$/i.test(cor) ? cor : fallback;
}

function normalizarMarca(marca = {}) {
  return {
    nome: String(marca.nome || 'Nexo Automação Contábil').trim(),
    subtitulo: String(marca.subtitulo || 'Relatórios contábeis formais').trim(),
    logoDataUri: /^data:image\/(?:png|jpe?g|webp);base64,/i.test(String(marca.logoDataUri || ''))
      ? String(marca.logoDataUri)
      : '',
    corPrimaria: corSegura(marca.corPrimaria, CORES_PADRAO.primaria),
    corSecundaria: corSegura(marca.corSecundaria, CORES_PADRAO.secundaria),
  };
}

function documentoHtml({
  titulo,
  empresa = {},
  periodo = '',
  marca,
  corpo,
  orientacao = 'portrait',
  emitidoEm = new Date(),
  situacao = 'rascunho',
  assinaturas = [],
}) {
  const identidade = normalizarMarca(marca);
  const paisagem = orientacao === 'landscape';
  const logo = identidade.logoDataUri
    ? `<img src="${identidade.logoDataUri}" alt="Logo">`
    : '';
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escaparHtml(titulo)}</title>
  <style>
    :root{--primary:${identidade.corPrimaria};--secondary:${identidade.corSecundaria};--line:#cbd5e1;--soft:#f1f5f9}
    *{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:#172033;font-family:Arial,Helvetica,sans-serif}
    body{font-size:10px}.documento{width:${paisagem ? '277mm' : '190mm'};margin:0 auto;padding:8mm 6mm 12mm}
    .cabecalho{display:grid;grid-template-columns:1fr auto;gap:12mm;align-items:center;border-bottom:3px solid var(--secondary);padding-bottom:5mm}
    .marca{display:flex;align-items:center;gap:5mm}.marca img{max-width:38mm;max-height:14mm;object-fit:contain}
    .marca strong{display:block;color:var(--primary);font-size:14px}.marca span,.emissao{color:#526070;font-size:8px}
    .emissao{text-align:right}.titulo{text-align:center;margin:7mm 0 5mm}.titulo h1{margin:0;color:var(--primary);font-size:17px}
    .titulo p{margin:2mm 0 0}.empresa{font-weight:700}h2{color:var(--primary);font-size:11px;margin:5mm 0 2mm}
    table{border-collapse:collapse;width:100%;table-layout:fixed}thead{display:table-header-group}
    tr{break-inside:avoid}th{background:var(--primary);color:#fff;text-align:left;text-transform:uppercase;font-size:7px;letter-spacing:.03em}
    th,td{border-bottom:1px solid var(--line);padding:2.2mm 1.7mm;vertical-align:top}
    th.num,td.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
    .grupo td,.subtotal td{font-weight:700;background:var(--soft)}.total td{font-weight:800;border-top:2px solid var(--primary)}
    .positivo{color:#17633a}.negativo{color:#9f251d}.neutro{color:#526070}
    .aviso{padding:3mm;border:1px solid #d69e2e;background:#fff9e6;color:#744d00;margin-top:4mm}
    .ok{padding:3mm;border:1px solid #4f9a70;background:#effaf3;color:#175c35;margin-top:4mm}
    .termo{margin-top:7mm;padding:4mm;border:1px solid var(--line);font-size:8px;line-height:1.45}
    .encerramento{break-inside:avoid}.nota-responsabilidade{margin-top:7mm;padding:3mm;border:1px solid var(--line);border-left:3px solid var(--secondary);
      background:var(--soft);color:#526070;font-size:8px;line-height:1.45;break-inside:avoid}
    .nota-responsabilidade strong{color:#172033}.assinaturas{display:grid;grid-template-columns:repeat(2,1fr);gap:12mm;margin-top:14mm}
    .assinatura{text-align:center;border-top:1px solid #475569;padding-top:2mm;min-height:12mm}
    .status{display:inline-block;margin-top:2mm;padding:1mm 3mm;border-radius:99px;background:var(--soft);font-weight:700;text-transform:uppercase}
    @page{size:A4 ${paisagem ? 'landscape' : 'portrait'};margin:8mm}
    @media print{.documento{width:auto;margin:0;padding:0}}
  </style>
</head>
<body>
  <main class="documento">
    <header class="cabecalho">
      <div class="marca">${logo}<div><strong>${escaparHtml(identidade.nome)}</strong><span>${escaparHtml(identidade.subtitulo)}</span></div></div>
      <div class="emissao">Emitido em ${escaparHtml(formatarData(emitidoEm))}</div>
    </header>
    <section class="titulo">
      <h1>${escaparHtml(titulo)}</h1>
      <p><span class="empresa">${escaparHtml(empresa.razaoSocial || empresa.razao_social || '—')}</span>
      · CNPJ ${escaparHtml(empresa.cnpj || '—')} · Período ${escaparHtml(periodo || '—')}</p>
    </section>
    ${corpo}
    <section class="termo"><strong>Termo de abertura e encerramento.</strong>
      Este documento reúne os registros de ${escaparHtml(periodo || 'período não informado')},
      numerados e reproduzíveis pela escrituração eletrônica. Situação:
      <span class="status">${escaparHtml(situacao)}</span>.</section>
    <section class="encerramento"><aside class="nota-responsabilidade"><strong>Documento não submetido a auditoria independente.</strong>
      Elaborado com base nos dados e documentos disponibilizados pela empresa; registros sem suporte documental completo
      podem exigir revisão ou reclassificação.</aside>
    <section class="assinaturas">${(assinaturas.length ? assinaturas : [
      { nome: 'Representante legal', qualificacao: 'Assinatura' },
      { nome: 'Contador responsável', qualificacao: 'CRC / Assinatura' },
    ]).map((item) => `<div class="assinatura"><strong>${escaparHtml(item.nome)}</strong><br>
      ${escaparHtml(item.qualificacao || '')}</div>`).join('')}</section></section>
  </main>
</body>
</html>`;
}

module.exports = {
  paraCentavos,
  deCentavos,
  somarValores,
  formatarMoeda,
  formatarData,
  escaparHtml,
  normalizarMarca,
  documentoHtml,
};
