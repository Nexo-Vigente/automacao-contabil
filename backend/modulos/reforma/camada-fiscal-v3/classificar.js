'use strict';

function normalizarSentido(valor) {
  const v = String(valor == null ? '' : valor).trim().toLowerCase();
  if (['emitida', 'saida', 'saída', 'venda'].includes(v)) return 'saida';
  if (['tomada', 'entrada', 'compra'].includes(v)) return 'entrada';
  return 'indeterminado';
}

function normalizarTipo(origem, dados = {}) {
  const candidatos = [dados.layoutDetectado, dados.layout_detectado, origem]
    .map((v) => String(v || '').trim().toLowerCase());
  if (candidatos.some((v) => v === 'nfce' || v.includes('nfc-e'))) return 'nfce';
  if (candidatos.some((v) => v === 'nfe' || v.includes('nf-e'))) return 'nfe';
  if (candidatos.some((v) => v === 'sat' || v.includes('cfe'))) return 'sat';
  if (candidatos.some((v) => v === 'nfse' || v.includes('nfs-e') || v.includes('abrasf'))) return 'nfse';
  return 'generico';
}

function classificarFamilia({ tipo, dados = {}, itens = [], codigoServico } = {}) {
  const mercadoria = ['nfe', 'nfce', 'sat'].includes(tipo)
    || itens.some((i) => i.ncm || i.cfop);
  const servico = tipo === 'nfse'
    || !!codigoServico
    || itens.some((i) => i.nbs || i.codigoServico || i.itemLc116);
  if (mercadoria && servico) return 'misto';
  if (mercadoria) return 'mercadoria';
  if (servico) return 'servico';
  const declarado = String(dados.tipoDocumento || '').toLowerCase();
  if (declarado.includes('mercadoria')) return 'mercadoria';
  if (declarado.includes('servico') || declarado.includes('serviço')) return 'servico';
  return 'indeterminado';
}

module.exports = { normalizarSentido, normalizarTipo, classificarFamilia };
