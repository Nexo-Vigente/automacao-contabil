/**
 * Política — o que cada estado faz com o número.
 *
 * ## A distinção que este arquivo existe para preservar
 *
 *   **Cravar**  = afirmar como fato consumado. Exige gate provado.
 *   **Simular** = mostrar o cenário que a lei prevê, com a ressalva do lado.
 *
 * A constituição auditada proíbe `calculo_sem_gate_documental` — isto é, proíbe
 * **cravar** sem prova. Ela não proíbe simular: `resultado_permitido` inclui
 * `duvida`, e o PDF sempre mostrou a alíquota do cenário com a tese embaixo.
 *
 * Confundir as duas coisas faz o motor esconder do contador o benefício que ele
 * precisa avaliar. O estado continua sendo a verdade jurídica; o número simulado é
 * a informação de trabalho.
 */
'use strict';

const estados = require('./nucleo/estado');

/**
 * Modos.
 *
 * - `simulado`    — PADRÃO. `entra` e `duvida` simulam com o fator da norma; as
 *                   condições vão como ressalva. Só `confirmado` é fato cravado.
 *                   Reproduz o que o PDF sempre fez, agora com estado explícito.
 * - `conservador` — só `confirmado` recebe fator; o resto cai no residual. Útil para
 *                   ver o piso — o que sobra se nenhuma condição for comprovada.
 * - `cravado`     — trata `condicionado`/`duvida` como fato consumado, sem ressalva.
 *                   **Viola a constituição** e avisa. Existe só para comparação.
 */
const MODOS = Object.freeze({
  simulado: {
    id: 'simulado',
    simula: ['confirmado', 'condicionado', 'duvida'],
    crava: ['confirmado'],
    rotulo: 'Simula o cenário da norma; condições ficam como ressalva',
    respeitaConstituicao: true,
  },
  conservador: {
    id: 'conservador',
    simula: ['confirmado'],
    crava: ['confirmado'],
    rotulo: 'Só o confirmado recebe fator — mostra o piso',
    respeitaConstituicao: true,
  },
  cravado: {
    id: 'cravado',
    simula: ['confirmado', 'condicionado', 'duvida'],
    crava: ['confirmado', 'condicionado', 'duvida'],
    rotulo: 'Trata condicionado e dúvida como fato consumado',
    respeitaConstituicao: false,
  },
});

const PADRAO = 'simulado';

function modo(id = PADRAO) {
  const m = MODOS[id];
  if (!m) {
    throw new Error(
      `MOTOR_LC214_POLITICA_DESCONHECIDA: "${id}" — esperado ${Object.keys(MODOS).join(' | ')}`
    );
  }
  return m;
}

/** Este estado recebe o fator da norma na simulação? */
function simula(estado, politicaId = PADRAO) {
  return modo(politicaId).simula.includes(estados.assertValido(estado));
}

/** Este estado pode ser apresentado como fato consumado, sem ressalva? */
function crava(estado, politicaId = PADRAO) {
  return modo(politicaId).crava.includes(estados.assertValido(estado));
}

/**
 * Resolve o número da parcela.
 *
 * @returns {{ fator, cravado, ressalva }}
 *  - `fator`   o que multiplica a base
 *  - `cravado` se é fato ou cenário — o PDF usa isto para decidir o selo
 *  - `ressalva` texto quando o número sai sem a prova que a lei pede
 */
function fatorEfetivo({ estado, fatorNorma, fatorResidual = 1 }, politicaId = PADRAO) {
  const m = modo(politicaId);
  const st = estados.assertValido(estado);
  const norma = fatorNorma == null ? null : Number(fatorNorma);
  const residual = fatorResidual == null ? null : Number(fatorResidual);

  if (!simula(st, politicaId)) {
    return { fator: residual, cravado: false, ressalva: null };
  }

  const ehFato = crava(st, politicaId);
  return {
    fator: norma,
    cravado: ehFato,
    // Simular é legítimo; cravar sem prova não é. A ressalva nasce no segundo caso.
    ressalva: ehFato && !estados.calculavel(st)
      ? `estado ${st} tratado como fato sob política ${m.id}, sem a prova que a lei exige`
      : null,
  };
}

module.exports = { MODOS, PADRAO, modo, simula, crava, fatorEfetivo };
