/**
 * Evidência art. 240 (intermediação de planos) sem motor antigo / PERFIS.
 * Discriminadores: NBS 1.0910.20.00 · cClassTrib 011003 · texto inequívoco.
 */
'use strict';

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function normTxt(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function evidenciaIntermediacaoPlanosSaude({ nbs, cClassTrib, descricao } = {}) {
  const cclass = onlyDigits(cClassTrib);
  if (cclass === '011003' || cclass.endsWith('011003')) {
    return { ok: true, via: 'cClassTrib' };
  }

  const nbsDig = onlyDigits(nbs);
  if (nbsDig === '109102000' || nbsDig === '1091020' || nbsDig === '10910200') {
    return { ok: true, via: 'nbs' };
  }

  const t = normTxt(descricao);
  if (!t) return { ok: false, via: null };

  const temPlanoSaude = /planos?\s+(privad[oa]s?\s+)?(de\s+)?(assistencia\s+(a\s+)?)?saude/.test(t)
    || /planos?\s+de\s+saude/.test(t)
    || /assistencia\s+(a\s+)?saude/.test(t)
    || /plano\s+privado\s+de\s+assistencia/.test(t);
  const temIntermed = /intermediacao|corretagem|corretor|comissao|agenciamento/.test(t);
  if (temPlanoSaude && temIntermed) return { ok: true, via: 'descricao' };
  if (/corretagem\s+de\s+planos/.test(t) && /saude/.test(t)) return { ok: true, via: 'descricao' };
  return { ok: false, via: null };
}

/**
 * @returns {object|null} shape compatível com o que classificarNotaServico espera
 */
function classificarPorEvidenciaNotaV2(opts = {}) {
  const ev = evidenciaIntermediacaoPlanosSaude(opts);
  if (!ev.ok) return null;
  const fator = 0.4;
  const ref = require('../reforma-simulacao.service').aliquotaReferenciaPadrao();
  return {
    desfecho: 'enquadrado_com_redutor',
    perfilId: 'intermediacao_planos_art240',
    perfilNome: 'Intermediação de planos de assistência à saúde (art. 240 — −60%)',
    artigos: ['240', '237'],
    artigosLabel: 'art. 240',
    baseLegal: 'LC 214/2025, art. 240 · art. 237 (−60%)',
    fatorAliquota: fator,
    reducaoPct: 60,
    aliquotaReferencia: ref,
    aliquotaEfetiva: {
      total: Math.round(ref.total * fator * 100) / 100,
      cbs: Math.round(ref.cbs * fator * 100) / 100,
      ibs: Math.round(ref.ibs * fator * 100) / 100,
    },
    creditoAdquirente: true,
    hibridoCompetitivo: true,
    regimeEspecifico: true,
    simulavel: true,
    temRedutor: true,
    cnaeUsado: onlyDigits(opts.cnaeUsado) || null,
    origem: `evidencia_${ev.via}`,
    confianca: ev.via === 'descricao' ? 'media' : 'alta',
  };
}

module.exports = {
  evidenciaIntermediacaoPlanosSaude,
  classificarPorEvidenciaNotaV2,
};
