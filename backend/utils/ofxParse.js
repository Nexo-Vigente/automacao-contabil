/**
 * Parser OFX genérico (SGML/XML) — extrato bancário.
 * Suporta BANKMSGSRSV1 / STMTTRN com FITID, TRNAMT, DTPOSTED, MEMO/NAME.
 */

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function parseOfxDate(raw) {
  const s = onlyDigits(raw).slice(0, 8);
  if (s.length !== 8) return null;
  const y = s.slice(0, 4);
  const m = s.slice(4, 6);
  const d = s.slice(6, 8);
  return `${y}-${m}-${d}`;
}

function tagValue(block, tag) {
  const re = new RegExp(`<${tag}>([^<\\n]+)`, 'i');
  const m = block.match(re);
  return m ? String(m[1]).trim() : '';
}

const TRNTYPE_DEBITO = new Set([
  'DEBIT', 'CHECK', 'PAYMENT', 'CASH', 'DIRECTDEBIT', 'FEE', 'SRVCHG',
]);

function tipoMovimento(valor, trnType) {
  if (valor < 0) return 'D';
  return TRNTYPE_DEBITO.has(String(trnType || '').trim().toUpperCase()) ? 'D' : 'C';
}

function splitTransactions(conteudo) {
  const texto = String(conteudo || '');
  const parts = texto.split(/<STMTTRN>/i).slice(1);
  return parts.map((p, index) => {
    const block = p.split(/<\/STMTTRN>/i)[0] || p;
    const trnType = tagValue(block, 'TRNTYPE');
    const fitid = tagValue(block, 'FITID') || tagValue(block, 'CHECKNUM');
    const dtPosted = tagValue(block, 'DTPOSTED');
    const trnAmt = tagValue(block, 'TRNAMT');
    const memo = tagValue(block, 'MEMO') || tagValue(block, 'NAME') || tagValue(block, 'REFNUM');
    const valor = Number(String(trnAmt).replace(',', '.'));
    if (!Number.isFinite(valor) || valor === 0) return null;
    const data = parseOfxDate(dtPosted);
    if (!data) return null;
    const tipo = tipoMovimento(valor, trnType);
    const descLower = memo.toLowerCase();
    if (descLower.includes('saldo do dia') || descLower === 'saldo') return null;
    return {
      idExterno: fitid || `${data}-${valor}-${trnType}-${memo}-${index + 1}`.slice(0, 120),
      data,
      valor: Math.abs(valor),
      tipo,
      descricao: memo || trnType || 'Movimento bancário',
      trnType,
    };
  }).filter(Boolean);
}

/** Detecta instituição a partir de BANKID, ORG e FID do OFX. */
function detectarInstituicao(texto) {
  const org = tagValue(texto, 'ORG') || tagValue(texto, 'FID') || '';
  const bankRaw = tagValue(texto, 'BANKID') || '';
  const bankDigits = onlyDigits(bankRaw);

  const porTexto = [
    { re: /pagseguro|pagbank|pag\s*bank/i, codigo: '290', nome: 'PagSeguro' },
    { re: /mercado\s*pago/i, codigo: '323', nome: 'Mercado Pago' },
    { re: /nubank|nu\s*pagamentos/i, codigo: '260', nome: 'Nubank' },
    { re: /banco\s*inter/i, codigo: '077', nome: 'Banco Inter' },
    { re: /c6\s*bank/i, codigo: '336', nome: 'C6 Bank' },
    { re: /picpay/i, codigo: '380', nome: 'PicPay' },
    { re: /itau|itaú/i, codigo: '341', nome: 'Itaú' },
    { re: /bradesco/i, codigo: '237', nome: 'Bradesco' },
    { re: /santander/i, codigo: '033', nome: 'Santander' },
    { re: /banco\s*do\s*brasil|bb\b/i, codigo: '001', nome: 'Banco do Brasil' },
    { re: /caixa/i, codigo: '104', nome: 'Caixa' },
  ];

  const textoBusca = `${org} ${bankRaw}`;
  for (const item of porTexto) {
    if (item.re.test(textoBusca)) {
      return { bancoCodigo: item.codigo, bancoNome: item.nome };
    }
  }

  if (bankDigits.length >= 3) {
    const codigo = bankDigits.slice(0, 3);
    return { bancoCodigo: codigo, bancoNome: null };
  }

  return {
    bancoCodigo: bankDigits || null,
    bancoNome: org || null,
  };
}

function parseOfxAccountInfo(conteudo) {
  const texto = String(conteudo || '');
  const inst = detectarInstituicao(texto);
  return {
    bancoId: inst.bancoCodigo,
    bancoCodigo: inst.bancoCodigo,
    bancoNome: inst.bancoNome,
    agencia: tagValue(texto, 'BRANCHID'),
    conta: tagValue(texto, 'ACCTID'),
    tipoConta: tagValue(texto, 'ACCTTYPE'),
    org: tagValue(texto, 'ORG') || tagValue(texto, 'FID') || null,
  };
}

function periodoDosMovimentos(movimentos, conteudo) {
  const datas = (movimentos || []).map((m) => m.data).filter(Boolean).sort();
  let dataIni = datas[0] || null;
  let dataFim = datas[datas.length - 1] || null;
  if (!dataIni && conteudo) {
    dataIni = parseOfxDate(tagValue(conteudo, 'DTSTART'));
    dataFim = parseOfxDate(tagValue(conteudo, 'DTEND')) || dataIni;
  }
  const porCompetencia = {};
  const anosSet = new Set();
  for (const d of datas) {
    const ym = String(d).slice(0, 7);
    porCompetencia[ym] = (porCompetencia[ym] || 0) + 1;
    const y = Number(String(d).slice(0, 4));
    if (Number.isFinite(y)) anosSet.add(y);
  }
  if (dataIni) {
    const y = Number(String(dataIni).slice(0, 4));
    if (Number.isFinite(y)) anosSet.add(y);
  }
  if (dataFim) {
    const y = Number(String(dataFim).slice(0, 4));
    if (Number.isFinite(y)) anosSet.add(y);
  }
  return {
    dataIni,
    dataFim,
    total: (movimentos || []).length,
    porCompetencia,
    anos: [...anosSet].sort((a, b) => a - b),
  };
}

function periodoOfx(conteudo) {
  return periodoDosMovimentos(splitTransactions(conteudo), conteudo);
}

module.exports = {
  parseOfxDate,
  tipoMovimento,
  splitTransactions,
  parseOfxAccountInfo,
  periodoDosMovimentos,
  periodoOfx,
};
