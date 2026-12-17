/**
 * EFD-Contribuições — LP cumulativo · layout Domínio (F550 consolidado + blocos A/I fechados).
 * Leiaute 006 (vigente 2025+). Ref: Guia Prático EFD-Contribuições / SPED RFB.
 */
const { onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');

const COD_VER = '006';
const COD_INC_TRIB_CUMULATIVO = '2';
/** Domínio: escrituração consolidada (IND_REG_CUM = 2). */
const IND_REG_CUM_DOMINIO = '2';
/** Domínio: IND_ATIV no 0000. */
const IND_ATIV_DOMINIO = '9';
const COD_MOD_F550 = '98';
const COD_CONT_CUM_ALIQ_BASICA = '51';
const CST_TRIBUTAVEL = '01';
/** Códigos DCTF (6 dígitos) — mesmo do MIT LP cumulativo. */
const COD_REC_PIS = '810902';
const COD_REC_COFINS = '217201';
/** Campo 12 de M200/M600 — contribuição cumulativa a recolher (detalhe M205/M605). */
const NUM_CAMPO_CUM_REC = '12';
const ALIQ_PIS = 0.0065;
const ALIQ_COFINS = 0.03;

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function spedNum(v, decimals = 2) {
  if (v === '' || v === null || v === undefined) return '';
  const n = Number(v) || 0;
  return n.toFixed(decimals).replace('.', ',');
}

function spedDate(d) {
  if (!d) return '';
  if (d instanceof Date && !Number.isNaN(d.getTime())) {
    const iso = d.toISOString().slice(0, 10);
    const [y, m, day] = iso.split('-');
    return `${day}${m}${y}`;
  }
  const s = String(d).slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}${m[2]}${m[1]}`;
  const m2 = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m2) return `${m2[1]}${m2[2]}${m2[3]}`;
  return '';
}

function periodoDatas(ano, mes) {
  const y = Number(ano);
  const m = Number(mes);
  const ultimo = new Date(y, m, 0).getDate();
  return {
    dtIni: `01${String(m).padStart(2, '0')}${y}`,
    dtFin: `${String(ultimo).padStart(2, '0')}${String(m).padStart(2, '0')}${y}`,
  };
}

const { nomeArquivoCompetencia, TIPOS } = require('./nomeArquivoFiscal');

/** Nome seguro para arquivo: RAZAO SOCIAL → RAZAO-SOCIAL */
function slugNomeEmpresa(razao) {
  return String(razao || 'EMPRESA')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .toUpperCase();
}

/** CRC no 0100 Domínio — sem prefixo UF (ex.: SP-123456/O-1 → 123456/O-1). */
function crcSped0100(crc) {
  const s = String(crc || '').trim();
  const m = s.match(/^[A-Z]{2}-(.+)$/i);
  return (m ? m[1] : s).slice(0, 15);
}

/**
 * Monta bloco 0100 só com dados explícitos do override (marca).
 * Sem .env e sem inventar endereço/CEP.
 * @param {object} override — nome, cpf/cpfDigits, crc, e para EFD: cep, logradouro, numero, bairro, codMun, fone?, email?
 */
function resolverContador(override) {
  if (!override || typeof override !== 'object') {
    const err = new Error(
      'Contador responsável ausente. Cadastre nome/CPF/CRC (e endereço com CEP) em Config. escritório → Dados.',
    );
    err.status = 422;
    err.code = 'CONTADOR_AUSENTE';
    throw err;
  }
  const nomeRaw = String(override.nome || '').trim();
  const nome = nomeRaw.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const cpf = onlyDigits(override.cpfDigits || override.cpf || '').slice(0, 11);
  const crcRaw = String(override.crc || '').trim();
  const cep = onlyDigits(override.cep || '').slice(0, 8);
  const logradouro = String(override.logradouro || '').trim().slice(0, 60);
  const numero = String(override.numero || '').trim().slice(0, 10);
  const complemento = String(override.complemento || '').trim().slice(0, 60);
  const bairro = String(override.bairro || '').trim().slice(0, 60);
  const fone = onlyDigits(override.fone || override.telefone || '').slice(0, 11);
  const email = String(override.email || '').trim().slice(0, 60);
  const codMun = String(override.codMun || '').replace(/\D/g, '').padStart(7, '0').slice(0, 7);

  const faltando = [];
  if (!nome) faltando.push('nome');
  if (cpf.length !== 11) faltando.push('CPF (11 dígitos)');
  if (!crcRaw) faltando.push('CRC');
  if (cep.length !== 8) faltando.push('CEP (8 dígitos no endereço da marca)');
  if (!logradouro) faltando.push('logradouro/endereço');
  if (!numero) faltando.push('número');
  if (!bairro) faltando.push('bairro');
  if (!/^\d{7}$/.test(codMun) || codMun === '0000000') faltando.push('código IBGE do município');
  if (faltando.length) {
    const err = new Error(
      `EFD: contador incompleto (${faltando.join(', ')}). Complete em Config. escritório → Dados (marca com endereço contendo CEP).`,
    );
    err.status = 422;
    err.code = 'CONTADOR_EFD_INCOMPLETO';
    throw err;
  }
  return {
    nome: nome.slice(0, 100),
    cpf,
    crc: crcSped0100(crcRaw),
    cep,
    logradouro,
    numero,
    complemento,
    bairro,
    fone,
    email,
    codMun,
  };
}

/** 10º dia útil do 2º mês subsequente (sem feriados) = prazo de entrega da EFD. */
function prazoEfdEntrega(ano, mes) {
  let y = Number(ano);
  let m = Number(mes) + 2;
  while (m > 12) { m -= 12; y += 1; }
  const d = new Date(y, m - 1, 1);
  let uteis = 0;
  for (;;) {
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) uteis += 1;
    if (uteis >= 10) break;
    d.setDate(d.getDate() + 1);
  }
  d.setHours(23, 59, 59, 999);
  return d;
}

/** EFD entregue fora do prazo → PVA exige o registro 0900. */
function efdForaDoPrazo(ano, mes, hoje = new Date()) {
  return hoje.getTime() > prazoEfdEntrega(ano, mes).getTime();
}

/**
 * Registro 0900 — Composição das Receitas do Período.
 * Obrigatório SÓ na entrega da original fora do prazo (Guia Prático).
 * LP Domínio: receita toda no F550 → campo 08 (Bloco F); demais blocos zerados.
 */
function pushRegistro0900(w, receita) {
  const rec = spedNum(round2(receita));
  w.push(
    '0900',
    spedNum(0), // 02 REC_TOTAL_BLOCO_A
    '',         // 03 REC_NRB_BLOCO_A
    spedNum(0), // 04 REC_TOTAL_BLOCO_C
    '',         // 05 REC_NRB_BLOCO_C
    spedNum(0), // 06 REC_TOTAL_BLOCO_D
    '',         // 07 REC_NRB_BLOCO_D
    rec,        // 08 REC_TOTAL_BLOCO_F (receita consolidada F550)
    '',         // 09 REC_NRB_BLOCO_F
    spedNum(0), // 10 REC_TOTAL_BLOCO_I
    '',         // 11 REC_NRB_BLOCO_I
    spedNum(0), // 12 REC_TOTAL_BLOCO_1 (não inclui 1900)
    '',         // 13 REC_NRB_BLOCO_1
    rec,        // 14 REC_TOTAL_PERIODO = soma 02+04+06+08+10+12
    ''          // 15 REC_TOTAL_NRB_PERIODO
  );
}

function resolverCodEstabelecimento(empresa) {
  const cod = empresa?.codigo_estabelecimento_efd || empresa?.codigo_estabelecimento || process.env.EFD_COD_ESTAB || '17';
  return String(cod).slice(0, 60);
}

class EfdWriter {
  constructor() {
    this.lines = [];
    this.counts = {};
  }

  push(reg, ...fields) {
    const body = fields.map((f) => (f === null || f === undefined ? '' : String(f))).join('|');
    this.lines.push(`|${reg}|${body}|\r\n`);
    this.counts[reg] = (this.counts[reg] || 0) + 1;
  }

  /** Bloco sem movimento: abertura IND_MOV=1 + encerramento QTD_LIN=2 */
  pushBlocoSemMovimento(openReg, closeReg) {
    this.push(openReg, '1');
    this.push(closeReg, '2');
  }

  pushBloco0Fechamento() {
    const qtd = this.lines.length + 1;
    this.push('0990', qtd);
  }

  build() {
    this.push('9001', '0');

    const excludeBloco9 = new Set(['9900', '9990', '9999']);
    const dataRegs = [];
    const seen = new Set();
    for (const line of this.lines) {
      const m = line.match(/^\|([^|]+)\|/);
      if (!m) continue;
      const reg = m[1];
      if (excludeBloco9.has(reg) || seen.has(reg) || !this.counts[reg]) continue;
      seen.add(reg);
      dataRegs.push(reg);
    }

    for (const reg of dataRegs) {
      this.push('9900', reg, this.counts[reg]);
    }

    // PVA exige totalizar 9900, 9990 e 9999 (ordem Domínio: 9990 → 9999 → meta 9900).
    const qtdReg9900 = dataRegs.length + 3;
    this.push('9900', '9990', '1');
    this.push('9900', '9999', '1');
    this.push('9900', '9900', qtdReg9900);

    // QTD_LIN_9 = 9001 + linhas 9900 + 9990 + 9999 (PVA conta até o encerramento do arquivo).
    const qtdLin9 = 1 + qtdReg9900 + 1 + 1;
    this.push('9990', qtdLin9);

    const totalArquivo = this.lines.length + 1;
    this.push('9999', totalArquivo);
    return this.lines.join('');
  }
}

/**
 * Bloco M — hierarquia PVA (Guia Prático tabela Bloco M):
 * M200 → M205 (DCTF) → M210 (detalhe CST) → M600 → M605 → M610
 * Sem movimento: só M200/M600 zerados — sem M205/M210/M605/M610.
 */
function pushBlocoMApuracao(w, receita, pisTotal, cofinsTotal, semMovimento) {
  const mStart = w.lines.length;
  w.push('M001', '0');

  const pisCons = semMovimento ? 0 : pisTotal;
  const cofCons = semMovimento ? 0 : cofinsTotal;

  w.push(
    'M200',
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(pisCons),
    spedNum(0),
    spedNum(0),
    spedNum(pisCons),
    spedNum(pisCons)
  );

  if (!semMovimento) {
    w.push('M205', NUM_CAMPO_CUM_REC, COD_REC_PIS, spedNum(pisTotal));
    w.push(
      'M210',
      COD_CONT_CUM_ALIQ_BASICA,
      spedNum(receita),
      spedNum(receita),
      spedNum(0),
      spedNum(0),
      spedNum(receita),
      spedNum(0.65, 4),
      '',
      '',
      spedNum(pisTotal),
      spedNum(0),
      spedNum(0),
      spedNum(0),
      spedNum(0),
      spedNum(pisTotal)
    );
  }

  w.push(
    'M600',
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(0),
    spedNum(cofCons),
    spedNum(0),
    spedNum(0),
    spedNum(cofCons),
    spedNum(cofCons)
  );

  if (!semMovimento) {
    w.push('M605', NUM_CAMPO_CUM_REC, COD_REC_COFINS, spedNum(cofinsTotal));
    w.push(
      'M610',
      COD_CONT_CUM_ALIQ_BASICA,
      spedNum(receita),
      spedNum(receita),
      spedNum(0),
      spedNum(0),
      spedNum(receita),
      spedNum(3, 4),
      '',
      '',
      spedNum(cofinsTotal),
      spedNum(0),
      spedNum(0),
      spedNum(0),
      spedNum(0),
      spedNum(cofinsTotal)
    );
  }

  const mLines = w.lines.length - mStart + 1;
  w.push('M990', mLines);
}

/** Bloco F — receita consolidada (padrão Domínio LP serviços). */
function pushBlocoFComMovimento(w, cnpj, receita, pisTotal, cofinsTotal) {
  const fStart = w.lines.length;
  w.push('F001', '0');
  w.push('F010', cnpj);
  w.push(
    'F550',
    spedNum(receita),
    CST_TRIBUTAVEL,
    spedNum(0),
    spedNum(receita),
    spedNum(0.65, 4),
    spedNum(pisTotal),
    CST_TRIBUTAVEL,
    spedNum(0),
    spedNum(receita),
    spedNum(3, 4),
    spedNum(cofinsTotal),
    COD_MOD_F550,
    '',
    '',
    ''
  );
  const fLines = w.lines.length - fStart + 1;
  w.push('F990', fLines);
}

/** Bloco 1 — receita bruta consolidada (1900), padrão Domínio. */
function pushBloco1ComMovimento(w, cnpj, receita) {
  const b1Start = w.lines.length;
  w.push('1001', '0');
  w.push(
    '1900',
    cnpj,
    COD_MOD_F550,
    '1',
    '',
    '00',
    spedNum(receita),
    '2',
    CST_TRIBUTAVEL,
    CST_TRIBUTAVEL,
    '',
    '',
    ''
  );
  const b1Lines = w.lines.length - b1Start + 1;
  w.push('1990', b1Lines);
}

/**
 * @param {object} params
 * @param {object} params.empresa
 * @param {number} params.ano
 * @param {number} params.mes
 * @param {Array} params.notas — notas ativas do faturamento
 * @param {object} params.totais — { receita, pis, cofins }
 */
function buildEfdContribuicoesLp({ empresa, ano, mes, notas, totais, contadorOverride }) {
  const cnpj = onlyDigits(empresa.cnpj).slice(0, 14);
  if (cnpj.length !== 14) {
    const err = new Error('CNPJ da empresa inválido.');
    err.status = 400;
    throw err;
  }

  const codMun = String(empresa.codigo_municipio_ibge || '').padStart(7, '0').slice(0, 7);
  if (!codMun || codMun === '0000000') {
    const err = new Error('Código IBGE do município (codigo_municipio_ibge) não cadastrado na empresa.');
    err.status = 400;
    throw err;
  }

  const { dtIni, dtFin } = periodoDatas(ano, mes);
  const contador = resolverContador(contadorOverride);
  const w = new EfdWriter();

  const razao = (empresa.razao_social || empresa.nome_fantasia || 'EMPRESA').slice(0, 100);
  const uf = String(empresa.uf || 'SP').slice(0, 2).toUpperCase();

  // ── Bloco 0 ──────────────────────────────────────────────────────────────
  w.push(
    '0000',
    COD_VER,
    '0',
    '',
    '',
    dtIni,
    dtFin,
    razao,
    cnpj,
    uf,
    codMun,
    '',
    '00',
    IND_ATIV_DOMINIO
  );
  w.push('0001', '0');
  w.push(
    '0100',
    contador.nome,
    contador.cpf,
    contador.crc,
    '',
    contador.cep,
    contador.logradouro,
    contador.numero,
    contador.complemento,
    contador.bairro,
    contador.fone,
    '',
    contador.email,
    contador.codMun
  );
  w.push('0110', COD_INC_TRIB_CUMULATIVO, '', '1', IND_REG_CUM_DOMINIO);

  const notasAtivas = (notas || []).filter((n) => n.situacao !== 'cancelada' && Number(n.valorServico) > 0);
  const receitaNotas = notasAtivas.reduce((s, n) => s + Number(n.valorServico), 0);
  const receita = round2(totais?.receita ?? receitaNotas);
  const semMovimento = receita <= 0;

  if (semMovimento) {
    const mesRefer = `${String(mes).padStart(2, '0')}${ano}`;
    w.push('0120', mesRefer, '04');
  } else {
    w.push(
      '0140',
      resolverCodEstabelecimento(empresa),
      razao,
      cnpj,
      uf,
      '',
      codMun,
      empresa.inscricao_municipal || '',
      ''
    );
  }

  const foraPrazo = efdForaDoPrazo(ano, mes);
  if (foraPrazo) pushRegistro0900(w, receita);

  w.pushBloco0Fechamento();

  // ── Bloco A — fechado (Domínio não detalha NFS-e no A; receita vai no F550) ─
  w.pushBlocoSemMovimento('A001', 'A990');

  // ── Blocos C, D — sem movimento ──────────────────────────────────────────
  w.pushBlocoSemMovimento('C001', 'C990');
  w.pushBlocoSemMovimento('D001', 'D990');

  // ── Bloco F — consolidado (com movimento) ou fechado ─────────────────────
  const pisTotal = round2(totais?.pis ?? receita * ALIQ_PIS);
  const cofinsTotal = round2(totais?.cofins ?? receita * ALIQ_COFINS);
  if (semMovimento) {
    w.pushBlocoSemMovimento('F001', 'F990');
  } else {
    pushBlocoFComMovimento(w, cnpj, receita, pisTotal, cofinsTotal);
  }

  // ── Bloco I — fechado (padrão Domínio) ───────────────────────────────────
  w.pushBlocoSemMovimento('I001', 'I990');

  // ── Bloco M — apuração PIS/COFINS ─────────────────────────────────────────
  pushBlocoMApuracao(w, receita, pisTotal, cofinsTotal, semMovimento);

  // ── Bloco 1 — 1900 com movimento; fechado sem movimento ────────────────────
  if (semMovimento) {
    w.pushBlocoSemMovimento('1001', '1990');
  } else {
    pushBloco1ComMovimento(w, cnpj, receita);
  }

  // ── Bloco 9 — encerramento ───────────────────────────────────────────────
  const conteudo = w.build();
  const competencia = `${ano}${String(mes).padStart(2, '0')}`;
  const nomeArquivo = nomeArquivoCompetencia(TIPOS.IMPOSTO_EFD, empresa, competencia, 'txt');

  const resultado = {
    conteudo,
    nomeArquivo,
    competencia,
    semMovimento,
    totais: { receita, pis: pisTotal, cofins: cofinsTotal, qtdNotas: notasAtivas.length },
    versaoLeiaute: COD_VER,
  };

  const estrutura = validarEstruturaEfd({ ...resultado, ano, mes, totais: resultado.totais });
  if (!estrutura.ok) {
    const err = new Error(`EFD estrutura inválida: ${estrutura.erros.join(' ')}`);
    err.status = 500;
    throw err;
  }

  return resultado;
}

function parseLinhasEfd(conteudo) {
  return conteudo.split(/\r?\n/).filter(Boolean);
}

function parseRegs(conteudo) {
  return parseLinhasEfd(conteudo).map((l) => {
    const parts = l.split('|').filter((_, i, a) => i > 0 && i < a.length - 1);
    return parts[0];
  });
}

function countCampos(linha) {
  return linha.split('|').filter((_, i, a) => i > 0 && i < a.length - 1).length;
}

function parseCampos(linha) {
  return linha.split('|').filter((_, i, a) => i > 0 && i < a.length - 1);
}

function parseSpedValor(v) {
  if (v === '' || v === null || v === undefined) return 0;
  return Number(String(v).replace(',', '.')) || 0;
}

/** Qtd. campos por registro — Guia Prático EFD-Contribuições leiaute 006 (LP Domínio). */
const LEIAUTE_CAMPOS_LP = {
  '0000': 14,
  '0001': 2,
  '0100': 14,
  '0110': 5,
  '0120': 3,
  '0140': 9,
  '0900': 15,
  '0990': 2,
  A001: 2,
  A990: 2,
  C001: 2,
  C990: 2,
  D001: 2,
  D990: 2,
  F001: 2,
  F010: 2,
  F550: 16,
  F990: 2,
  I001: 2,
  I990: 2,
  M001: 2,
  M205: 4,
  M210: 16,
  M200: 13,
  M605: 4,
  M610: 16,
  M600: 13,
  M990: 2,
  '1001': 2,
  '1900': 13,
  '1990': 2,
  '9001': 2,
  '9900': 3,
  '9990': 2,
  '9999': 2,
};

const REGS_UNICOS = [
  '0000', '0001', '0100', '0110', '0900', '0990', 'A001', 'A990', 'C001', 'C990',
  'D001', 'D990', 'F001', 'F990', 'I001', 'I990', 'M001', 'M200', 'M205', 'M210',
  'M600', 'M605', 'M610', 'M990', '1001', '1990', '9001', '9990', '9999',
];

function validarCamposRegistro(linhas, reg, qtdEsperada, erros) {
  const matches = linhas.filter((l) => l.startsWith(`|${reg}|`));
  for (const linha of matches) {
    const qtd = countCampos(linha);
    if (qtd !== qtdEsperada) {
      erros.push(`${reg}: esperado ${qtdEsperada} campos, obtido ${qtd}.`);
    }
  }
}

function validarBlocoSemMovimento(linhas, openReg, closeReg, erros) {
  const abertura = linhas.find((l) => l.startsWith(`|${openReg}|`));
  const fechamento = linhas.find((l) => l.startsWith(`|${closeReg}|`));
  if (!abertura || parseCampos(abertura)[1] !== '1') {
    erros.push(`${openReg} deve ter IND_MOV=1 (bloco sem movimento).`);
  }
  if (!fechamento || parseCampos(fechamento)[1] !== '2') {
    erros.push(`${closeReg} deve ter QTD_LIN=2 (abertura + fechamento).`);
  }
}

function validarDatasPeriodo(campos0000, ano, mes, erros) {
  const dtIni = campos0000[5];
  const dtFin = campos0000[6];
  const m = String(mes).padStart(2, '0');
  const ultimo = new Date(Number(ano), Number(mes), 0).getDate();
  const esperadoIni = `01${m}${ano}`;
  const esperadoFin = `${String(ultimo).padStart(2, '0')}${m}${ano}`;
  if (dtIni !== esperadoIni) erros.push(`0000 DT_INI esperado ${esperadoIni}, obtido ${dtIni}.`);
  if (dtFin !== esperadoFin) erros.push(`0000 DT_FIN esperado ${esperadoFin}, obtido ${dtFin}.`);
}

/** Conferência F550 ↔ bloco M (layout Domínio). */
function validarConferenciaF550(linhas, erros, { receita, pis, cofins } = {}) {
  const lF550 = linhas.find((l) => l.startsWith('|F550|'));
  if (!lF550) return null;

  const c = parseCampos(lF550);
  const vlRec = parseSpedValor(c[1]);
  const vlPis = parseSpedValor(c[6]);
  const vlCofins = parseSpedValor(c[11]);
  const bcPis = parseSpedValor(c[4]);
  const bcCofins = parseSpedValor(c[9]);

  if (c[2] !== CST_TRIBUTAVEL) erros.push(`F550 CST_PIS deve ser ${CST_TRIBUTAVEL}.`);
  if (c[7] !== CST_TRIBUTAVEL) erros.push(`F550 CST_COFINS deve ser ${CST_TRIBUTAVEL}.`);
  if (c[12] !== COD_MOD_F550) erros.push(`F550 COD_MOD deve ser ${COD_MOD_F550}.`);

  if (Math.abs(bcPis - vlRec) > 0.02) {
    erros.push(`F550 VL_BC_PIS (${bcPis}) deve igualar VL_REC_COMP (${vlRec}).`);
  }
  if (Math.abs(bcCofins - vlRec) > 0.02) {
    erros.push(`F550 VL_BC_COFINS (${bcCofins}) deve igualar VL_REC_COMP (${vlRec}).`);
  }

  const pisCalc = round2(vlRec * ALIQ_PIS);
  const cofCalc = round2(vlRec * ALIQ_COFINS);
  if (Math.abs(vlPis - pisCalc) > 0.02) {
    erros.push(`F550 VL_PIS (${vlPis}) diverge de ${vlRec} × 0,65% = ${pisCalc}.`);
  }
  if (Math.abs(vlCofins - cofCalc) > 0.02) {
    erros.push(`F550 VL_COFINS (${vlCofins}) diverge de ${vlRec} × 3% = ${cofCalc}.`);
  }

  if (receita != null && Math.abs(vlRec - receita) > 0.02) {
    erros.push(`F550 receita (${vlRec}) diverge da apuração (${receita}).`);
  }
  if (pis != null && Math.abs(vlPis - pis) > 0.02) {
    erros.push(`F550 PIS (${vlPis}) diverge da apuração (${pis}).`);
  }
  if (cofins != null && Math.abs(vlCofins - cofins) > 0.02) {
    erros.push(`F550 COFINS (${vlCofins}) diverge da apuração (${cofins}).`);
  }

  return { receita: vlRec, pis: vlPis, cofins: vlCofins, somaBcPis: bcPis, somaBcCofins: bcCofins, somaPis: vlPis, somaCofins: vlCofins };
}

function validarConferenciaBlocoM(linhas, totaisBlocoA, erros, semMovimento) {
  const lM210 = linhas.find((l) => l.startsWith('|M210|'));
  const lM200 = linhas.find((l) => l.startsWith('|M200|'));
  const lM610 = linhas.find((l) => l.startsWith('|M610|'));
  const lM600 = linhas.find((l) => l.startsWith('|M600|'));
  if (!lM200 || !lM600) return;

  if (semMovimento) {
    if (lM210 || lM610) {
      erros.push('Sem movimento: M210/M610 proibidos sem documentos CST 01–05.');
    }
    const m200 = parseCampos(lM200);
    const m600 = parseCampos(lM600);
    for (let i = 1; i <= 12; i++) {
      if (parseSpedValor(m200[i]) !== 0 || parseSpedValor(m600[i]) !== 0) {
        erros.push('Sem movimento: M200/M600 devem estar totalmente zerados.');
        break;
      }
    }
    return;
  }

  if (!lM210 || !lM610) {
    erros.push('Com movimento: M210 e M610 obrigatórios.');
    return;
  }

  const m210 = parseCampos(lM210);
  const m200 = parseCampos(lM200);
  const m610 = parseCampos(lM610);
  const m600 = parseCampos(lM600);

  if (m210[1] !== COD_CONT_CUM_ALIQ_BASICA) {
    erros.push(`M210 COD_CONT deve ser ${COD_CONT_CUM_ALIQ_BASICA} (alíquota básica cumulativa).`);
  }
  if (m610[1] !== COD_CONT_CUM_ALIQ_BASICA) {
    erros.push(`M610 COD_CONT deve ser ${COD_CONT_CUM_ALIQ_BASICA}.`);
  }

  const bcPis = parseSpedValor(m210[3]);
  const bcPisAjust = parseSpedValor(m210[6]);
  const vlPis = parseSpedValor(m210[10]);
  const vlPisPer = parseSpedValor(m210[15]);
  const cumPis = parseSpedValor(m200[8]);
  const recPis = parseSpedValor(m200[11]);
  const totPis = parseSpedValor(m200[12]);

  const bcCofins = parseSpedValor(m610[3]);
  const bcCofinsAjust = parseSpedValor(m610[6]);
  const vlCofins = parseSpedValor(m610[10]);
  const vlCofinsPer = parseSpedValor(m610[15]);
  const cumCofins = parseSpedValor(m600[8]);
  const recCofins = parseSpedValor(m600[11]);
  const totCofins = parseSpedValor(m600[12]);

  if (Math.abs(bcPisAjust - bcPis) > 0.02) {
    erros.push(`M210 VL_BC_CONT_AJUS (${bcPisAjust}) deve igualar VL_BC_CONT (${bcPis}) sem ajustes.`);
  }
  if (Math.abs(bcCofinsAjust - bcCofins) > 0.02) {
    erros.push(`M610 VL_BC_CONT_AJUS (${bcCofinsAjust}) deve igualar VL_BC_CONT (${bcCofins}).`);
  }

  if (totaisBlocoA) {
    if (Math.abs(bcPis - totaisBlocoA.somaBcPis) > 0.02) {
      erros.push(`M210 VL_BC_CONT (${bcPis}) ≠ soma A170 PIS (${totaisBlocoA.somaBcPis}).`);
    }
    if (Math.abs(bcCofins - totaisBlocoA.somaBcCofins) > 0.02) {
      erros.push(`M610 VL_BC_CONT (${bcCofins}) ≠ soma A170 COFINS (${totaisBlocoA.somaBcCofins}).`);
    }
  }

  if (bcPisAjust > 0 && Math.abs(vlPis - round2(bcPisAjust * ALIQ_PIS)) > 0.02) {
    erros.push(`M210 VL_CONT_APUR (${vlPis}) diverge de base ajustada × 0,65%.`);
  }
  if (bcCofinsAjust > 0 && Math.abs(vlCofins - round2(bcCofinsAjust * ALIQ_COFINS)) > 0.02) {
    erros.push(`M610 VL_CONT_APUR (${vlCofins}) diverge de base ajustada × 3%.`);
  }

  if (Math.abs(cumPis - vlPisPer) > 0.02) {
    erros.push(`M200 VL_TOT_CONT_CUM_PER (${cumPis}) ≠ M210 VL_CONT_PER (${vlPisPer}).`);
  }
  if (Math.abs(recPis - vlPisPer) > 0.02 || Math.abs(totPis - vlPisPer) > 0.02) {
    erros.push('M200 campos 12/13 devem igualar contribuição cumulativa PIS.');
  }

  if (Math.abs(cumCofins - vlCofinsPer) > 0.02) {
    erros.push(`M600 VL_TOT_CONT_CUM_PER (${cumCofins}) ≠ M610 VL_CONT_PER (${vlCofinsPer}).`);
  }
  if (Math.abs(recCofins - vlCofinsPer) > 0.02 || Math.abs(totCofins - vlCofinsPer) > 0.02) {
    erros.push('M600 campos 12/13 devem igualar contribuição cumulativa COFINS.');
  }

  for (let i = 1; i <= 7; i++) {
    if (parseSpedValor(m200[i]) !== 0) {
      erros.push(`M200 campo não-cumulativo ${i + 1} deve ser zero no LP cumulativo.`);
      break;
    }
  }
  for (let i = 1; i <= 7; i++) {
    if (parseSpedValor(m600[i]) !== 0) {
      erros.push(`M600 campo não-cumulativo ${i + 1} deve ser zero no LP cumulativo.`);
      break;
    }
  }
}

/** Validação pré-PVA — estrutura + conteúdo LP cumulativo (Guia Prático leiaute 006). */
function validarEstruturaEfd({ conteudo, semMovimento, competencia, ano, mes, totais }) {
  const erros = [];
  const avisos = [];
  const linhas = parseLinhasEfd(conteudo);
  const regs = parseRegs(conteudo);

  const idx = (reg) => regs.indexOf(reg);
  const ordem = [
    ['0000', '0990'],
    ['0990', 'A001'],
    ['A990', 'C001'],
    ['F990', 'I001'],
    ['I990', 'M001'],
    ['M990', '1001'],
    ['1990', '9001'],
  ];
  for (const [antes, depois] of ordem) {
    if (idx(antes) >= 0 && idx(depois) >= 0 && idx(antes) > idx(depois)) {
      erros.push(`Ordem inválida: ${antes} deve vir antes de ${depois}.`);
    }
  }

  for (const reg of REGS_UNICOS) {
    const count = regs.filter((r) => r === reg).length;
    if (count > 1) erros.push(`Registro ${reg} deve ser único (encontrado ${count}x).`);
  }

  for (const [reg, qtd] of Object.entries(LEIAUTE_CAMPOS_LP)) {
    validarCamposRegistro(linhas, reg, qtd, erros);
  }

  const l0000 = linhas.find((l) => l.startsWith('|0000|'));
  if (l0000) {
    const c = parseCampos(l0000);
    if (c[1] !== COD_VER) erros.push(`0000 COD_VER deve ser ${COD_VER}.`);
    if (c[2] !== '0') erros.push('0000 TIPO_ESCRIT deve ser 0 (original).');
    if (c[12] !== '00') erros.push('0000 IND_NAT_EMP deve ser 00 (PJ em geral).');
    if (c[13] !== IND_ATIV_DOMINIO) {
      erros.push(`0000 IND_ATIV deve ser ${IND_ATIV_DOMINIO} (padrão Domínio).`);
    }
    if (ano && mes) validarDatasPeriodo(c, ano, mes, erros);
    if (c[8] && c[8].length !== 14) erros.push('0000 CNPJ deve ter 14 dígitos.');
  }

  const l0110 = linhas.find((l) => l.startsWith('|0110|'));
  if (l0110) {
    const c = parseCampos(l0110);
    if (c[1] !== COD_INC_TRIB_CUMULATIVO) erros.push('0110 COD_INC_TRIB deve ser 2 (cumulativo).');
    if (c[3] !== '1') erros.push('0110 COD_TIPO_CONT deve ser 1 (alíquota básica).');
    if (c[4] !== IND_REG_CUM_DOMINIO) {
      erros.push(`0110 IND_REG_CUM deve ser ${IND_REG_CUM_DOMINIO} (padrão Domínio).`);
    }
  }

  const l0001 = linhas.find((l) => l.startsWith('|0001|'));
  if (l0001 && parseCampos(l0001)[1] !== '0') {
    erros.push('0001 IND_MOV deve ser 0 (bloco 0 sempre com dados).');
  }

  if (semMovimento) {
    if (!regs.includes('0120')) erros.push('Sem movimento exige registro 0120.');
    const l0120 = linhas.find((l) => l.startsWith('|0120|'));
    if (l0120) {
      const mesRef = `${String(mes).padStart(2, '0')}${ano}`;
      const c = parseCampos(l0120);
      if (c[1] !== mesRef) erros.push(`0120 MES_REFER deve ser ${mesRef}.`);
      if (c[2] !== '04') erros.push('0120 INF_COMP deve ser 04 (sem receitas/créditos).');
    }
    if (regs.includes('0140') || regs.includes('F550') || regs.includes('1900')) {
      erros.push('Sem movimento: não deve haver 0140, F550 ou 1900.');
    }
    validarBlocoSemMovimento(linhas, 'A001', 'A990', erros);
    validarBlocoSemMovimento(linhas, 'F001', 'F990', erros);
    validarBlocoSemMovimento(linhas, 'I001', 'I990', erros);
    const lM001sm = linhas.find((l) => l.startsWith('|M001|'));
    if (!lM001sm || parseCampos(lM001sm)[1] !== '0') {
      erros.push('Sem movimento: M001|0| com M200/M600 zerados (não M001|1|).');
    }
    if (regs.includes('M205') || regs.includes('M605') || regs.includes('M210') || regs.includes('M610')) {
      erros.push('Sem movimento: omitir M205/M605/M210/M610.');
    }
    const lM990sm = linhas.find((l) => l.startsWith('|M990|'));
    if (lM990sm && parseCampos(lM990sm)[1] !== '4') {
      erros.push('Sem movimento: M990 deve ser 4 (M001+M200+M600+M990).');
    }
  } else {
    if (regs.includes('0120')) erros.push('Com movimento: registro 0120 não deve existir.');
    if (!regs.includes('0140')) erros.push('Com movimento exige 0140.');
    if (regs.includes('0150') || regs.includes('0200')) {
      erros.push('Layout Domínio: com movimento não deve haver 0150/0200 (receita no F550).');
    }
    if (regs.includes('A100') || regs.includes('A170') || regs.includes('A010')) {
      erros.push('Layout Domínio: bloco A fechado — não deve haver A010/A100/A170.');
    }
    const lA001 = linhas.find((l) => l.startsWith('|A001|'));
    if (!lA001 || parseCampos(lA001)[1] !== '1') {
      erros.push('Layout Domínio: A001|1| (bloco A sem movimento).');
    }
    const lF001 = linhas.find((l) => l.startsWith('|F001|'));
    if (!lF001 || parseCampos(lF001)[1] !== '0') {
      erros.push('Com movimento: F001|0| (bloco F com F550).');
    }
    if (!regs.includes('F010')) erros.push('Com movimento exige F010.');
    if (!regs.includes('F550')) erros.push('Com movimento exige F550 (receita consolidada).');
    validarBlocoSemMovimento(linhas, 'I001', 'I990', erros);
    const l1001 = linhas.find((l) => l.startsWith('|1001|'));
    if (!l1001 || parseCampos(l1001)[1] !== '0') {
      erros.push('Com movimento: 1001|0| com registro 1900.');
    }
    if (!regs.includes('1900')) erros.push('Com movimento exige 1900 (receita bruta bloco 1).');
    const lF990 = linhas.find((l) => l.startsWith('|F990|'));
    if (lF990 && parseCampos(lF990)[1] !== '4') {
      erros.push('Com movimento: F990 deve ser 4 (F001+F010+F550+F990).');
    }
    const l1990 = linhas.find((l) => l.startsWith('|1990|'));
    if (l1990 && parseCampos(l1990)[1] !== '3') {
      erros.push('Com movimento: 1990 deve ser 3 (1001+1900+1990).');
    }
  }

  validarBlocoSemMovimento(linhas, 'C001', 'C990', erros);
  validarBlocoSemMovimento(linhas, 'D001', 'D990', erros);
  if (semMovimento) {
    validarBlocoSemMovimento(linhas, '1001', '1990', erros);
  }

  if (!regs.includes('M200')) erros.push('Registro M200 obrigatório (apuração PIS).');
  if (!regs.includes('M600')) erros.push('Registro M600 obrigatório (apuração COFINS).');
  if (!semMovimento) {
    if (!regs.includes('M205')) erros.push('Com movimento: M205 obrigatório (DCTF PIS).');
    if (!regs.includes('M210')) erros.push('Com movimento: M210 obrigatório.');
    if (!regs.includes('M605')) erros.push('Com movimento: M605 obrigatório (DCTF COFINS).');
    if (!regs.includes('M610')) erros.push('Com movimento: M610 obrigatório.');
    const lM205 = linhas.find((l) => l.startsWith('|M205|'));
    const lM605 = linhas.find((l) => l.startsWith('|M605|'));
    if (lM205) {
      const c = parseCampos(lM205);
      if (c[1] !== NUM_CAMPO_CUM_REC) erros.push(`M205 NUM_CAMPO deve ser ${NUM_CAMPO_CUM_REC}.`);
      if (c[2] !== COD_REC_PIS) erros.push(`M205 COD_REC deve ser ${COD_REC_PIS}.`);
    }
    if (lM605) {
      const c = parseCampos(lM605);
      if (c[1] !== NUM_CAMPO_CUM_REC) erros.push(`M605 NUM_CAMPO deve ser ${NUM_CAMPO_CUM_REC}.`);
      if (c[2] !== COD_REC_COFINS) erros.push(`M605 COD_REC deve ser ${COD_REC_COFINS}.`);
    }
    const lM990cm = linhas.find((l) => l.startsWith('|M990|'));
    if (lM990cm && parseCampos(lM990cm)[1] !== '8') {
      erros.push('Com movimento: M990 deve ser 8 (M001+M200+M205+M210+M600+M605+M610+M990).');
    }
  }
  if (idx('M200') >= 0 && idx('M205') >= 0 && idx('M200') > idx('M205')) {
    erros.push('M200 deve vir antes de M205.');
  }
  if (idx('M205') >= 0 && idx('M210') >= 0 && idx('M205') > idx('M210')) {
    erros.push('M205 deve vir antes de M210.');
  }
  if (idx('M200') >= 0 && idx('M210') >= 0 && idx('M200') > idx('M210')) {
    erros.push('M200 (pai) deve vir antes de M210 (filho).');
  }
  if (idx('M600') >= 0 && idx('M605') >= 0 && idx('M600') > idx('M605')) {
    erros.push('M600 deve vir antes de M605.');
  }
  if (idx('M605') >= 0 && idx('M610') >= 0 && idx('M605') > idx('M610')) {
    erros.push('M605 deve vir antes de M610.');
  }
  if (idx('M600') >= 0 && idx('M610') >= 0 && idx('M600') > idx('M610')) {
    erros.push('M600 (pai) deve vir antes de M610 (filho).');
  }

  const iM001 = idx('M001');
  const iM990 = idx('M990');
  if (iM001 >= 0 && iM990 >= 0) {
    const linhasBlocoM = iM990 - iM001 + 1;
    const lM990 = linhas.find((l) => l.startsWith('|M990|'));
    const qtdM = lM990 ? Number(parseCampos(lM990)[1]) : 0;
    if (qtdM !== linhasBlocoM) {
      erros.push(`M990 QTD_LIN_M esperado ${linhasBlocoM}, informado ${qtdM}.`);
    }
  }

  const totaisF550 = semMovimento
    ? null
    : validarConferenciaF550(linhas, erros, totais || {});
  validarConferenciaBlocoM(linhas, totaisF550, erros, semMovimento);

  if (totais && !semMovimento && totaisF550) {
    if (Math.abs(totais.pis - totaisF550.somaPis) > 0.02) {
      erros.push(`Totais PIS (${totais.pis}) ≠ F550 (${totaisF550.somaPis}).`);
    }
    if (Math.abs(totais.cofins - totaisF550.somaCofins) > 0.02) {
      erros.push(`Totais COFINS (${totais.cofins}) ≠ F550 (${totaisF550.somaCofins}).`);
    }
  }

  const qtd9900 = linhas.filter((l) => l.startsWith('|9900|')).length;
  const l9990 = linhas.find((l) => l.startsWith('|9990|'));
  const qtdLin9 = l9990 ? Number(l9990.split('|')[2]) : 0;
  if (qtdLin9 !== 1 + qtd9900 + 1 + 1) {
    erros.push(`9990 QTD_LIN_9 esperado ${1 + qtd9900 + 1 + 1}, obtido ${qtdLin9}.`);
  }

  const l9900meta = linhas.find((l) => l.startsWith('|9900|9900|'));
  if (l9900meta) {
    const qtdMeta = Number(parseCampos(l9900meta)[2]);
    if (qtdMeta !== qtd9900) {
      erros.push(`9900|9900| qtd (${qtdMeta}) deve igualar linhas 9900 (${qtd9900}).`);
    }
  } else {
    erros.push('Falta totalizador |9900|9900| no bloco 9.');
  }
  if (!linhas.find((l) => l.startsWith('|9900|9990|'))) {
    erros.push('Falta totalizador |9900|9990| no bloco 9.');
  }
  if (!linhas.find((l) => l.startsWith('|9900|9999|'))) {
    erros.push('Falta totalizador |9900|9999| no bloco 9.');
  }

  const l9999 = linhas.find((l) => l.startsWith('|9999|'));
  const total = l9999 ? Number(l9999.split('|')[2]) : 0;
  if (total !== linhas.length) {
    erros.push(`9999 total linhas: esperado ${linhas.length}, informado ${total}.`);
  }

  if (semMovimento) {
    avisos.push(
      `Competência ${competencia}: jan–nov sem receita pode ser dispensado (IN 1.252). ` +
        '0120 código 04 justifica transmissão voluntária.'
    );
  }

  return { ok: erros.length === 0, erros, avisos };
}

function validarConferenciaMit(efdTotais, impostos) {
  const avisos = [];
  const erros = [];
  const pisMit = round2(impostos?.pis?.valor || 0);
  const cofMit = round2(impostos?.cofins?.valor || 0);

  if (Math.abs(efdTotais.pis - pisMit) > 0.02) {
    erros.push(`PIS EFD (${efdTotais.pis}) diverge do MIT/apuração (${pisMit}).`);
  }
  if (Math.abs(efdTotais.cofins - cofMit) > 0.02) {
    erros.push(`COFINS EFD (${efdTotais.cofins}) diverge do MIT/apuração (${cofMit}).`);
  }
  if (!erros.length) avisos.push('PIS/COFINS conferem com a apuração LP.');
  return { ok: erros.length === 0, erros, avisos };
}

module.exports = {
  COD_VER,
  buildEfdContribuicoesLp,
  validarConferenciaMit,
  validarEstruturaEfd,
  spedNum,
  spedDate,
};
