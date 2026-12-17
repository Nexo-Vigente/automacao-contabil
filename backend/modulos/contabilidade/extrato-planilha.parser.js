'use strict';

const XLSX = require('xlsx');

function normalizarCabecalho(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function dataIso(valor) {
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    return valor.toISOString().slice(0, 10);
  }
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    const p = XLSX.SSF.parse_date_code(valor);
    if (p?.y && p?.m && p?.d) {
      return `${String(p.y).padStart(4, '0')}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
    }
  }
  const texto = String(valor || '').trim();
  let m = texto.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  m = texto.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function numero(valor) {
  if (typeof valor === 'number') return valor;
  let texto = String(valor ?? '').trim().replace(/R\$\s*/gi, '').replace(/\s/g, '');
  if (!texto) return NaN;
  if (texto.includes(',') && texto.includes('.')) texto = texto.replace(/\./g, '').replace(',', '.');
  else if (texto.includes(',')) texto = texto.replace(',', '.');
  return Number(texto);
}

function acharCabecalho(linhas) {
  for (let i = 0; i < Math.min(linhas.length, 30); i += 1) {
    const cols = (linhas[i] || []).map(normalizarCabecalho);
    if (cols.includes('data') && cols.includes('descricao') && cols.includes('valor')) return i;
  }
  return -1;
}

function celula(row, mapa, nome) {
  const idx = mapa.get(nome);
  return idx == null ? null : row[idx];
}

function parsePlanilhaExtrato(buffer, arquivoNome = '') {
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Planilha bancária vazia.');
  if (buffer.length > 15 * 1024 * 1024) throw new Error('Planilha muito grande. Limite de 15 MB por arquivo.');
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true, raw: true });
  const nomeAba = wb.SheetNames[0];
  if (!nomeAba) throw new Error('A planilha não possui abas.');
  const linhas = XLSX.utils.sheet_to_json(wb.Sheets[nomeAba], { header: 1, defval: null, raw: true });
  if (linhas.length > 100000) throw new Error('Planilha muito grande. Limite de 100.000 linhas por arquivo.');
  const cabIdx = acharCabecalho(linhas);
  if (cabIdx < 0) throw new Error('Layout bancário não reconhecido. Esperado: Data, Descrição e Valor.');

  const cab = linhas[cabIdx].map(normalizarCabecalho);
  const mapa = new Map(cab.map((nome, idx) => [nome, idx]));
  const ehAsaas = mapa.has('transacao') && mapa.has('tipo de transacao') && mapa.has('tipo do lancamento');
  if (!ehAsaas) {
    throw new Error('Planilha reconhecida, mas o banco ainda não possui adaptador. No momento use o extrato Asaas ou OFX.');
  }

  const movimentos = [];
  for (let i = cabIdx + 1; i < linhas.length; i += 1) {
    const row = linhas[i] || [];
    const data = dataIso(celula(row, mapa, 'data'));
    const valorRaw = numero(celula(row, mapa, 'valor'));
    if (!data || !Number.isFinite(valorRaw) || valorRaw === 0) continue;
    const tipoLanc = normalizarCabecalho(celula(row, mapa, 'tipo do lancamento'));
    const tipo = tipoLanc === 'debito' || valorRaw < 0 ? 'D' : 'C';
    const transacao = String(celula(row, mapa, 'transacao') || '').trim();
    const descricao = String(celula(row, mapa, 'descricao') || celula(row, mapa, 'tipo de transacao') || 'Movimento Asaas').trim();
    movimentos.push({
      idExterno: transacao ? `asaas:${transacao}` : `asaas:${data}:${Math.abs(valorRaw)}:${tipo}:${i + 1}`,
      data,
      valor: Math.abs(valorRaw),
      tipo,
      descricao,
      trnType: tipo === 'D' ? 'DEBIT' : 'CREDIT',
    });
  }
  if (!movimentos.length) throw new Error('Nenhum movimento bancário válido encontrado na planilha Asaas.');
  return {
    movimentos,
    instituicao: { bancoCodigo: '461', bancoNome: 'Asaas', conta: 'planilha-asaas', agencia: null },
    layout: 'asaas',
    aba: nomeAba,
    arquivoNome,
  };
}

function escaparOfx(valor) {
  return String(valor || '').replace(/[<>]/g, ' ').replace(/[\r\n]+/g, ' ').trim();
}

function planilhaParaOfx(parse) {
  const info = parse.instituicao;
  const itens = parse.movimentos.map((m) => `<STMTTRN>
<TRNTYPE>${m.trnType}
<DTPOSTED>${m.data.replace(/-/g, '')}000000
<TRNAMT>${m.tipo === 'D' ? '-' : ''}${m.valor}
<FITID>${escaparOfx(m.idExterno)}
<MEMO>${escaparOfx(m.descricao)}
</STMTTRN>`).join('\n');
  return `<OFX><ORG>${info.bancoNome}</ORG><BANKID>${info.bancoCodigo}</BANKID><ACCTID>${info.conta}</ACCTID>${itens}</OFX>`;
}

module.exports = { parsePlanilhaExtrato, planilhaParaOfx, dataIso, numero };
