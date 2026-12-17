/**
 * Filtro de segurança do import XML/pasta (só o que parece nota fiscal legível).
 * Não executa arquivo — só decide o que pode ir pro preview.
 */

/** Limite por arquivo (lotes municipais / NFC-e grandes). Abaixo do teto JSON do Express. */
export const FAT_IMPORT_MAX_BYTES = 28 * 1024 * 1024;

/**
 * Só aviso na UI — pasta de comércio (NFC-e) passa fácil disso.
 * NÃO corta mais a lista: tudo entra e vai em blocos.
 */
export const FAT_IMPORT_AVISO_ARQUIVOS = 8000;

/** @deprecated use FAT_IMPORT_AVISO_ARQUIVOS — mantido p/ imports antigos */
export const FAT_IMPORT_MAX_ARQUIVOS = FAT_IMPORT_AVISO_ARQUIVOS;

const EXT_PERIGOSA = /\.(exe|dll|bat|cmd|ps1|vbs|js|mjs|cjs|html?|htm|php|jar|wasm|scr|com|msi|apk|dmg|sh|py|rb|pl)$/i;

/**
 * Nome base sem path. Rejeita traversal real (`/../`) — não nomes `_.._contribuinte…`.
 * @param {string} nomeOuPath
 */
export function temTraversalPath(nomeOuPath) {
  return String(nomeOuPath || '')
    .replace(/\\/g, '/')
    .split('/')
    .some((p) => p === '..');
}

export function basenameSeguro(nomeOuPath) {
  const raw = String(nomeOuPath || '').replace(/\\/g, '/');
  if (!raw || raw.includes('\0') || temTraversalPath(raw)) return null;
  const base = raw.split('/').filter(Boolean).pop() || '';
  if (!base || base === '.' || base.startsWith('.')) return null;
  return base;
}

/**
 * Só `.xml` puro (bloqueia `nota.xml.exe`, `x.xml.js`, etc.).
 * @param {string} nomeBase
 */
export function ehNomeXmlPermitido(nomeBase) {
  if (!nomeBase || typeof nomeBase !== 'string') return false;
  if (EXT_PERIGOSA.test(nomeBase)) return false;
  if (!/\.xml$/i.test(nomeBase)) return false;
  // exatamente uma extensão final .xml (sem “.xml.algo”)
  const partes = nomeBase.toLowerCase().split('.');
  if (partes.length < 2) return false;
  if (partes[partes.length - 1] !== 'xml') return false;
  // "malware.xml.exe" → partes termina em exe (já coberto); "a.b.xml" ok
  return true;
}

/** Pacote que pode conter documentos fiscais, mas ainda não entra no parser XML. */
export function ehNomeCompactadoFiscalCandidato(nomeBase) {
  return /\.(zip|gz|gzip)$/i.test(String(nomeBase || '').trim());
}

/** Chave de acesso (44 dígitos) no nome/caminho — comum em NFC-e/NF-e. */
export function extrairChaveDoNomeArquivo(nomeOuPath) {
  const m = String(nomeOuPath || '').match(/(\d{44})/);
  return m ? m[1].toUpperCase() : null;
}

/**
 * XML de cancelamento pelo **nome** (atalho rápido).
 * A chave no nome muitas vezes é do doc de cancelamento ou da nota a cancelar —
 * NÃO usar no atalho “já no banco” nesses casos.
 *
 * Cobertura (pastas reais de importação / SIEG / SAT):
 * - `ADC…`
 * - `CFeCanc…`
 * - `CFe…-can.xml` / `N-can.xml` / qualquer `…-can.xml`
 * - `…CancNFe…` / `…-Cancelado…` / `…-Cancelada…`
 * - `Canc-…` (ex. `Canc-3525…-Nfce.xml`)
 *
 * Rede de segurança: se o nome não bater, `conteudoPareceCancelamentoFiscal`
 * ainda impede o pulo “já no banco” (FaturamentoPanel).
 */
export function ehCancelamentoSatPeloNome(nomeOuPath) {
  const base = basenameSeguro(nomeOuPath)
    || String(nomeOuPath || '').replace(/\\/g, '/').split('/').filter(Boolean).pop()
    || '';
  if (!base) return false;
  if (/^ADC/i.test(base)) return true;
  if (/^Canc[-_]/i.test(base)) return true;
  if (/CFeCanc/i.test(base)) return true;
  if (/-can\.xml$/i.test(base)) return true;
  if (/CancNFe/i.test(base)) return true;
  if (/Cancelad[oa]/i.test(base)) return true;
  return false;
}

/**
 * Sniff do conteúdo: cancelamento fiscal (não é nota de venda).
 * Usado antes de pular “já no banco” — cobre nomes atípicos.
 * @param {string} texto
 */
export function conteudoPareceCancelamentoFiscal(texto) {
  if (texto == null || typeof texto !== 'string') return false;
  const amostra = texto.slice(0, 12000);
  if (/<(?:\w+:)?CFeCanc\b/i.test(amostra)) return true;
  if (/chCanc\s*=/i.test(amostra) && /<(?:\w+:)?infCFe\b/i.test(amostra)) return true;
  if (/<(?:\w+:)?procEventoNFe\b/i.test(amostra)) {
    if (/<(?:\w+:)?tpEvento>\s*110111\s*</i.test(amostra)) return true;
    if (/<(?:\w+:)?tpEvento>\s*110112\s*</i.test(amostra)) return true;
    if (/110111|110112/.test(amostra) && /Cancelamento/i.test(amostra)) return true;
  }
  if (/<(?:\w+:)?retEvento\b/i.test(amostra) && /110111|110112/.test(amostra)) return true;
  return false;
}

/**
 * Pacote AD… do SAT em Base64 (sem tag &lt; no início).
 * O backend faz expandirAdSatSeBase64 — o front não pode barrar antes.
 */
function parecePacoteAdSatBase64(texto, nomeArquivo = '') {
  const semBom = String(texto || '').replace(/^\uFEFF/, '').trim();
  if (!semBom || semBom.startsWith('<')) return false;
  const compact = semBom.replace(/\s+/g, '');
  if (compact.length < 40 || !/^[A-Za-z0-9+/]+=*$/.test(compact)) return false;
  const base = basenameSeguro(nomeArquivo) || '';
  if (/^AD/i.test(base)) return true;
  try {
    const atobFn = typeof atob === 'function' ? atob : null;
    if (!atobFn) return /^AD/i.test(base);
    // Amostra (não decodifica MB inteiro no sniff)
    const sample = compact.length > 12000 ? compact.slice(0, 12000) : compact;
    const pad = sample.length % 4 === 0 ? sample : sample.slice(0, sample.length - (sample.length % 4));
    const decoded = atobFn(pad);
    if (/<(?:\w+:)?(?:CFe|CFeCanc|infCFe)\b/i.test(decoded)) return true;
    // gzip magic 1f 8b — deixa o backend abrir
    if (decoded.charCodeAt(0) === 0x1f && decoded.charCodeAt(1) === 0x8b) return true;
  } catch {
    /* base64 inválido */
  }
  return false;
}

/**
 * Sniff leve do conteúdo (texto XML). Rejeita binário / XXE clássico.
 * Aceita AD… SAT em Base64 (faturamento válido — backend expande).
 * @param {string} texto
 * @param {string} [nomeArquivo]
 */
export function conteudoXmlPareceSeguro(texto, nomeArquivo = '') {
  if (texto == null || typeof texto !== 'string') return { ok: false, motivo: 'Conteúdo vazio.' };
  if (!texto.replace(/^\uFEFF/, '').trim()) {
    return { ok: false, motivo: 'Arquivo vazio ou corrompido — exporte novamente no sistema emissor.', grupoErro: 'arquivo_vazio' };
  }
  if (texto.length > FAT_IMPORT_MAX_BYTES) {
    return { ok: false, motivo: `Arquivo maior que ${FAT_IMPORT_MAX_BYTES / (1024 * 1024)} MB.` };
  }
  const amostra = texto.slice(0, 8192);
  if (amostra.includes('\0')) {
    return { ok: false, motivo: 'Arquivo binário (não é XML de nota).' };
  }
  if (/<!DOCTYPE/i.test(amostra) || /<!ENTITY/i.test(amostra)) {
    return { ok: false, motivo: 'XML com DOCTYPE/ENTITY bloqueado (segurança).' };
  }
  const semBom = texto.replace(/^\uFEFF/, '').trimStart();
  if (!/^<\?xml\b/i.test(semBom) && !/^<[A-Za-z_!?/]/.test(semBom)) {
    if (parecePacoteAdSatBase64(texto, nomeArquivo)) return { ok: true };
    return { ok: false, motivo: 'Não parece XML de nota fiscal.' };
  }
  return { ok: true };
}

/**
 * Filtra FileList / Array<File> para import seguro.
 * @param {File[]} files
 * @param {{ pasta?: boolean }} opts
 */
export function filtrarArquivosImportSeguros(files, { pasta = false, formato = 'xml' } = {}) {
  const brutos = Array.from(files || []);
  const veioDePasta = pasta || brutos.some((f) => f.webkitRelativePath);
  const lista = [];
  const rejeitados = [];
  /** Arquivos da pasta que não entram (não são do formato) — listados na conferência da seleção. */
  const ignorados = [];
  for (const file of brutos) {
    const rel = file.webkitRelativePath || file.name || '';
    // Metadados do Finder não são documentos fiscais nem erros de importação.
    // Não relaxar a validação de traversal/NUL mesmo para esses nomes.
    const partes = String(rel).replace(/\\/g, '/').split('/');
    const nome = partes[partes.length - 1];
    if (veioDePasta && !temTraversalPath(rel) && !String(rel).includes('\0')
      && (nome === '.DS_Store' || nome.startsWith('._') || partes.includes('__MACOSX'))) continue;
    const base = basenameSeguro(rel);
    if (!base || temTraversalPath(rel)) {
      rejeitados.push({ nome: rel, motivo: 'Nome/caminho inválido.' });
      continue;
    }
    const texto = /\.(txt|csv)$/i.test(base) && !EXT_PERIGOSA.test(base);
    const permitido = formato === 'sp_txt'
      ? texto
      : ehNomeXmlPermitido(base) || (!veioDePasta && texto);
    if (!permitido) {
      if (!veioDePasta) rejeitados.push({ nome: rel, motivo: 'Extensão não permitida para esta importação.' });
      else ignorados.push({ nome: rel, motivo: formato === 'sp_txt' ? 'Não é .txt nem .csv.' : 'Não é arquivo .xml.' });
      continue;
    }
    if (file.size > FAT_IMPORT_MAX_BYTES) {
      rejeitados.push({ nome: rel, motivo: 'Arquivo maior que 28 MB.' });
      continue;
    }
    lista.push(file);
  }
  return { veioDePasta: !!veioDePasta, lista, rejeitados, ignorados, truncados: 0,
    totalBrutos: brutos.length, ignoradosPasta: brutos.length - lista.length - rejeitados.length };
}

function yieldUi() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Filtra a pasta em fatias para a UI não congelar depois do Upload do browser.
 * Só nomes/extensão/tamanho — não lê o conteúdo XML aqui.
 * @param {FileList|File[]} files
 * @param {{ pasta?: boolean, onProgress?: (p: { feitos: number, total: number, xml: number }) => void }} [opts]
 */
export async function filtrarArquivosImportSegurosAsync(files, { pasta = false, formato = 'xml', onProgress } = {}) {
  const total = files?.length || 0;
  const CHUNK = 80;
  const veioDePasta = !!(pasta || (total > 0 && files[0]?.webkitRelativePath));
  const aceitos = [];
  const rejeitados = [];
  const ignorados = [];
  const compactadosTodos = [];
  let compactadosQtd = 0;
  let compactadosBytes = 0;
  const compactadosAmostras = [];

  if (onProgress) onProgress({ feitos: 0, total, xml: 0 });
  await yieldUi();

  for (let i = 0; i < total; i += 1) {
    const file = files[i];
    const pathRel = (file.webkitRelativePath && String(file.webkitRelativePath)) || file.name || '';
    const base = basenameSeguro(file.name) || basenameSeguro(pathRel);
    if (base && ehNomeCompactadoFiscalCandidato(base)) {
      compactadosQtd += 1;
      compactadosBytes += Number(file.size) || 0;
      if (compactadosAmostras.length < 8) compactadosAmostras.push(pathRel || base);
      compactadosTodos.push(pathRel || base);
    } else {
      const parte = filtrarArquivosImportSeguros([file], { pasta: veioDePasta, formato });
      aceitos.push(...parte.lista);
      rejeitados.push(...parte.rejeitados);
      ignorados.push(...parte.ignorados);
    }

    if (i === 0 || (i + 1) % CHUNK === 0 || i + 1 === total) {
      if (onProgress) onProgress({ feitos: i + 1, total, xml: aceitos.length });
      await yieldUi();
    }
  }

  let truncados = 0;
  const lista = aceitos;
  // Sem corte silencioso — pasta inteira segue para montarBlocosPasta.

  return {
    veioDePasta: !!(veioDePasta || pasta),
    lista,
    rejeitados,
    ignorados,
    truncados,
    totalBrutos: total,
    ignoradosPasta: Math.max(0, total - aceitos.length - rejeitados.length),
    compactados: {
      qtd: compactadosQtd,
      bytes: compactadosBytes,
      amostras: compactadosAmostras,
      amostrasTodas: compactadosTodos,
    },
  };
}

/**
 * Cancel sem cupom/nota no banco só entra no lote de salvar se o documento
 * correspondente estiver no mesmo preview (status ok/aviso/fora).
 * Evita loop Confirmar → falha → Confirmar de novo.
 * @param {object} item
 * @param {object[]} todos
 */
export function cancelamentoPodeSalvarNoLote(item, todos) {
  if (!item || item.status !== 'cancelada') return false;
  // XML no item OU reler do File no confirm (modo leve / pasta).
  if (!(item.xml || item.conteudo) && !(item.arquivo && item._relerArquivo)) return false;

  const flagAusente = item.cupomPresente === false || item.cupomPresente === 0;
  // Preview antigo (backend ainda sem cupomPresente): detecta pelo texto.
  const texto = `${item.motivo || ''} ${item.tipoLabel || ''}`;
  const motivoAusente = !flagAusente
    && item.cupomPresente == null
    && (item.formato === 'evento_sat' || item.formato === 'evento_nfe')
    && /ainda não está no faturamento|importe também o XML|cupom ausente|sem o cupom|aplica se (o cupom|a nota) estiver/i.test(texto);

  if (flagAusente || motivoAusente) {
    const ch = String(item.chaveAcesso || '').trim().toUpperCase();
    if (!ch) return false;
    // duplicada = nota já no banco (mesmo lote / reimport) — cancel ainda aplica.
    return (todos || []).some((o) => (
      String(o.chaveAcesso || '').trim().toUpperCase() === ch
      && (o.status === 'ok' || o.status === 'aviso' || o.status === 'fora_faturamento' || o.status === 'duplicada')
    ));
  }
  return true;
}

/** Nota/evento que o botão Confirmar deve enviar. */
export function itemEntraNoConfirmImport(item, todos) {
  const temConteudo = !!(item?.xml || item?.conteudo);
  const podeReler = !!(item?.arquivo && (item?._relerArquivo || !temConteudo));
  if (!temConteudo && !podeReler) return false;
  if (item.status === 'ok' || item.status === 'aviso' || item.status === 'fora_faturamento') return true;
  if (item.status === 'cancelada') return cancelamentoPodeSalvarNoLote(item, todos);
  return false;
}
