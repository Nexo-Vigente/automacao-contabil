/**
 * Extrai fornecedor/cliente do MEMO do OFX para nome legível da subconta (padrão Domínio).
 */

// Prefixos de tipo de movimento — cobre PagSeguro ("Pix recebido - X") e
// BTG/bancos ("PIX RECEBIDO DE X", "PIX ENVIADO PARA X", "TED RECEBIDA DE X",
// "DEVOLUÇÃO DO PIX ENVIADO PARA X", "PAGAMENTO DE BOLETO ENVIADO PARA X").
const PREFIXOS_MEMO = [
  /^devolu[cç][aã]o\s+d[eoa]\s+(pix|ted|d[eé]bito|boleto)\s*(autom[aá]tico)?\s*(enviad[oa]|recebid[oa])?\s*(para|de)?\s*[-–—]?\s*/i,
  /^recebimento\s+pix[-:\s]*/i,
  /^pagamento\s+pix[-:\s]*/i,
  /^pix[_-]cred\s*/i,
  /^pix[_-]deb\s*/i,
  /^liquida[cç][aã]o\s+(de\s+)?boleto[-:\s]*/i,
  /^d[eé]bito\s+arrecada[cç][aã]o[-:\s]*/i,
  /^dep(osito)?\s+(em\s+)?dinheiro(\s+atm)?[-:\s]*/i,
  /^cesta\s+de\s+relacionamento[-:\s]*/i,
  /^pagamento\s+(de\s+)?(boleto|conta|fatura|pix)?\s*(enviad[oa]|recebid[oa])?\s*(para|de)?\s*[-–—]?\s*/i,
  /^qr\s*code\s*pix\s*(enviad[oa]|recebid[oa])?\s*(para|de)?\s*[-–—]?\s*/i,
  /^pix\s*(enviad[oa]|recebid[oa])\s*(para|de)?\s*[-–—]?\s*/i,
  /^ted\s*(enviad[oa]|recebid[oa])\s*(para|de)?\s*[-–—]?\s*/i,
  /^transfer[eê]ncia\s*(enviad[oa]|recebid[oa])?\s*(para|de)?\s*[-–—]?\s*/i,
  /^d[eé]bito\s+autom[aá]tico\s*(para|de)?\s*[-–—]?\s*/i,
  /^outros\s*[-–—]\s*/i,
  /^uso\s+de\s+/i,
];

/** Sufixos de razão social — ancorados no FIM para não comer sobrenomes
 *  (Sales, Santos, Mendes… começam com "sa"/"me" e seriam truncados). */
const SUFIXOS_RAZAO = [
  /\s+institu[ií]c[aã]o\s+de\s+pagamento.*$/i,
  /\s+tecnologia(\s+ltda)?\s*$/i,
  /\s+ltda\.?\s*$/i,
  /\s+s[./]?a\.?\s*$/i,
  /\s+me\.?\s*$/i,
  /\s+eireli\.?\s*$/i,
];

/** Nomes canônicos conhecidos (marca → como aparece no DRE) */
const CANONICO_MARCA = {
  '99 tecnologia': '99',
  '99': '99',
  '99app': '99',
  hotmart: 'HOTMART',
  cursor: 'CURSOR IA',
  'open ai': 'OPEN AI - CHAT GPT',
  'openai': 'OPEN AI - CHAT GPT',
  'chat gpt': 'OPEN AI - CHAT GPT',
  hostinger: 'HOSTINGER',
  claro: 'CLARO',
  vivo: 'VIVO',
  'nic.br': 'NIC.BR',
  'nic br': 'NIC.BR',
  'pagar.me': 'PAGAR ME',
  'pagar me': 'PAGAR ME',
  pagarme: 'PAGAR ME',
  'pix marketplace': 'PIX MARKETPLACE',
  'mercado pago': 'MERCADO PAGO',
  'receita federal': 'RECEITA FEDERAL',
  stone: 'STONE',
  sabesp: 'SABESP',
  edp: 'EDP',
  das: 'DAS',
  'simples nacional': 'DAS',
  'cesta de relacionamento': 'CESTA DE RELACIONAMENTO',
};

function normalizarChave(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function slugDeNome(nome, prefixo = 'forn') {
  const norm = normalizarChave(nome)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return `${prefixo}:${norm || 'desconhecido'}`;
}

function canonicoNome(favorecido) {
  const chave = normalizarChave(favorecido);
  if (CANONICO_MARCA[chave]) return CANONICO_MARCA[chave];
  for (const [k, v] of Object.entries(CANONICO_MARCA)) {
    if (chave.startsWith(k) || chave.includes(k)) return v;
  }
  return String(favorecido || 'SEM NOME')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function extrairFavorecido(descricao) {
  let t = String(descricao || '').trim();
  if (!t) return 'SEM NOME';

  // 1) corta metadados após "|" (BTG: "| Banco 260 | CNPJ ...", "| Mensagem ...")
  t = t.replace(/\s*\|.*$/s, '');
  // 2) corta referências de transação coladas no MEMO
  t = t.replace(/\s*-\s*qrcode\b.*$/is, '');
  t = t.replace(/\s+(SE|SCOPE|RESV|RESG)\d[A-Z0-9]*\s*$/i, '');
  // 3) remove o prefixo de tipo de movimento (dash OU "de/para")
  for (const re of PREFIXOS_MEMO) {
    t = t.replace(re, '');
  }
  // 3b) Sicredi: CPF (11) / CNPJ (14) colado na frente do nome
  t = t.replace(/^\d{14}\s+/, '');
  t = t.replace(/^\d{11}\s+/, '');
  t = t.replace(/^[\d./-]{14,18}\s+/, '');
  // 4) corta hash/código colado no fim (>=12 chars com letra E dígito)
  t = t.replace(/\s+(?=[A-Za-z0-9]*[0-9])(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{12,}\s*$/, '');
  // 5) remove sufixos de razão social (LTDA, S.A., ME…)
  for (const re of SUFIXOS_RAZAO) {
    t = t.replace(re, '');
  }
  t = t.trim();
  if (!t) t = String(descricao || '').replace(/\s*\|.*$/s, '').trim();

  return canonicoNome(t);
}

/** Parece pagamento a pessoa física (serviço), não empresa/marca conhecida */
function pareceServicoPf(descricao, favorecido) {
  const d = normalizarChave(descricao);
  if (/(hotmart|marketplace|hostinger|claro|vivo|99|nic\.?br|pagar|mercado\s*pago)/i.test(d)) {
    return false;
  }
  const f = normalizarChave(favorecido);
  const palavras = f.split(' ').filter((w) => w.length > 2);
  return palavras.length >= 2 && palavras.length <= 5 && !/(ltda|sa|me|tecnologia|marketing|imoveis)/i.test(f);
}

/** Extrai CNPJ (14 díg.) / CPF do MEMO — usado p/ detectar transferência própria. */
function tituloLegivel(nome) {
  return String(nome || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function detectarMeioPagamento(descricao) {
  const d = String(descricao || '').toLowerCase();
  if (/qr\s*code\s*pix/i.test(d)) return 'Pix';
  if (/\bpix\b/i.test(d)) return 'Pix';
  if (/\bted\b/i.test(d)) return 'TED';
  if (/boleto/i.test(d)) return 'boleto';
  if (/d[eé]bito\s+autom/i.test(d)) return 'débito automático';
  if (/transfer/i.test(d)) return 'transferência';
  return null;
}

/** Coluna `descricao_simples` / `motivo` = VARCHAR(160) — MEMO do OFX pode passar disso. */
const LIMITE_DESCRICAO_SIMPLES = 160;

function cortarDescricaoSimples(texto) {
  const s = String(texto || '').trim();
  if (!s) return s;
  if (s.length <= LIMITE_DESCRICAO_SIMPLES) return s;
  return `${s.slice(0, LIMITE_DESCRICAO_SIMPLES - 1).trimEnd()}…`;
}

/**
 * Frase curta em português claro — para UI, DRE, balancete e razão.
 * O MEMO original do banco permanece em extrato_movimento.descricao / lancamento.historico.
 */
function montarDescricaoSimples(mov, { regraNome } = {}) {
  const texto = String(mov?.descricao || '');
  const tipo = mov?.tipo;
  const fav = tituloLegivel(extrairFavorecido(texto));
  const meio = detectarMeioPagamento(texto);
  const regra = String(regraNome || '');

  let frase;
  if (regra === 'Transferência própria') frase = 'Transferência entre contas próprias';
  else if (/tarifa/i.test(regra) || /tarifa|taxa\s*banc|manuten[cç]/i.test(texto)) frase = 'Tarifa bancária';
  else if (/resgate/i.test(regra) || /resgate.*cdb|resgate\s+total/i.test(texto)) frase = 'Resgate de investimento (CDB)';
  else if (/aplica[cç][aã]o\s+cdb/i.test(regra) || (/renda\s*fixa|cdb/i.test(texto) && tipo === 'D' && !/resgate/i.test(texto))) {
    frase = 'Aplicação em investimento (CDB)';
  } else if (/juros\s+de\s+aplica/i.test(regra) || /juros\s+de\s+aplica/i.test(texto)) frase = 'Juros de aplicações';
  else if (/tributo/i.test(regra) || /receita\s*federal|dar[f]?\b|guia\s+(simples|darf)/i.test(texto)) {
    frase = `Pagamento de tributo — ${fav}`;
  } else if (/tr[aâ]nsito/i.test(regra)) frase = 'Valor em trânsito';
  else if (/devolu[cç]/i.test(texto)) {
    frase = meio ? `Estorno ${meio} — ${fav}` : `Estorno — ${fav}`;
  } else if (/s[oó]cio|pr[oó]-?labore/i.test(regra)) {
    frase = `Pagamento ao sócio — ${fav}`;
  } else if (tipo === 'C') {
    frase = meio ? `Recebimento ${meio} — ${fav}` : `Recebimento — ${fav}`;
  } else if (tipo === 'D') {
    frase = meio ? `Pagamento ${meio} — ${fav}` : `Pagamento — ${fav}`;
  } else {
    frase = fav || 'Movimento bancário';
  }
  return cortarDescricaoSimples(frase);
}

function extrairDocumento(descricao) {
  const s = String(descricao || '');
  const mCnpjLabel = s.match(/cnpj[:\s]*([\d.\/-]{14,18})/i);
  let cnpj = mCnpjLabel ? mCnpjLabel[1].replace(/\D/g, '') : '';
  const mCpfLabel = s.match(/cpf[:\s]*([\d.*-]{8,14})/i);
  let cpf = mCpfLabel ? mCpfLabel[1].replace(/[^\d*]/g, '') : '';
  if (!cnpj) {
    const soDig = s.replace(/\D/g, ' ').match(/\b(\d{14})\b/);
    if (soDig) cnpj = soDig[1];
  }
  if (!cpf) {
    const soDig = s.replace(/[^\d]/g, ' ').match(/\b(\d{11})\b/);
    if (soDig) cpf = soDig[1];
  }
  return { cnpj: cnpj.length === 14 ? cnpj : '', cpf };
}

module.exports = {
  extrairFavorecido,
  extrairDocumento,
  canonicoNome,
  slugDeNome,
  pareceServicoPf,
  normalizarChave,
  cortarDescricaoSimples,
  LIMITE_DESCRICAO_SIMPLES,
  tituloLegivel,
  detectarMeioPagamento,
  montarDescricaoSimples,
};
