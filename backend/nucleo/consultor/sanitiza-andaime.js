/**
 * Sanitizador de andaime interno (instruções do modelo + refs internas).
 * Remove conteúdo que NÃO deve aparecer na UI do contador.
 *
 * O modelo precisa de [ref:N] e INSTRUÇÃO: pra funcionar.
 * Mas o contador NUNCA vê isso — sanitizamos só quando enviando pro frontend.
 */

const RE_REF = /\[ref:\s*\d+\]/gi;
const RE_REF_BARE = /\[ref\]/gi;

const PREFIXOS_INSTRUCAO = [
  'INSTRUÇÃO', 'INSTRUCAO',
  'NÃO COPIE', 'NAO COPIE',
  'NÃO INVENTE', 'NAO INVENTE',
  'NÃO EXPONHA', 'NAO EXPONHA',
];

function ehLinhaAndaime(linha) {
  const t = linha.trim().toUpperCase();
  if (!t) return false;
  for (const p of PREFIXOS_INSTRUCAO) {
    if (t.startsWith(p)) return true;
  }
  if (RE_REF.test(t) && /USE ESTE REF|NÃO MOSTRE|NAO MOSTRE/i.test(t)) return true;
  RE_REF.lastIndex = 0;
  return false;
}

/**
 * Remove tokens [ref:N], [ref], e linhas de instrução interna do texto.
 * Preserva conteúdo legível pro contador.
 */
function sanitizarSaidaUI(texto) {
  if (!texto || typeof texto !== 'string') return String(texto || '');

  let resultado = texto
    .split('\n')
    .filter(linha => !ehLinhaAndaime(linha))
    .join('\n');

  resultado = resultado
    .replace(RE_REF, '')
    .replace(RE_REF_BARE, '');

  resultado = resultado
    .replace(/\n\n\n+/g, '\n\n')
    .trim();

  return resultado;
}

/**
 * Resumo curto para exibir no card de ferramenta (UI do contador).
 * Quando CONSULTOR_DEBUG_CARDS=1 retorna null → controller usa saída completa.
 */
function resumoCard(nome, saida) {
  if (process.env.CONSULTOR_DEBUG_CARDS === '1') return null;
  const s = sanitizarSaidaUI(String(saida || ''));
  if (!s) return '(sem resultado)';
  const linhas = s.split('\n').filter(l => l.trim());
  if (linhas.length <= 3) return s;
  return linhas.slice(0, 3).join('\n') + `\n… (+${linhas.length - 3} linhas)`;
}

module.exports = { sanitizarSaidaUI, resumoCard };
