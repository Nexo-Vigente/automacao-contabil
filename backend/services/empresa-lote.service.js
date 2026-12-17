/**
 * Cadastro em lote a partir da "Relação de Empresas" (PDF do escritório).
 * Parser genérico: CNPJ como âncora → código/nº pasta + nome ao redor.
 *
 * Layouts cobertos:
 * - Layout com máscara: código + nome à esquerda do CNPJ.
 * - Layout compacto: CNPJ 14 dígitos colados; código colado na raiz formatada.
 * - Layout 005 / Questor-like: NOME + CNPJ14 + CÓDIGO + Situação (A/I) colados
 *   ex. `…EXEMPLO112223330001812A` → CNPJ 11.222.333/0001-81 · pasta 0002 · Ativa.
 */
const pdfTexto = require('./pdf-texto.service');
const receitaService = require('./receita.service');
const cnpjaService = require('./cnpja.service');
const empresasService = require('./empresas.service');
const { pool } = require('../config/database');
const { decryptSensitiveFields } = require('../utils/encryptFields');
const logger = require('../utils/logger');

const DELAY_MS = 400;
/** Plano free CNPJá ≈ 10 req/min — espaçar para não tomar 429. */
const DELAY_MS_CNPJA = 6500;
const MAX_ITENS = 500;

/** Máscara clássica OU 14 dígitos colados (exports sem pontuação). */
const RE_CNPJ = /\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}|(?<!\d)\d{14}(?!\d)/g;

/** Só CPF mascarado — IE (12 dígitos) e CEI soltos poluem o prefixo do próximo CNPJ. */
const RE_CPF_MASCARA = /\d{3}\.\d{3}\.\d{3}-\d{2}/g;

/**
 * Layout 005: bloco numérico colado + Situação (letra).
 * Cobre CNPJ+cód, CPF+cód e CPF+CNPJ+cód (ex. GRACIENE …33276…13879…59A).
 */
const RE_DIGITS_SIT = /(\d{12,})([A-Za-z])(?=\s|[A-Za-zÀ-ÿ]|$)/g;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function soDigitos(v) {
  return String(v || '').replace(/\D/g, '');
}

function cnpjUtil(documento) {
  const d = soDigitos(documento);
  return d.length === 14 && !/^0+$/.test(d);
}

function normalizarNumeroPasta(raw) {
  if (raw == null || raw === '') return null;
  const n = String(raw).replace(/\D/g, '');
  if (!n || n.length > 6) return null;
  return n.padStart(4, '0').slice(-6);
}

function limparNome(s) {
  let t = String(s || '').replace(/\s+/g, ' ').trim();
  const lixoInicio =
    /^(Código|Codigo|Apelido|Razão\s*Social|Razao\s*Social|Nome|Empresa|Relação|Relacao|C\.?N\.?P\.?J\.?|C\.?P\.?F\.?|C\.?E\.?I\.?|Ramo\s*de?\s*atividade|P\.?\s*Serv(?:LPN?\.?E)?|COM|IND|LPN?\.?E|SimplesN\.?E|MicroeN\.?E|ISENTA|Enq|Situa[cç][aã]o)\b[:\s.|-]*/i;
  for (let i = 0; i < 6 && lixoInicio.test(t); i++) {
    t = t.replace(lixoInicio, '').trim();
  }
  // Regime colado no fim (ex.: LTDASN / ALMEIDASN / …SimplesN.E)
  t = t.replace(/\b(LTDA|EIRELI|S\/?A|SS|ME|EPP)\s*(SN|MEI|LP|IMUNE|ISENTA)\b/gi, '$1');
  t = t.replace(/(?<=[A-Za-zÀ-ÿ])(SN|MEI|LP)$/g, '');
  t = t.replace(/\s*(SN|MEI|LP)\s*$/i, '');
  t = t.replace(/\s*(LUCRO\s*PRESUM(?:IDO)?|SimplesN\.?E|MicroeN\.?E|LPN\.?E)\s*$/gi, '');
  // Layout 005: CPF/CNPJ colado no fim do nome (antes do doc âncora)
  t = t.replace(/\s*\d{11,14}$/g, '').trim();
  t = t.replace(/\d{11,14}$/g, '').trim();
  t = t.replace(/\s+/g, ' ').trim();
  if (t.length < 2) return null;
  if (/^(página|pagina|data|total)\b/i.test(t)) return null;
  if (/^EMPRESA\s+PADR[AÃ]O\b/i.test(t)) return null;
  if (/^PADR[AÃ]O\b/i.test(t)) return null;
  return t.slice(0, 180);
}

/** CNPJ de exemplo / padrão de sistema (não cadastrar). */
function cnpjLixoSistema(documento) {
  const d = soDigitos(documento);
  if (d.length !== 14) return true;
  if (/^0+$/.test(d)) return true;
  // 22222220000100, 11111111000191, 33333333000191 (6+ dígitos iguais no início)
  if (/^(\d)\1{5}/.test(d)) return true;
  // Janela quebrada de template (ex. 33333000191999 vindo de 33333333000191…)
  if (/00019199$|00019191$/.test(d)) return true;
  return false;
}

/**
 * De um bloco só-dígitos antes da Situação, extrai doc + nº pasta.
 * Ordem: CNPJ14+cód → CPF11+cód → CPF11+CNPJ14+cód → *+CNPJ14+cód.
 */
function extrairDocCodDeDigitos(digitos) {
  const d = String(digitos || '').replace(/\D/g, '');
  if (d.length < 12) return null;

  for (let codeLen = 1; codeLen <= 6; codeLen++) {
    if (d.length < 11 + codeLen) continue;
    const code = d.slice(-codeLen);
    const before = d.slice(0, -codeLen);
    if (before.length === 14 && cnpjUtil(before) && !cnpjLixoSistema(before)) {
      return {
        documento: before,
        tipo: 'cnpj',
        numero_empresa: normalizarNumeroPasta(code),
      };
    }
    if (before.length === 11) {
      return {
        documento: before,
        tipo: 'cpf_cei',
        numero_empresa: normalizarNumeroPasta(code),
      };
    }
  }

  for (let codeLen = 1; codeLen <= 6; codeLen++) {
    if (d.length !== 11 + 14 + codeLen) continue;
    const code = d.slice(-codeLen);
    const cnpj = d.slice(11, 25);
    if (!cnpjUtil(cnpj) || cnpjLixoSistema(cnpj)) continue;
    return {
      documento: cnpj,
      tipo: 'cnpj',
      numero_empresa: normalizarNumeroPasta(code),
    };
  }

  for (let codeLen = 1; codeLen <= 6; codeLen++) {
    if (d.length < 14 + codeLen) continue;
    const code = d.slice(-codeLen);
    const before = d.slice(0, -codeLen);
    if (before.length <= 14) continue;
    const cnpj = before.slice(-14);
    if (!cnpjUtil(cnpj) || cnpjLixoSistema(cnpj)) continue;
    return {
      documento: cnpj,
      tipo: 'cnpj',
      numero_empresa: normalizarNumeroPasta(code),
    };
  }

  return null;
}

/** Detecta PDF tipo 005: razão + CNPJ14 + código + Situação (A/I) colados. */
function pareceLayoutCodigoAposDoc(texto) {
  const src = String(texto || '');
  const hitsSimples = src.match(/(?<!\d)\d{14}\d{1,6}[A-Za-z](?=\s|[A-Za-zÀ-ÿ]|$)/g) || [];
  const hitsBloco = src.match(/\d{15,}[A-Za-z](?=\s|[A-Za-zÀ-ÿ]|$)/g) || [];
  if (hitsSimples.length >= 8 || hitsBloco.length >= 8) return true;
  return /Situa[cç][aã]o/i.test(src) && (hitsSimples.length >= 3 || hitsBloco.length >= 3);
}

/** Nome à esquerda no layout 005 (corta cabeçalho de página / rótulos). */
function nomePrefixoLayout005(prefixo) {
  let p = String(prefixo || '').replace(/\u00a0/g, ' ');
  const corte = p.search(/Raz[aã]o\s*Social/i);
  if (corte >= 0) p = p.slice(corte);
  p = p.replace(/Raz[aã]o\s*Social[\s\S]*?Situa[cç][aã]o/gi, ' ');
  p = p.replace(/P[aá]gina:[\s\S]*?(?:Hora:\d{1,2}:\d{2})?/gi, ' ');
  p = p.replace(/Emiss[aã]o:\d{2}\/\d{2}\/\d{4}/gi, ' ');
  p = p.replace(/\b\d{1,2}\/\d{1,2}\b/g, ' ');
  p = p.replace(/RELA[CÇ][AÃ]O\s+DE\s+EMPRESAS/gi, ' ');
  p = p.replace(/C\.?N\.?P\.?J\.?\s*:?/gi, ' ');
  p = p.replace(/Empresa\s*:?/gi, ' ');
  p = p.replace(/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/g, ' ');
  p = p.replace(/EMPRESA\s+3\.\s*SETOR\d+A?/gi, ' ');
  p = p.replace(/EMPRESA\s+PADR[AÃ]O[^\n]*/gi, ' ');
  p = p.replace(/ESCRIT[OÓ]RIO\s+CONT[AÁ]BIL\s+LTDA/gi, ' ');
  p = p.replace(/\s+/g, ' ').trim();
  const soNome = p.match(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9\s\.\,\-\/\&()]{2,160})$/);
  return limparNome(soNome ? soNome[1] : p);
}

/**
 * Parser layout 005 / Questor-like: âncora = bloco dígitos + letra de Situação.
 */
function parseLayoutCodigoAposDoc(texto) {
  const src = String(texto || '').replace(/\u00a0/g, ' ');
  const matches = [];

  RE_DIGITS_SIT.lastIndex = 0;
  let m;
  while ((m = RE_DIGITS_SIT.exec(src)) !== null) {
    // Blocos com 6+ dígitos iguais (22222220… / 33333333…) = templates do sistema
    if (/(\d)\1{5}/.test(m[1])) continue;

    const parsed = extrairDocCodDeDigitos(m[1]);
    if (!parsed) continue;
    const num = parsed.numero_empresa ? parseInt(parsed.numero_empresa, 10) : 0;
    // Pastas 9990–9999 = templates Questor / escritório padrão
    if (num >= 9990 && num <= 9999) continue;

    const digitos = m[1];
    const rel = digitos.lastIndexOf(parsed.documento);
    const docIndex = m.index + (rel >= 0 ? rel : 0);
    matches.push({
      documento: parsed.documento,
      index: docIndex,
      end: m.index + m[0].length,
      matchStart: m.index,
      tipo: parsed.tipo,
      numero_empresa: parsed.numero_empresa,
      situacao: String(m[2] || '').toUpperCase(),
    });
  }

  matches.sort((a, b) => a.index - b.index);

  const itens = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const prevEnd = i > 0 ? matches[i - 1].end : 0;
    const nomeEnd = cur.matchStart != null ? cur.matchStart : cur.index;
    const nome = nomePrefixoLayout005(src.slice(prevEnd, nomeEnd));
    if (!nome) continue;

    itens.push({
      numero_empresa: cur.numero_empresa,
      nome_pdf: nome,
      documento: cur.documento,
      tipo: cur.tipo,
      situacao: cur.situacao || null,
    });
  }

  const seen = new Set();
  const unique = [];
  for (const it of itens) {
    if (!it.documento || seen.has(it.documento)) continue;
    seen.add(it.documento);
    unique.push(it);
  }
  return unique;
}

/**
 * A partir do trecho *antes* do documento, pega o melhor "código + nome"
 * (do fim para o início — evita capturar "1Página" do cabeçalho).
 *
 * Código deve ser seguido de letra (não dígito): evita `4 8023M…` virar nº 4
 * e o `\s*` do match antigo “comer” o espaço antes de 8023.
 */
function extrairCodigoNomeDoPrefixo(prefixo, documento) {
  const p = String(prefixo || '').replace(/\u00a0/g, ' ');
  if (!p.trim()) return { numero_empresa: null, nome_pdf: null };
  const doc = soDigitos(documento);

  // Layout compacto: código colado na raiz CNPJ formatada (ex.: 911.222.333 EXEMPLO…; 212911.222.333 EXEMPLO → 2129).
  if (doc.length === 14) {
    const raizFmt = `${doc.slice(0, 2)}.${doc.slice(2, 5)}.${doc.slice(5, 8)}`;
    const escRaiz = raizFmt.replace(/\./g, '\\.');
    const exact = p.match(new RegExp(`(?:^|[\\s|;:])(\\d{1,6})${escRaiz}\\s+([A-Za-zÀ-ÿ].+)$`));
    if (exact) {
      return {
        numero_empresa: normalizarNumeroPasta(exact[1]),
        nome_pdf: limparNome(exact[2]),
      };
    }
  }

  // Escrita Fiscal: código + CPF 11 dígitos + nome (ex: 01700000000000 EXEMPLO…)
  const cpfColado = p.match(/(?:^|[\s|;:])(\d{1,6})(\d{11})\s+([A-Za-zÀ-ÿ].+)$/);
  if (cpfColado) {
    return {
      numero_empresa: normalizarNumeroPasta(cpfColado[1]),
      nome_pdf: limparNome(cpfColado[3]),
    };
  }

  const reScan = /(?:^|[\s|;:])(\d{1,6})(?=\s*[A-Za-zÀ-ÿ])/g;
  const starts = [];
  let m;
  while ((m = reScan.exec(p)) !== null) {
    const afterCode = m.index + m[0].length;
    const nomeStart = afterCode + (p.slice(afterCode).match(/^\s*/) || [''])[0].length;
    starts.push({ code: m[1], nameStart: nomeStart });
  }

  for (let i = starts.length - 1; i >= 0; i--) {
    const s = starts[i];
    const nome = limparNome(p.slice(s.nameStart));
    if (!nome) continue;
    // cabeçalho / ruído
    if (/^(página|pagina|apelido|razão|razao|social|c\.?n\.?p\.?j|c\.?p\.?f|ramo)\b/i.test(nome)) continue;
    if (/c\.?n\.?p\.?j|apelido|razão social/i.test(nome.slice(0, 48))) continue;
    return {
      numero_empresa: normalizarNumeroPasta(s.code),
      nome_pdf: nome,
    };
  }

  const soNome = p.match(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ0-9\s\.\,\-\/\&()]{2,160})$/);
  let nome_pdf = soNome ? limparNome(soNome[1]) : null;
  // Lixo de linha anterior (CNPJ zerado / IE) — fica com o trecho final só de letras
  if (nome_pdf && (/\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}/.test(nome_pdf) || /\d{11,}/.test(nome_pdf))) {
    const tail = nome_pdf.match(/([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s\.\,\-\&()]{4,})$/);
    if (tail) nome_pdf = limparNome(tail[1]);
  }
  return {
    numero_empresa: null,
    nome_pdf,
  };
}

/**
 * Parser genérico: encontra CNPJ/CPF e deriva código + razão do texto à esquerda.
 * Não depende de um layout fixo (compacto, Domínio, Escrita Fiscal etc.).
 * Se detectar layout 005 (código+situação colados após o CNPJ), usa parser dedicado.
 */
function parseLinhasRelacao(texto) {
  if (pareceLayoutCodigoAposDoc(texto)) {
    const dedicados = parseLayoutCodigoAposDoc(texto);
    if (dedicados.length >= 3) return dedicados;
  }

  const src = String(texto || '').replace(/\u00a0/g, ' ');
  const matches = [];

  RE_CNPJ.lastIndex = 0;
  let m;
  while ((m = RE_CNPJ.exec(src)) !== null) {
    const documento = soDigitos(m[0]);
    if (!cnpjUtil(documento)) continue;
    matches.push({
      documento,
      index: m.index,
      end: m.index + m[0].length,
      tipo: 'cnpj',
    });
  }

  RE_CPF_MASCARA.lastIndex = 0;
  while ((m = RE_CPF_MASCARA.exec(src)) !== null) {
    const documento = soDigitos(m[0]);
    if (documento.length !== 11) continue;
    const overlap = matches.some((s) => m.index >= s.index && m.index < s.end);
    if (overlap) continue;
    matches.push({
      documento,
      index: m.index,
      end: m.index + m[0].length,
      tipo: 'cpf_cei',
    });
  }

  matches.sort((a, b) => a.index - b.index);

  const itens = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const prevEnd = i > 0 ? matches[i - 1].end : 0;
    const prefixo = src.slice(prevEnd, cur.index);
    const { numero_empresa, nome_pdf } = extrairCodigoNomeDoPrefixo(prefixo, cur.documento);
    const nome = nome_pdf
      || (cur.tipo === 'cnpj' ? `Empresa ${cur.documento}` : `Doc ${cur.documento}`);

    itens.push({
      numero_empresa,
      nome_pdf: nome,
      documento: cur.documento,
      tipo: cur.tipo,
    });
  }

  const seen = new Set();
  const unique = [];
  for (const it of itens) {
    if (!it.documento || seen.has(it.documento)) continue;
    seen.add(it.documento);
    unique.push(it);
  }
  return unique;
}

async function extrairDoPdfBuffer(buffer) {
  const { texto, metodo } = await pdfTexto.extrairTextoDocumento(buffer, { ext: '.pdf' });
  if (!texto || texto.trim().length < 20) {
    const err = new Error('Não consegui ler texto neste PDF (está vazio ou é imagem?).');
    err.status = 400;
    throw err;
  }
  const itens = parseLinhasRelacao(texto);
  if (!itens.length) {
    const err = new Error(
      'Não encontrei CNPJ neste PDF. Use a relação digital do sistema (com código, nome e CNPJ).'
    );
    err.status = 400;
    throw err;
  }
  if (itens.length > MAX_ITENS) {
    const err = new Error(`PDF com ${itens.length} linhas — máximo ${MAX_ITENS} por vez.`);
    err.status = 400;
    throw err;
  }
  return { itens, metodo, chars: texto.length };
}

function inferirRegimeDb(d) {
  if (d.opcao_pelo_mei) return 'mei';
  if (d.opcao_pelo_simples && !d.data_exclusao_do_simples) return 'simples_nacional';
  return 'lucro_presumido';
}

function mapearReceitaParaEmpresa(d, { numero_empresa } = {}) {
  return {
    cnpj: soDigitos(d.cnpj).slice(0, 14),
    razao_social: d.razao_social || '',
    nome_fantasia: d.nome_fantasia || null,
    porte: d.porte || null,
    codigo_porte: d.codigo_porte != null ? d.codigo_porte : null,
    natureza_juridica: d.natureza_juridica || null,
    codigo_natureza_juridica: d.codigo_natureza_juridica != null ? d.codigo_natureza_juridica : null,
    identificador_matriz_filial: d.identificador_matriz_filial != null ? d.identificador_matriz_filial : null,
    descricao_identificador_matriz_filial: d.descricao_identificador_matriz_filial || null,
    descricao_situacao_cadastral: d.descricao_situacao_cadastral || null,
    situacao_cadastral: d.situacao_cadastral != null ? d.situacao_cadastral : null,
    data_situacao_cadastral: d.data_situacao_cadastral || null,
    descricao_motivo_situacao_cadastral: d.descricao_motivo_situacao_cadastral || null,
    data_inicio_atividade: d.data_inicio_atividade || null,
    capital_social: d.capital_social != null ? Number(d.capital_social) : null,
    qualificacao_do_responsavel: d.qualificacao_do_responsavel != null ? d.qualificacao_do_responsavel : null,
    situacao_especial: d.situacao_especial || null,
    data_situacao_especial: d.data_situacao_especial || null,
    nome_cidade_no_exterior: d.nome_cidade_no_exterior || null,
    pais: d.pais || null,
    codigo_pais: d.codigo_pais != null ? d.codigo_pais : null,
    ente_federativo_responsavel: d.ente_federativo_responsavel || null,
    tipo_logradouro: d.descricao_tipo_de_logradouro || d.tipo_logradouro || null,
    logradouro: d.logradouro || null,
    numero: d.numero || null,
    complemento: d.complemento || null,
    bairro: d.bairro || null,
    municipio: d.municipio || null,
    codigo_municipio: d.codigo_municipio != null ? d.codigo_municipio : null,
    codigo_municipio_ibge: d.codigo_municipio_ibge != null ? d.codigo_municipio_ibge : null,
    uf: d.uf || null,
    cep: soDigitos(d.cep).slice(0, 8) || null,
    ddd_telefone_1: d.ddd_telefone_1 || null,
    ddd_telefone_2: d.ddd_telefone_2 || null,
    ddd_fax: d.ddd_fax || null,
    email: d.email || null,
    cnae_fiscal: d.cnae_fiscal != null ? d.cnae_fiscal : null,
    cnae_fiscal_descricao: d.cnae_fiscal_descricao || null,
    cnaes_secundarios: d.cnaes_secundarios || null,
    opcao_pelo_simples: !!d.opcao_pelo_simples,
    data_opcao_simples: d.data_opcao_pelo_simples || null,
    data_exclusao_simples: d.data_exclusao_do_simples || null,
    opcao_pelo_mei: !!d.opcao_pelo_mei,
    data_opcao_mei: d.data_opcao_pelo_mei || null,
    data_exclusao_mei: d.data_exclusao_do_mei || null,
    regime_tributario_anos: Array.isArray(d.regime_tributario) && d.regime_tributario.length
      ? d.regime_tributario
      : null,
    regime_tributario: inferirRegimeDb(d),
    qsa: Array.isArray(d.qsa) && d.qsa.length ? d.qsa : null,
    numero_empresa: numero_empresa || null,
  };
}

async function mapaCnpjsExistentes(db) {
  const r = await db.query('SELECT id, cnpj, razao_social, nome_fantasia, numero_empresa FROM empresas');
  const map = new Map();
  for (const row of r.rows) {
    const cnpj = soDigitos(row.cnpj);
    if (cnpj.length !== 14) continue;
    const dec = decryptSensitiveFields('empresas', {
      razao_social: row.razao_social,
      nome_fantasia: row.nome_fantasia,
    });
    map.set(cnpj, {
      id: row.id,
      numero_empresa: row.numero_empresa || null,
      razao_social: dec.razao_social || row.razao_social,
      nome_fantasia: dec.nome_fantasia || row.nome_fantasia,
    });
  }
  return map;
}

/**
 * Classifica cada linha: novo | ja_existe | ignorado | invalido
 */
async function classificarItens(itens, { dbPool } = {}) {
  const db = dbPool || pool;
  const existentes = await mapaCnpjsExistentes(db);
  const linhas = [];
  let novos = 0;
  let jaExiste = 0;
  let ignorados = 0;

  for (const it of itens) {
    if (it.tipo !== 'cnpj') {
      ignorados += 1;
      linhas.push({
        ...it,
        status: it.tipo === 'cpf_cei' ? 'ignorado_cpf' : 'invalido',
        motivo: it.tipo === 'cpf_cei' ? 'CPF/CEI — cadastro manual se precisar' : 'Documento inválido',
      });
      continue;
    }
    const hit = existentes.get(it.documento);
    if (hit) {
      jaExiste += 1;
      const faltaNumero = !hit.numero_empresa && it.numero_empresa;
      linhas.push({
        ...it,
        status: 'ja_existe',
        empresa_id: hit.id,
        nome_banco: hit.nome_fantasia || hit.razao_social || null,
        numero_atual: hit.numero_empresa,
        atualizar_numero: !!faltaNumero,
        motivo: faltaNumero
          ? `Já na carteira — preencher nº ${it.numero_empresa}`
          : 'Já na carteira',
      });
      continue;
    }
    novos += 1;
    linhas.push({
      ...it,
      status: 'novo',
      motivo: 'Será consultada na Receita (fonte escolhida no cadastro) e cadastrada',
    });
  }

  return {
    resumo: {
      total: linhas.length,
      novos,
      ja_existe: jaExiste,
      ignorados,
      cnpja_configurado: cnpjaService.configurado(),
    },
    linhas,
  };
}

async function previewDePdf(buffer, { dbPool } = {}) {
  const { itens, metodo, chars } = await extrairDoPdfBuffer(buffer);
  const classificado = await classificarItens(itens, { dbPool });
  return {
    metodo,
    chars,
    ...classificado,
  };
}

/**
 * Cadastra uma empresa do preview (consulta CNPJ + criar + nº pasta).
 * Body esperado: { cnpj, numero_empresa?, nome_pdf?, quadro_id?, fonte_cnpj? }
 * fonte_cnpj: brasilapi | cnpja | cnpja_cache (padrão brasilapi)
 */
async function aplicarUma(item, userId, { dbPool, quadro_id = null, fonte_cnpj = 'brasilapi' } = {}) {
  const db = dbPool || pool;
  const cnpj = soDigitos(item?.cnpj || item?.documento);
  if (cnpj.length !== 14) {
    const err = new Error('CNPJ inválido para cadastro individual.');
    err.status = 400;
    throw err;
  }

  const fonte = receitaService.normalizarFonte(item?.fonte_cnpj || fonte_cnpj);

  const existentes = await mapaCnpjsExistentes(db);
  const hit = existentes.get(cnpj);
  if (hit) {
    if (item.numero_empresa && !hit.numero_empresa) {
      await empresasService.atualizar(
        hit.id,
        userId,
        { numero_empresa: String(item.numero_empresa).trim().slice(0, 20) },
        { dbPool: db }
      );
      return {
        acao: 'numero_atualizado',
        empresa_id: hit.id,
        documento: cnpj,
        numero_empresa: item.numero_empresa,
        nome_banco: hit.nome_fantasia || hit.razao_social,
        fonte_cnpj: fonte,
      };
    }
    const err = new Error('Esta empresa já está na carteira.');
    err.status = 409;
    throw err;
  }

  const receita = await receitaService.consultarCnpj(cnpj, { fonte });
  const payload = mapearReceitaParaEmpresa(receita, {
    numero_empresa: item.numero_empresa ? String(item.numero_empresa).trim().slice(0, 20) : null,
  });
  if (!payload.razao_social) payload.razao_social = item.nome_pdf || 'Empresa';
  if (quadro_id || item.quadro_id) payload.quadro_id = quadro_id || item.quadro_id;

  const empresa = await empresasService.criar(payload, userId, { dbPool: db });
  if (payload.numero_empresa && empresa?.id) {
    try {
      await empresasService.atualizar(
        empresa.id,
        userId,
        { numero_empresa: payload.numero_empresa },
        { dbPool: db }
      );
    } catch (_) { /* coluna ausente */ }
  }

  return {
    acao: 'criada',
    empresa_id: empresa.id,
    documento: cnpj,
    numero_empresa: payload.numero_empresa,
    razao_social: empresa.razao_social || payload.razao_social,
    nome_fantasia: empresa.nome_fantasia || payload.nome_fantasia,
    fonte_cnpj: fonte,
    cnae_fiscal: payload.cnae_fiscal,
  };
}

/**
 * Aplica o lote. Por padrão só cria os `novo`; opcionalmente preenche nº nos `ja_existe`.
 */
async function aplicarDePdf(buffer, userId, {
  dbPool,
  atualizarNumeros = true,
  quadro_id = null,
  fonte_cnpj = 'brasilapi',
} = {}) {
  const db = dbPool || pool;
  const fonte = receitaService.normalizarFonte(fonte_cnpj);
  const delay = fonte === 'brasilapi' ? DELAY_MS : DELAY_MS_CNPJA;
  const preview = await previewDePdf(buffer, { dbPool: db });
  const resultados = [];
  let criadas = 0;
  let numerosAtualizados = 0;
  let erros = 0;
  let puladas = 0;

  for (const linha of preview.linhas) {
    if (linha.status === 'ignorado_cpf' || linha.status === 'invalido') {
      puladas += 1;
      resultados.push({ ...linha, acao: 'pulada' });
      continue;
    }

    if (linha.status === 'ja_existe') {
      if (atualizarNumeros && linha.atualizar_numero && linha.empresa_id) {
        try {
          await empresasService.atualizar(
            linha.empresa_id,
            userId,
            { numero_empresa: linha.numero_empresa },
            { dbPool: db }
          );
          numerosAtualizados += 1;
          resultados.push({ ...linha, acao: 'numero_atualizado' });
        } catch (err) {
          erros += 1;
          resultados.push({ ...linha, acao: 'erro', erro: err.message });
        }
      } else {
        puladas += 1;
        resultados.push({ ...linha, acao: 'pulada' });
      }
      continue;
    }

    // novo
    try {
      await sleep(delay);
      const um = await aplicarUma(
        {
          cnpj: linha.documento,
          numero_empresa: linha.numero_empresa,
          nome_pdf: linha.nome_pdf,
          fonte_cnpj: fonte,
        },
        userId,
        { dbPool: db, quadro_id, fonte_cnpj: fonte }
      );
      criadas += 1;
      resultados.push({ ...linha, ...um });
    } catch (err) {
      erros += 1;
      logger.warn('EMPRESAS_LOTE', `${linha.documento}: ${err.message}`);
      resultados.push({
        ...linha,
        acao: 'erro',
        erro: err.message || 'Falha ao cadastrar',
      });
    }
  }

  return {
    resumo: {
      ...preview.resumo,
      criadas,
      numeros_atualizados: numerosAtualizados,
      puladas,
      erros,
      fonte_cnpj: fonte,
    },
    linhas: resultados,
  };
}

module.exports = {
  parseLinhasRelacao,
  parseLayoutCodigoAposDoc,
  pareceLayoutCodigoAposDoc,
  extrairDoPdfBuffer,
  previewDePdf,
  aplicarDePdf,
  aplicarUma,
  mapearReceitaParaEmpresa,
  DELAY_MS,
  MAX_ITENS,
};
