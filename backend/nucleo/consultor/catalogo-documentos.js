/**
 * Catalogo de tipos de documento do Consultor (Fase 7).
 */
const reformaDoc = require('../../modulos/reforma/reforma-documento.service');
const reformaDocV2 = require('../../modulos/reforma/documento-v2');
const faturamentoRel = require('../../modulos/financeiro/faturamento-relatorio.service');
const carteiraHtml = require('../../services/consultor-documento-carteira-html');
const estudoHtml = require('../../services/consultor-documento-estudo-html');
const estudoXlsx = require('../../services/consultor-documento-estudo-xlsx');
const docPdf = require('../../modulos/cps/escritorio-documento-pdf.service');
const { decryptEmpresaRows } = require('../../utils/encryptFields');
const carteira = require('../../utils/carteiraEscritorio');
const XLSX = require('xlsx');

const TIPOS = {
  reforma_empresa: {
    rotulo: 'PDF da Reforma Tributaria',
    mime: 'application/pdf',
    ext: 'pdf',
    descricao: 'Carta + analise da Reforma para uma empresa (mesmo layout do modulo Reforma).',
    parametros: ['empresa (CNPJ ou nome)'],
  },
  faturamento_relatorio: {
    rotulo: 'Relatorio de faturamento',
    mime: 'application/pdf',
    ext: 'pdf',
    descricao: 'PDF analitico de faturamento e impostos da empresa.',
    parametros: ['empresa', 'ano (opcional)', 'mes (opcional)'],
  },
  carteira_honorarios: {
    rotulo: 'Simulacao de honorarios (PDF)',
    mime: 'application/pdf',
    ext: 'pdf',
    descricao: 'PDF com honorarios simulados por cliente da carteira.',
    parametros: ['honorario_mensal', 'quantidade_clientes (opcional)', 'imposto_pct (opcional, default 16.3)'],
  },
  carteira_honorarios_xlsx: {
    rotulo: 'Simulacao de honorarios (planilha)',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
    descricao: 'Planilha XLSX com honorarios simulados por cliente.',
    parametros: ['honorario_mensal', 'quantidade_clientes (opcional)', 'imposto_pct (opcional)'],
  },
  estudo_livre: {
    rotulo: 'Estudo livre (PDF)',
    mime: 'application/pdf',
    ext: 'pdf',
    descricao: 'PDF customizado a partir da conversa (JSON: titulo, secoes, tabelas). Use gerar_estudo formato pdf.',
    parametros: ['titulo', 'secoes', 'subtitulo?', 'empresa?', 'resumo?', 'conclusao?', 'referencias?'],
  },
  estudo_livre_xlsx: {
    rotulo: 'Estudo livre (planilha)',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
    descricao: 'Planilha XLSX do estudo da conversa. Use gerar_estudo formato xlsx.',
    parametros: ['titulo', 'secoes', 'subtitulo?', 'empresa?', 'resumo?', 'conclusao?', 'referencias?'],
  },
};

const TIPOS_LISTA = Object.keys(TIPOS);

function labelRegime(r) {
  const s = String(r || '').toLowerCase();
  if (s.includes('mei')) return 'MEI';
  if (s.includes('simples')) return 'Simples Nacional';
  if (s.includes('presumido')) return 'Lucro Presumido';
  if (s.includes('real')) return 'Lucro Real';
  return r || '?';
}

async function resolverEmpresa(termo, ctx) {
  return carteira.resolverEmpresaCarteira(termo, ctx);
}

async function listarEmpresasCarteira(ctx, limite) {
  return carteira.listarEmpresasCarteira(ctx, limite);
}

function calcularLinhasHonorarios(empresas, honorarioMensal, impostoPct) {
  const pct = Number(impostoPct) || 16.3;
  const honor = Number(honorarioMensal) || 0;
  const linhas = empresas.map((e) => {
    const imposto = Math.round(honor * (pct / 100) * 100) / 100;
    const liquido = Math.round((honor - imposto) * 100) / 100;
    return {
      nome: e.nome_fantasia || e.razao_social || '?',
      regime: labelRegime(e.regime_tributario),
      honorario: honor,
      imposto,
      liquido,
    };
  });
  const totais = {
    qtd: linhas.length,
    receita: linhas.reduce((s, l) => s + l.honorario, 0),
    imposto: linhas.reduce((s, l) => s + l.imposto, 0),
    liquido: linhas.reduce((s, l) => s + l.liquido, 0),
  };
  return { linhas, totais };
}

async function renderReforma(ctx, params) {
  const empresa = await resolverEmpresa(params.empresa, ctx);
  if (!empresa) throw new Error(`Empresa nao encontrada: ${params.empresa}`);
  const motor = reformaDocV2.usarV2() ? reformaDocV2 : reformaDoc;
  const rel = await motor.gerarDocumentoPdf(ctx.userId, empresa.id, ctx.tenant?.slug);
  if (!rel?.buffer) throw new Error('Nao foi possivel montar o PDF da Reforma para esta empresa.');
  return {
    buffer: rel.buffer,
    filename: rel.nomeArquivo || `reforma-${empresa.id}.pdf`,
    mime: TIPOS.reforma_empresa.mime,
    tipo: 'reforma_empresa',
  };
}

async function renderFaturamento(ctx, params) {
  const empresa = await resolverEmpresa(params.empresa, ctx);
  if (!empresa) throw new Error(`Empresa nao encontrada: ${params.empresa}`);
  const ano = params.ano || 'todos';
  const mes = params.mes || 'todos';
  const rel = await faturamentoRel.gerarRelatorioPdf(ctx.userId, empresa.id, ano, mes, {
    tenantSlug: ctx.tenant?.slug,
  });
  if (!rel?.buffer) throw new Error('Nao foi possivel montar o relatorio de faturamento.');
  return {
    buffer: rel.buffer,
    filename: rel.nomeArquivo || `faturamento-${empresa.id}.pdf`,
    mime: TIPOS.faturamento_relatorio.mime,
    tipo: 'faturamento_relatorio',
  };
}

async function renderCarteiraPdf(ctx, params) {
  const honorario = Number(params.honorario_mensal);
  if (!honorario || honorario <= 0) throw new Error('Informe honorario_mensal (valor positivo).');
  const impostoPct = params.imposto_pct != null ? Number(params.imposto_pct) : 16.3;
  let empresas = await listarEmpresasCarteira(ctx, 0);
  const qtd = Number(params.quantidade_clientes);
  if (qtd > 0) empresas = empresas.slice(0, qtd);
  if (empresas.length === 0) throw new Error('Nenhuma empresa na carteira para simular honorarios.');
  const { linhas, totais } = calcularLinhasHonorarios(empresas, honorario, impostoPct);
  const titulo = params.titulo_interno || `Honorarios R$ ${honorario.toLocaleString('pt-BR')} ? ${empresas.length} clientes`;
  const html = await carteiraHtml.montarHtml({
    tenantSlug: ctx.tenant?.slug,
    titulo,
    honorarioMensal: honorario,
    impostoPct,
    linhas,
    totais,
    emitidoEm: new Date().toISOString(),
  });
  const buffer = await docPdf.htmlToPdf(html);
  return {
    buffer,
    filename: `honorarios-${empresas.length}clientes-${Math.round(honorario)}.pdf`,
    mime: TIPOS.carteira_honorarios.mime,
    tipo: 'carteira_honorarios',
  };
}

async function renderCarteiraXlsx(ctx, params) {
  const honorario = Number(params.honorario_mensal);
  if (!honorario || honorario <= 0) throw new Error('Informe honorario_mensal (valor positivo).');
  const impostoPct = params.imposto_pct != null ? Number(params.imposto_pct) : 16.3;
  let empresas = await listarEmpresasCarteira(ctx, 0);
  const qtd = Number(params.quantidade_clientes);
  if (qtd > 0) empresas = empresas.slice(0, qtd);
  if (empresas.length === 0) throw new Error('Nenhuma empresa na carteira para simular honorarios.');
  const { linhas, totais } = calcularLinhasHonorarios(empresas, honorario, impostoPct);
  const aoa = [
    ['Empresa', 'Regime', 'Honorario/mes', 'Imposto est.', 'Liquido est.'],
    ...linhas.map((l) => [l.nome, l.regime, l.honorario, l.imposto, l.liquido]),
    [],
    ['Total', `${totais.qtd} clientes`, totais.receita, totais.imposto, totais.liquido],
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Honorarios');
  const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  return {
    buffer,
    filename: `honorarios-${empresas.length}clientes-${Math.round(honorario)}.xlsx`,
    mime: TIPOS.carteira_honorarios_xlsx.mime,
    tipo: 'carteira_honorarios_xlsx',
  };
}

async function renderEstudoLivre(ctx, params) {
  const html = await estudoHtml.montarHtml({ tenantSlug: ctx.tenant?.slug, ...params });
  ctx.onEtapa?.({ etapa: 'gerando', texto: 'Gerando o PDF?', pct: 65 });
  const buffer = await docPdf.htmlToPdf(html);
  const titulo = params.titulo || 'Estudo';
  return {
    buffer,
    filename: estudoHtml.nomeArquivo(titulo),
    mime: TIPOS.estudo_livre.mime,
    tipo: 'estudo_livre',
  };
}

async function renderEstudoLivreXlsx(ctx, params) {
  ctx.onEtapa?.({ etapa: 'montando', texto: 'Montando planilha do estudo?', pct: 55 });
  const rendered = estudoXlsx.render(params);
  return {
    buffer: rendered.buffer,
    filename: rendered.filename,
    mime: TIPOS.estudo_livre_xlsx.mime,
    tipo: 'estudo_livre_xlsx',
  };
}

async function render(tipo, params, ctx) {
  switch (tipo) {
    case 'reforma_empresa': return renderReforma(ctx, params || {});
    case 'faturamento_relatorio': return renderFaturamento(ctx, params || {});
    case 'carteira_honorarios': return renderCarteiraPdf(ctx, params || {});
    case 'carteira_honorarios_xlsx': return renderCarteiraXlsx(ctx, params || {});
    case 'estudo_livre': return renderEstudoLivre(ctx, params || {});
    case 'estudo_livre_xlsx': return renderEstudoLivreXlsx(ctx, params || {});
    default: throw new Error(`Tipo de documento invalido: ${tipo}. Tipos: ${TIPOS_LISTA.join(', ')}.`);
  }
}

function descricaoTiposParaPrompt() {
  return TIPOS_LISTA.map((t) => `- ${t}: ${TIPOS[t].descricao} Parametros: ${TIPOS[t].parametros.join(', ')}.`).join('\n');
}

module.exports = {
  TIPOS,
  TIPOS_LISTA,
  render,
  descricaoTiposParaPrompt,
  resolverEmpresa,
};
