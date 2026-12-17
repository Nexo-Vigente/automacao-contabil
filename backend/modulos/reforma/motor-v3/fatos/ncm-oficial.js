/**
 * Validação do NCM contra a nomenclatura oficial.
 *
 * ## Por que existe
 *
 * Medido na carteira real: uma nota trazia o NCM `11111111` com a descrição
 * "PRODUTOS DIVERSOS". Esse código **não existe** na NCM/SH. Mas ele começa com
 * `11`, e o capítulo 11 (cereais) é citado por inteiro pelo art. 138 — então o
 * item pegou redutor de 60% sobre R$ 8.105 de receita.
 *
 * O defeito não era da base: a lei cita capítulos mesmo (31 adubos, 25 corretivos,
 * 07/10/12 sementes). O defeito era o motor aceitar como NCM qualquer sequência de
 * oito dígitos.
 *
 * NCM inexistente não é NCM. Não pode ancorar benefício nenhum.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const CAMINHO = path.join(
  __dirname, '..', '..', '..', '..', 'data', 'auditoria_fiscal', 'V3', 'ncm_universo_oficial_v2.json',
);

let cache = null;

function carregar() {
  if (cache) return cache;
  if (!fs.existsSync(CAMINHO)) {
    throw new Error(`MOTOR_LC214_NCM_OFICIAL_AUSENTE: ${CAMINHO}`);
  }
  const doc = JSON.parse(fs.readFileSync(CAMINHO, 'utf8'));
  const codigos = new Set(
    (doc.ncms || []).map((n) => String(n).replace(/\D/g, '')).filter(Boolean),
  );
  if (!codigos.size) throw new Error('MOTOR_LC214_NCM_OFICIAL_VAZIO');
  cache = Object.freeze({
    codigos,
    descricoes: doc.por_ncm || {},
    fonte: doc.fonte || null,
    vigencia: doc.data_vigencia || null,
    ato: doc.ato || null,
    total: codigos.size,
  });
  return cache;
}

function digitos(v) { return String(v == null ? '' : v).replace(/\D/g, ''); }

/** O código existe na nomenclatura vigente? */
function existe(ncm) {
  const d = digitos(ncm);
  if (d.length !== 8) return false;
  return carregar().codigos.has(d);
}

/** Descrição oficial — para o motor poder dizer o que o código realmente é. */
function descricao(ncm) {
  const d = digitos(ncm);
  const row = carregar().descricoes[d];
  return row ? String(row.descricao || '').replace(/<[^>]+>/g, '').replace(/^-+\s*/, '') : null;
}

/**
 * Valida e devolve o motivo quando reprova. O motivo vai para o relatório do
 * contador: NCM inválido na nota é achado de auditoria fiscal do cliente.
 */
function validar(ncm) {
  const d = digitos(ncm);
  if (!d) return { valido: false, ncm: null, motivo: 'NCM ausente' };
  if (d.length !== 8) {
    return { valido: false, ncm: d, motivo: `NCM com ${d.length} dígitos — a nomenclatura usa 8` };
  }
  if (!carregar().codigos.has(d)) {
    const c = carregar();
    return {
      valido: false,
      ncm: d,
      motivo: `NCM ${d} não existe na nomenclatura vigente (${c.ato || 'NCM/SH'})`,
    };
  }
  return { valido: true, ncm: d, motivo: null, descricao: descricao(d) };
}

function limparCache() { cache = null; }

module.exports = { CAMINHO, existe, descricao, validar, carregar, limparCache };
