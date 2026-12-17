'use strict';

const { naturezaCfop, motivoCfopSemFamilia } = require('../../auditoria-fiscal/af-cfop-tabela');
const { alocarCentavos } = require('./alocar-centavos');

const CFOPS_DEVOLUCAO_VENDA = new Set(['1201', '1202', '1203', '1204', '2201', '2202', '2203', '2204']);

function somenteDigitos(valor) { return String(valor || '').replace(/\D/g, ''); }

function sentidoDocumento(documento, documentosEstabelecimento) {
  const emitente = somenteDigitos(documento?.emitente?.documento);
  const destinatario = somenteDigitos(documento?.destinatario?.documento);
  const emite = !!emitente && documentosEstabelecimento.has(emitente);
  const recebe = !!destinatario && documentosEstabelecimento.has(destinatario);
  if (emite && recebe) return 'interna';
  if (emite) return 'emitida';
  if (recebe) return 'tomada';
  return 'indeterminado';
}

function competenciaDocumento(documento) {
  const data = String(String(documento?.tipo || '').startsWith('nfse')
    ? (documento?.datas?.competencia || documento?.datas?.emissao || '')
    : (documento?.datas?.emissao || '')).trim();
  const match = data.match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  const mes = Number(match[2]);
  return mes >= 1 && mes <= 12 ? `${match[1]}-${match[2]}` : null;
}

function familiaBasica(documento) {
  if (String(documento?.tipo || '').startsWith('nfse') || documento?.tipo === 'cte') return 'servico';
  if (['nfce', 'cfe_sat'].includes(documento?.tipo)) return 'comercio';
  if (documento?.tipo !== 'nfe') return 'indeterminada';
  const familias = new Set((documento.itens || []).map((item) => {
    const natureza = naturezaCfop(item.cfop);
    if (natureza === 'servico') return 'servico';
    if (natureza === 'I' || natureza === 'II') return 'comercio';
    return null;
  }).filter(Boolean));
  if (familias.size > 1) return 'mista';
  return [...familias][0] || 'indeterminada';
}

function ehDevolucaoVendaEmitida(documento) {
  return documento?.identidade?.tipoOperacao === '0'
    && (documento.itens || []).some((item) => CFOPS_DEVOLUCAO_VENDA.has(somenteDigitos(item.cfop)));
}

function fragmentosMercadoria(documento, totalCentavos) {
  const itens = documento.itens || [];
  if (!itens.length) return { erro: 'ITENS_FISCAIS_AUSENTES' };
  if (itens.some((item) => !Number.isInteger(item.valorCentavos) || item.valorCentavos < 0)) return { erro: 'VALOR_DE_ITEM_AUSENTE' };
  let alocados;
  try {
    alocados = alocarCentavos(totalCentavos, itens.map((item) => ({ item, peso: item.valorCentavos })));
  } catch (erro) {
    return { erro: erro.message };
  }
  const agrupados = new Map();
  for (const alocado of alocados) {
    const cfop = somenteDigitos(alocado.item.cfop);
    const sufixo = cfop.slice(-3);
    // O CFOP sozinho não prova estes dois tratamentos:
    // - ...551 só sai da receita bruta quando o bem atende também ao requisito
    //   temporal do ativo imobilizado (desincorporação a partir do 13º mês);
    // - ...922/...116/...117 exigem vínculo para reconhecer a receita uma única
    //   vez entre faturamento e entrega futura.
    const pendenciaEspecial = sufixo === '551'
      ? 'ATIVO_IMOBILIZADO_SEM_DATA_AQUISICAO'
      : (sufixo === '922' ? 'VENDA_ENTREGA_FUTURA_SEM_VINCULO' : null);
    const natureza = pendenciaEspecial ? null : naturezaCfop(cfop);
    let categoria;
    if (natureza === 'I' || natureza === 'II') categoria = 'comercio';
    else if (natureza === 'servico') categoria = 'servico';
    else if (natureza === 'nao_receita') categoria = 'nao_receita';
    else categoria = 'indeterminada';
    if (!agrupados.has(categoria)) agrupados.set(categoria, { categoria, valorCentavos: 0, itemNumeros: [], cfops: [], pendencias: [] });
    const grupo = agrupados.get(categoria);
    grupo.valorCentavos += alocado.valorCentavos;
    grupo.itemNumeros.push(alocado.item.numero || null);
    if (cfop && !grupo.cfops.includes(cfop)) grupo.cfops.push(cfop);
    if (categoria === 'indeterminada') grupo.pendencias.push({
      codigo: pendenciaEspecial || 'CFOP_SEM_CLASSIFICACAO_SEGURA',
      cfop: cfop || null,
      motivo: pendenciaEspecial || motivoCfopSemFamilia(cfop),
    });
  }
  return { fragmentos: [...agrupados.values()].sort((a, b) => a.categoria.localeCompare(b.categoria)) };
}

module.exports = {
  sentidoDocumento, competenciaDocumento, familiaBasica, ehDevolucaoVendaEmitida,
  fragmentosMercadoria, CFOPS_DEVOLUCAO_VENDA,
};
