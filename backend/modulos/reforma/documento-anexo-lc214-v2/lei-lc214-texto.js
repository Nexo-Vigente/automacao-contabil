/**
 * Texto da LC 214/2025 — extrai artigo e normaliza para HTML fino.
 * Ideia do script de estudo; sem o visual PDFKit (faixas grossas / “arquivo aberto”).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const LEI_PATH = path.join(__dirname, '../../../data/base_legal/federal/LC_214_2025.txt');

/** Arts. genéricos de alíquota-padrão — só entram se não houver artigo de redutor. */
const ARTIGOS_GENERICOS = new Set(['14', '16', '18', '41', '47', '126']);

let _leiCache = null;

function carregarLeiTexto() {
  if (_leiCache != null) return _leiCache;
  try {
    _leiCache = fs.readFileSync(LEI_PATH, 'utf8');
  } catch (_) {
    _leiCache = '';
  }
  return _leiCache;
}

function extractArtigoLei(leiText, num) {
  const n = String(num).replace(/\D/g, '');
  if (!n || !leiText) return null;
  const startRe = new RegExp(`^Art\\. ${n}\\b.*$`, 'm');
  const m = startRe.exec(leiText);
  if (!m) return null;
  const start = m.index;
  const afterHeader = leiText.slice(start + m[0].length);
  const nextIdx = afterHeader.search(/^Art\. /m);
  const body = nextIdx < 0 ? afterHeader : afterHeader.slice(0, nextIdx);
  return `${m[0]}\n${body}`.replace(/\r/g, '').trim();
}

function normalizarTextoLei(raw) {
  let t = String(raw || '').replace(/\r/g, '');
  t = t.replace(/\nCAP[IÍ]TULO[\s\S]*$/i, '');
  t = t.replace(/\nSe[cç][aã]o\b[\s\S]*$/i, '');
  t = t.replace(/\nT[IÍ]TULO\b[\s\S]*$/i, '');
  // "Parágrafo\núnico." quebrado no TXT oficial
  t = t.replace(/Par[aá]grafo\s*\n\s*[uú]nico\./gi, 'Parágrafo único.');
  t = t.replace(/([IVXLC]+)\s*[-–]\s*\n+/g, '$1 - ');
  t = t.replace(/^([a-e]\))\s*$/gm, '$1');
  t = t.replace(/([a-e]\))\s*\n+(?=[a-záàâãéêíóôõú])/gi, '$1 ');

  const lines = t.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const out = [];
  const isStruct = (s) => /^(Art\.|§\s*\d|Par[aá]grafo\s+[uú]nico|[IVXLC]+\s*-|[a-e]\))/i.test(s);

  for (const line of lines) {
    if (!out.length) {
      out.push(line);
      continue;
    }
    if (isStruct(line)) {
      out.push(line);
      continue;
    }
    out[out.length - 1] = `${out[out.length - 1]} ${line}`.replace(/\s+/g, ' ').trim();
  }

  const merged = [];
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    if (/^Art\.\s*\d+\.\s*$/i.test(cur) && i + 1 < out.length && !isStruct(out[i + 1])) {
      merged.push(`${cur} ${out[i + 1]}`.replace(/\s+/g, ' ').trim());
      i++;
      continue;
    }
    merged.push(cur);
  }
  return merged;
}

function tipoBlocoLei(linha) {
  if (/^Art\.\s*\d+/i.test(linha)) return 'artigo';
  if (/^§\s*\d+/i.test(linha) || /^Par[aá]grafo\s+[uú]nico/i.test(linha)) return 'paragrafo';
  if (/^[IVXLC]+\s*-/i.test(linha)) return 'inciso';
  if (/^[a-e]\)/i.test(linha)) return 'alinea';
  return 'texto';
}

function parseArtsDeRamo(r) {
  if (Array.isArray(r?.artigos) && r.artigos.length) {
    return r.artigos.map((a) => String(a).replace(/\D/g, '')).filter(Boolean);
  }
  const src = `${r?.artigosLabel || ''} ${r?.baseLegal || ''}`;
  const m = src.match(/\b(\d{2,3})\b/g);
  return m ? [...new Set(m.map(String))] : [];
}

/**
 * Artigo principal do ramo + relacionados (sem card vazio).
 * Redutor: 1º artigo com sessão no catálogo (ou 1º específico).
 * Sem redutor: art. 16 (alíquota única + ressalvas) + remissão 14/18.
 */
function escolherArtigoDoRamo(r, { temTese } = {}) {
  const nums = parseArtsDeRamo(r);
  const espec = nums.filter((n) => !ARTIGOS_GENERICOS.has(n));
  const redutor = (Number(r.fatorAliquota) < 1 && Number(r.fatorAliquota) >= 0)
    || Number(r.reducaoPct) > 0
    || espec.length > 0;

  if (espec.length) {
    let principal = espec[0];
    if (typeof temTese === 'function') {
      const comTese = espec.find((n) => temTese(n, r.cnae));
      if (comTese) principal = comTese;
    }
    return {
      num: principal,
      relacionados: espec.filter((n) => n !== principal),
      redutor: true,
    };
  }

  return {
    num: '16',
    relacionados: ['14', '18'],
    redutor: false,
  };
}

/**
 * Um meta por atividade (ramo), não por artigo único da empresa.
 * @param {{ ramos?: object[] }} enquadramentoLeve
 * @param {{ temTese?: (art: string, cnae: string) => boolean }} opts
 */
function cardsPorAtividade(enquadramentoLeve, opts = {}) {
  const ramos = enquadramentoLeve?.ramos || [];
  return ramos.map((r) => {
    const esc = escolherArtigoDoRamo(r, opts);
    return {
      num: esc.num,
      relacionados: esc.relacionados,
      redutor: esc.redutor,
      perfilNome: r.perfilNome || null,
      baseLegal: r.baseLegal || null,
      cnae: r.cnae || null,
      cnaeNome: r.cnaeNome || null,
      resumoTecnico: r.resumoTecnico || null,
      perfilId: r.perfilId || null,
      fatorAliquota: r.fatorAliquota,
      receitaEmissao: Number(r.receitaEmissao) || 0,
      semFaturamento: !!r.semFaturamento || !(Number(r.receitaEmissao) > 0),
    };
  });
}

/** @deprecated use cardsPorAtividade — mantido p/ scripts antigos */
function artigosDoCliente(enquadramentoLeve) {
  const cards = cardsPorAtividade(enquadramentoLeve);
  const porNum = new Map();
  for (const c of cards) {
    if (!porNum.has(c.num)) {
      porNum.set(c.num, {
        num: c.num,
        perfilNome: c.perfilNome,
        redutor: c.redutor,
        baseLegal: c.baseLegal,
      });
    } else if (c.redutor) {
      porNum.get(c.num).redutor = true;
    }
  }
  return [...porNum.values()];
}

/**
 * @returns {{ num: string, perfilNome?: string, blocos: { tipo: string, texto: string }[], ausente?: boolean }[]}
 */
function carregarTextosArtigos(artigosMeta) {
  const lei = carregarLeiTexto();
  return (artigosMeta || []).map((a) => {
    const num = String(a.num || a).replace(/\D/g, '');
    const raw = extractArtigoLei(lei, num);
    if (!raw) {
      return {
        num,
        perfilNome: a.perfilNome || null,
        baseLegal: a.baseLegal || null,
        cnae: a.cnae || null,
        cnaeNome: a.cnaeNome || null,
        relacionados: a.relacionados || [],
        redutor: !!a.redutor,
        blocos: [],
        ausente: true,
      };
    }
    const linhas = normalizarTextoLei(raw);
    const blocos = linhas.map((texto) => ({ tipo: tipoBlocoLei(texto), texto }));

    // Artigos-ponteiro (ex. 130 → Anexo III): nota explícita — o artigo da lei é curto
    const notaAnexo = notaAnexoDoArtigo(num, a.baseLegal || raw);
    if (notaAnexo) {
      blocos.push({ tipo: 'nota', texto: notaAnexo });
    }

    return {
      num,
      perfilNome: a.perfilNome || null,
      baseLegal: a.baseLegal || null,
      cnae: a.cnae || null,
      cnaeNome: a.cnaeNome || null,
      relacionados: a.relacionados || [],
      redutor: !!a.redutor,
      resumoTecnico: a.resumoTecnico || null,
      perfilId: a.perfilId || null,
      blocos,
      ausente: false,
      charsLei: raw.length,
    };
  });
}

/** Nota quando a lei remete a anexo (lista fora do artigo). */
function notaAnexoDoArtigo(num, base) {
  const n = String(num);
  const src = String(base || '');
  if (n === '130' || /Anexo\s*III/i.test(src)) {
    return 'Nota: a lista dos serviços de saúde com −60% está no Anexo III desta Lei Complementar (NBS). O art. 130 em si é o caput + parágrafo único — texto integral acima.';
  }
  if (n === '129' || /Anexo\s*II/i.test(src)) {
    return 'Nota: a lista dos serviços de educação com −60% está no Anexo II desta Lei Complementar (NBS).';
  }
  if (n === '127') {
    return 'Nota: o rol taxativo de profissionais está nos incisos I a XVIII do próprio art. 127 (texto integral acima).';
  }
  return null;
}

module.exports = {
  LEI_PATH,
  ARTIGOS_GENERICOS,
  carregarLeiTexto,
  extractArtigoLei,
  normalizarTextoLei,
  tipoBlocoLei,
  artigosDoCliente,
  cardsPorAtividade,
  escolherArtigoDoRamo,
  carregarTextosArtigos,
  parseArtsDeRamo,
  notaAnexoDoArtigo,
};
