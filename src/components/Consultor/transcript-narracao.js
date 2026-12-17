/**
 * Filtro de narracao interna da IA - oculta dumps entre colchetes no modo Normal.
 * Espelha os rotulos de ferramenta (gerundio) em ferramentas.js.
 */

const VERBOS_NARRACAO =
  'buscando|verificando|consultando|listando|executando|gerando|preparando|analisando|simulando|calculando|abrindo|lendo|pesquisando|aplicando|importando';

export function pareceDumpFerramenta(markdown) {
  return /^\[(Buscar lei|Ler lei|Buscar CNAE|Buscar na web|Listar empresas|Dados empresa|Faturamento)/i.test(
    String(markdown || '').trim(),
  );
}

const RE_VERBO_NARRACAO = new RegExp(`^(?:${VERBOS_NARRACAO})`, 'i');

/** Colchete de narracao incompleto durante streaming — ex.: "[consultando auditoria · ORL" */
export function pareceNarracaoParcial(markdown) {
  const t = String(markdown || '').trim();
  if (!t) return false;
  if (!t.startsWith('[')) return false;
  const dentro = t.slice(1).replace(/^\s+/, '');
  if (!RE_VERBO_NARRACAO.test(dentro)) return false;
  if (t.includes(']') && pareceNarracaoInterna(t)) return true;
  return !t.includes(']') || t.indexOf(']') > 0;
}

/** Narracao interna (entre colchetes ou dump de ferramenta) - oculta no modo Normal. */
export function pareceNarracaoInterna(markdown) {
  const t = String(markdown || '').trim();
  if (!t) return false;
  if (pareceDumpFerramenta(t)) return true;
  // Um ou mais blocos [....] sem texto fora (ex.: duas buscas na mesma linha)
  if (/^(\[[^\]]{2,500}\]\s*)+$/.test(t)) return true;
  if (/^\[[^\]]{2,500}\]$/.test(t)) return true;
  // Bloco único [verbo...] ocupando a linha inteira
  if (new RegExp(`^\\[(?:${VERBOS_NARRACAO})[^\\]]{0,500}\\]$`, 'i').test(t)) return true;
  // Linha que comeca com [verbo...] e segue com texto (modelo cola narracao na resposta)
  if (new RegExp(`^\\[(?:${VERBOS_NARRACAO})[^\\]]{0,500}\\]\\s+`, 'i').test(t)) return true;
  return false;
}

/** Remove blocos [consultando...] colados ao texto ou no início da linha. */
export function removerPrefixosNarracaoInterna(texto) {
  let s = String(texto || '');
  const reFechado = new RegExp(
    `(?:\\[\\s*(?:${VERBOS_NARRACAO})[^\\]]{0,500}\\]\\s*)+`,
    'gi',
  );
  s = s.replace(reFechado, '');
  const reAberto = new RegExp(
    `^\\[\\s*(?:${VERBOS_NARRACAO})[^\\]]*`,
    'i',
  );
  s = s.replace(reAberto, '');
  return s.trimStart();
}

/** Remove linhas soltas de narracao interna (ex.: [preparando importacao...]) do markdown. */
export function limparLinhasNarracaoInterna(markdown) {
  const linhas = String(markdown || '').split('\n');
  const out = [];
  for (const linha of linhas) {
    const limpa = removerPrefixosNarracaoInterna(linha);
    const t = limpa.trim();
    if (!t) continue;
    if (pareceNarracaoInterna(t)) continue;
    out.push(limpa);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Alias — limpa narracao interna (linhas inteiras + prefixos inline). */
export function limparNarracaoInterna(markdown) {
  return limparLinhasNarracaoInterna(markdown);
}
