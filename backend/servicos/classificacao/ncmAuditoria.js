/**
 * Descrição NCM + auditoria produto×NCM.
 */
function stripAccents(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Extrai rótulo da classe fiscal / NCM da planilha do cliente.
 * Ex.: "09021000 - CHA VERDE (...)" → "CHA VERDE (...)"
 */
function extrairLabelNcmOrigem(ncmBruto) {
  const raw = String(ncmBruto || '').trim();
  if (!raw) return '';
  const m = raw.match(/^\s*[\d.]{4,10}\s*[-–—:]\s*(.+)$/i);
  if (m) return m[1].replace(/\s+/g, ' ').trim();
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 8 && !/[a-zA-ZÀ-ú]/.test(raw)) return '';
  return raw
    .replace(/^\s*[\d.]{4,10}\s*[-–—:]?\s*/i, '')
    .replace(/^\s*\d{8}\s*[-–—:]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function descricaoOficialFraca(oficial) {
  const ofc = String(oficial || '').trim();
  if (!ofc) return true;
  if (ofc.length < 12) return true;
  // fragmento de TIPI sem contexto (só o último nível)
  if (/^[-–—\s]*Outr/i.test(ofc)) return true;
  if (/^Em (folhas|gr[aã]o|embalagens)/i.test(ofc)) return true;
  if (/^Tipo /i.test(ofc) && ofc.length < 40) return true;
  if (/^Leite$/i.test(ofc)) return true;
  return false;
}

/**
 * SEMPRE prefere o texto da planilha do cliente quando existir.
 * Senão usa a oficial da Base (mesmo fraca).
 */
function melhorDescricaoNcm(oficial, ncmBruto) {
  const origem = extrairLabelNcmOrigem(ncmBruto);
  if (origem && origem.length >= 3) return origem;
  const ofc = String(oficial || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return ofc;
}

/**
 * Cruza nome do produto × descrição NCM / capítulo.
 */
function auditarProdutoNcm(descricaoProduto, descricaoNcm, ncm) {
  const prod = stripAccents(descricaoProduto).toLowerCase();
  const ncmTxt = stripAccents(descricaoNcm).toLowerCase();
  const codigo = String(ncm || '');
  const cap = codigo.slice(0, 2);

  if (!prod || prod === '(sem descricao)') return null;

  // Falsos positivos comuns em rótulos de varejo
  const isAguaCoco = /agua\s+de\s+coco/.test(prod);
  const isCafeEmBebida = /\bcoca\b/.test(prod) && /\bcafe\b/.test(prod);
  const isSemAcucar = /sem\s+acucar/.test(prod);

  const regras = [
    {
      prod: /\b(agua|h2o)\b/,
      skip: () => isAguaCoco,
      ruim: /leite|vinho|champanh|fumo|tabaco|cha verde|\bcha\b|sorvete|cigarro|lactose/,
      msg: 'Produto parece ÁGUA, mas o NCM/descrição indica outra mercadoria',
    },
    {
      prod: /\b(coca|fanta|kuat|guarana|refrigerante|sprite|pepsi)\b/,
      ruim: /leite|fumo|tabaco|\bcha\b|vinho|sorvete|lactose/,
      msg: 'Produto parece refrigerante/bebida, NCM parece incompatível',
    },
    {
      prod: /\b(acai|açaí)\b/,
      ruim: /agua mineral|leite|fumo|\bcha\b/,
      msg: 'Produto açaí com NCM/descrição de outra mercadoria',
    },
    {
      prod: /\b(cafe|café|3 coracoes|pilao|pilão)\b/,
      skip: () => isCafeEmBebida,
      ruim: /cha verde|\bcha\b|fumo|leite|agua mineral/,
      msg: 'Produto parece CAFÉ, mas NCM/descrição indica outra mercadoria',
    },
    {
      prod: /\b(activia|iogurte|yogurt|danone|pettit)\b/,
      ruim: /leite uht|agua mineral|fumo|\bcha\b|acucar|lactose/,
      msg: 'Produto parece iogurte; NCM parece leite UHT/outra mercadoria',
    },
    {
      prod: /\b(ades)\b/,
      ruim: /leite|agua mineral|fumo/,
      msg: 'Produto ADES (bebida vegetal) com NCM de leite/água — revisar',
    },
    {
      prod: /\b(acucar)\b/,
      skip: () => isSemAcucar,
      ruim: /lactose|leite|fumo|vinho|agua mineral|cha /,
      msg: 'Produto AÇÚCAR com NCM/descrição incompatível (ex.: lactose)',
    },
    {
      prod: /\b(cerveja|vinho|whisky|vodka|champanh)\b/,
      ruim: /leite|agua mineral|fumo|\bcha\b/,
      msg: 'Produto alcoólico com NCM/descrição incompatível',
    },
    {
      prod: /\b(cigarro|fumo|malboro|marlboro|lucky|black menthol|a2 azul|a2 vermelho)\b/,
      ruim: /leite|agua|alimento|cha verde|sorvete/,
      msg: 'Produto parece tabaco, NCM/descrição incompatível',
    },
  ];

  for (const r of regras) {
    if (r.skip && r.skip()) continue;
    if (r.prod.test(prod) && r.ruim.test(ncmTxt)) return r.msg;
  }

  if (/\b(agua|h2o)\b/.test(prod) && !isAguaCoco && cap && cap !== '22') {
    if (['04', '24', '09', '17', '21', '19'].includes(cap)) {
      return `Produto parece ÁGUA, mas NCM começa com ${cap} (capítulo atípico)`;
    }
  }
  if (/\b(cafe|café|3 coracoes)\b/.test(prod) && !isCafeEmBebida && cap && cap !== '09') {
    return `Café costuma ser NCM 0901; atual ${codigo || '—'}`;
  }
  if (/\b(cafe|café|3 coracoes)\b/.test(prod) && !isCafeEmBebida && codigo.startsWith('0902')) {
    return 'Produto parece CAFÉ (0901), mas NCM é CHÁ (0902)';
  }
  if (/\b(coca|fanta|kuat|refrigerante)\b/.test(prod) && cap && cap !== '22') {
    return `Refrigerante costuma ser cap. 22; NCM atual ${codigo || '—'}`;
  }
  if (descricaoOficialFraca(descricaoNcm) && !extrairLabelNcmOrigem(descricaoNcm)) {
    // só avisa se descrição continua fragmentada
    if (/^[-–—\s]*Outr/i.test(String(descricaoNcm || ''))) {
      return 'Descrição NCM genérica (“Outros”) — conferir classificação';
    }
  }

  return null;
}

module.exports = {
  extrairLabelNcmOrigem,
  melhorDescricaoNcm,
  auditarProdutoNcm,
  descricaoOficialFraca,
};
