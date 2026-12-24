/**
 * Fator R (Auditoria Fiscal) — decide Anexo III vs V nas atividades sujeitas.
 *
 * Fator R = FS12 / RBT12  (folha 12 meses ÷ receita 12 meses).
 *   >= 28% → Anexo III (alíquotas menores) · < 28% → Anexo V.
 *
 * Reusa a folha do Fator R já existente (empresa_pgdas_folha_anterior +
 * sugestão via pró-labore mensal) e o RBT12 que o motor já calcula.
 * Sem folha informada → não força V: devolve anexo null (mantém III+V + aviso).
 */
const {
  parsePa,
  montarFolha12Meses,
  normalizarLinhasFolha,
  numOrZero,
  prolaboreTransmitido,
} = require('../../utils/pgdasFolhaAnterior');

const LIMITE = 0.28;

/** Carrega FS12 (folha 12 meses anteriores ao PA): salvo + sugestão de pró-labore. */
async function carregarFs12(pool, empresaId, pa) {
  let linhasSalvas = [];
  try {
    const r = await pool.query(
      'SELECT linhas FROM empresa_pgdas_folha_anterior WHERE empresa_id = $1',
      [empresaId]
    );
    linhasSalvas = normalizarLinhasFolha(r.rows[0]?.linhas || []);
  } catch {
    /* tabela ausente no schema local → sem folha salva */
  }

  const { pas } = montarFolha12Meses({ periodoApuracao: pa, linhasSalvas });

  let sugestoes = {};
  try {
    const comps = pas.map((p) => `${String(p).slice(0, 4)}-${String(p).slice(4, 6)}`);
    const r = await pool.query(
      `SELECT substring(pm.competencia::text from 1 for 7) AS comp, pm.valor, pm.inss_patronal,
              pm.status, pm.recibo
         FROM empresa_prolabore_mensal pm
         INNER JOIN empresa_socios s ON s.id = pm.socio_id
        WHERE s.empresa_id = $1
          AND substring(pm.competencia::text from 1 for 7) = ANY($2::text[])`,
      [empresaId, comps]
    );
    for (const row of r.rows) {
      const p = Number(String(row.comp).replace('-', '').slice(0, 6));
      if (!p) continue;
      const v = numOrZero(row.valor) + numOrZero(row.inss_patronal);
      const atual = sugestoes[p] || { valor: 0, transmitido: 0 };
      atual.valor = Math.round((atual.valor + v) * 100) / 100;
      // Mesma regra da folha do PGDAS: pró-labore transmitido entra sozinho.
      if (prolaboreTransmitido(row)) atual.transmitido = Math.round((atual.transmitido + v) * 100) / 100;
      sugestoes[p] = atual;
    }
  } catch {
    /* sem pró-labore → sem sugestão */
  }

  const montado = montarFolha12Meses({ periodoApuracao: pa, linhasSalvas, sugestoesPorPa: sugestoes });
  const temFolha = linhasSalvas.length > 0 || Object.keys(sugestoes).length > 0;
  return { fs12: montado.fs12, temFolha };
}

/**
 * @returns {{temFolha:boolean, fs12:number, rbt12:number, fatorR:number|null,
 *            anexo:'III'|'V'|null, limite:number, perc:number|null}}
 */
async function calcularFatorR(pool, empresaId, pa, rbt12) {
  const paNum = parsePa(pa);
  const receita = Number(rbt12) || 0;
  if (!paNum) return { temFolha: false, fs12: 0, rbt12: receita, fatorR: null, anexo: null, limite: LIMITE, perc: null };

  const { fs12, temFolha } = await carregarFs12(pool, empresaId, paNum);
  if (!temFolha || receita <= 0) {
    return { temFolha, fs12, rbt12: receita, fatorR: null, anexo: null, limite: LIMITE, perc: null };
  }
  const fatorR = fs12 / receita;
  return {
    temFolha,
    fs12,
    rbt12: receita,
    fatorR: Math.round(fatorR * 10000) / 10000,
    perc: Math.round(fatorR * 1000) / 10,
    anexo: fatorR >= LIMITE ? 'III' : 'V',
    limite: LIMITE,
  };
}

module.exports = { calcularFatorR, carregarFs12, LIMITE };
