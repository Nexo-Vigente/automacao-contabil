'use strict';

const crypto = require('crypto');
const { decodificarXml, parsearXmlRecuperavel } = require('../identificar/identificar-xml');

const nomeLocal = (no) => String(no?.localName || no?.nodeName || '').split(':').pop();
const filhos = (no) => Array.from({ length: no?.childNodes?.length || 0 }, (_, i) => no.childNodes.item(i)).filter((item) => item.nodeType === 1);
const descendentes = (no, nome) => {
  const lista = no?.getElementsByTagName?.('*');
  if (!lista) return [];
  return Array.from({ length: lista.length }, (_, i) => lista.item(i)).filter((item) => nomeLocal(item).toLowerCase() === String(nome).toLowerCase());
};
const descendentesExatos = (no, nome) => {
  const lista = no?.getElementsByTagName?.('*');
  if (!lista) return [];
  return Array.from({ length: lista.length }, (_, i) => lista.item(i)).filter((item) => nomeLocal(item) === String(nome));
};
const filho = (no, nome) => filhos(no).find((item) => nomeLocal(item).toLowerCase() === String(nome).toLowerCase()) || null;
const descendente = (no, nome) => descendentes(no, nome)[0] || null;
const textoNo = (no) => String(no?.textContent || '').trim() || null;
const textoFilho = (no, nome) => textoNo(filho(no, nome));
const texto = (no, nome) => textoNo(descendente(no, nome));
const atributo = (no, nome) => String(no?.getAttribute?.(nome) || '').trim() || null;
const digitos = (valor) => String(valor || '').replace(/\D/g, '') || null;

function analisarXml(bytes) {
  const { texto: bruto, codificacao } = decodificarXml(bytes);
  const parseado = parsearXmlRecuperavel(bruto);
  if (!parseado.documento?.documentElement || parseado.bloqueantes.length) {
    throw new Error(`XML_MALFORMADO:${parseado.bloqueantes.slice(0, 3).join('|')}`);
  }
  return { documento: parseado.documento, codificacao, reparos: parseado.reparos, avisos: parseado.avisos };
}

function centavos(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  const limpo = String(valor).trim().replace(/\s/g, '');
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  if (!/^-?\d+(?:\.\d+)?$/.test(normal)) return null;
  const negativo = normal.startsWith('-');
  const [inteiroBruto, decimal = ''] = normal.replace('-', '').split('.');
  const inteiro = BigInt(inteiroBruto || '0');
  const arredondar = Number((decimal + '000')[2]) >= 5 ? 1n : 0n;
  const total = inteiro * 100n + BigInt((decimal + '00').slice(0, 2)) + arredondar;
  const sinalizado = negativo ? -total : total;
  if (sinalizado > BigInt(Number.MAX_SAFE_INTEGER) || sinalizado < BigInt(Number.MIN_SAFE_INTEGER)) return null;
  return Number(sinalizado);
}

/** Percentual declarado ("3,27" ou "2.00") como número; null quando ausente ou inválido. */
function percentual(valor) {
  if (valor === null || valor === undefined || String(valor).trim() === '') return null;
  const limpo = String(valor).trim().replace(/\s/g, '');
  const normal = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  if (!/^-?\d+(?:\.\d+)?$/.test(normal)) return null;
  return Number(normal);
}

function dataFiscal(valor) {
  const v = String(valor || '').trim();
  if (!v) return null;
  const dataValida = (ano, mes, dia) => {
    const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
    return ano >= 1900 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= ultimoDia;
  };
  if (/^\d{6}$/.test(v)) {
    const ano = Number(v.slice(0, 4));
    const mes = Number(v.slice(4, 6));
    return dataValida(ano, mes, 1) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-01` : null;
  }
  if (/^\d{8}$/.test(v)) {
    const ano = Number(v.slice(0, 4));
    const mes = Number(v.slice(4, 6));
    const dia = Number(v.slice(6, 8));
    return dataValida(ano, mes, dia) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : null;
  }
  let partes = v.match(/^(0?[1-9]|1[0-2])\/(\d{4})$/);
  if (partes) return `${partes[2]}-${partes[1].padStart(2, '0')}-01`;
  partes = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:(T|\s)(\d{2}):(\d{2}):(\d{2})(.*)?)?$/);
  if (partes) {
    const [, a, m, d, separador, hora, minuto, segundo, sufixo = ''] = partes;
    if (!dataValida(Number(a), Number(m), Number(d))) return null;
    if (!separador) return `${a}-${m}-${d}`;
    if (Number(hora) > 23 || Number(minuto) > 59 || Number(segundo) > 59) return null;
    return `${a}-${m}-${d}T${hora}:${minuto}:${segundo}${sufixo}`;
  }
  partes = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (partes) {
    const [, d, m, a] = partes;
    if (!dataValida(Number(a), Number(m), Number(d))) return null;
    return `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  partes = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (partes) {
    const [, d, m, a, hora, minuto, segundo] = partes;
    if (!dataValida(Number(a), Number(m), Number(d))) return null;
    if (Number(hora) > 23 || Number(minuto) > 59 || Number(segundo) > 59) return null;
    return `${a}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${hora}:${minuto}:${segundo}`;
  }
  return null;
}

function hashCurto(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24);
}

function pessoa(no) {
  if (!no) return { documento: null, nome: null, inscricaoMunicipal: null };
  return {
    documento: digitos(texto(no, 'CNPJ') || texto(no, 'CPF') || texto(no, 'CpfCnpj') || texto(no, 'CPFCNPJ')),
    nome: texto(no, 'xNome') || texto(no, 'RazaoSocial') || texto(no, 'NomeRazaoSocial') || null,
    inscricaoMunicipal: texto(no, 'InscricaoMunicipal') || texto(no, 'IM') || null,
  };
}

function chaveFiscal(valor) {
  let canonica = String(valor ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!canonica) return null;
  canonica = canonica.replace(/^(?:NFE|CTE|CFE|NFS)/, '');
  return canonica || null;
}

function ausencias(campos) {
  return Object.entries(campos).filter(([, valor]) => valor === null || valor === undefined || valor === '').map(([campo]) => campo);
}

module.exports = {
  nomeLocal, filhos, descendentes, descendentesExatos, filho, descendente, textoNo, textoFilho, texto, atributo,
  digitos, chaveFiscal, analisarXml, centavos, percentual, dataFiscal, hashCurto, pessoa, ausencias,
};
