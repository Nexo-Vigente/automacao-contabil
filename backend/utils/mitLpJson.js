/**
 * Monta JSON de importação MIT — layout oficial Serpro/RFB (Leiaute 1.0 retificado).
 * Ref: https://dctfwebcompleta.estaleiro.serpro.gov.br/mit-documentacao/layout_importacao/
 *
 * Sem movimento: SemMovimento=true, sem bloco Debitos.
 * Com movimento: DadosIniciais + Debitos (ordem: Irpj, Csll, PisPasep, Cofins).
 */
const { onlyDigits } = require('../modulos/serpro/fiscal/serpro-config');

/**
 * Códigos de receita — PJ em geral, LP cumulativo (Manual MIT, tabela de relacionamento).
 * Formato no JSON: 6 dígitos sem hífen (ex.: 8109-02 → "810902").
 * NÃO usar variantes SCP (sufixo …08, …04, …17) — exigem CnpjScp.
 */
const CODIGO_DEBITO = {
  PIS: '810902',    // 8109-02 ME — PIS faturamento PJ em geral
  COFINS: '217201',  // 2172-01 ME — COFINS faturamento PJ em geral
  IRPJ: '208901',    // 2089-01 TR — IRPJ lucro presumido
  CSLL: '237201',    // 2372-01 TR — CSLL lucro presumido/arbitrado
};

/** Ordem obrigatória dos grupos no objeto Debitos (layout Serpro). */
const ORDEM_GRUPOS_DEBITO = ['Irpj', 'Csll', 'PisPasep', 'Cofins'];

const GRUPOS_DEBITO = [
  { grupo: 'Irpj', codigo: 'IRPJ', devido: (i) => i.irpj?.devidoNoMes, valor: (i) => i.irpj?.valorTotal },
  { grupo: 'Csll', codigo: 'CSLL', devido: (i) => i.csll?.devidoNoMes, valor: (i) => i.csll?.valor },
  { grupo: 'PisPasep', codigo: 'PIS', devido: (i) => i.pis?.devidoNoMes, valor: (i) => i.pis?.valor },
  { grupo: 'Cofins', codigo: 'COFINS', devido: (i) => i.cofins?.devidoNoMes, valor: (i) => i.cofins?.valor },
];

const TRIBUTACAO_LUCRO_PRESUMIDO = 3;
const QUALIFICACAO_PJ_GERAL = 1;
const VARIACOES_COMPETENCIA = 2;

/** Códigos cuja descrição no manual MIT contém "SCP" (exigem CnpjScp após 2024). */
const CODIGOS_SCP_CONHECIDOS = new Set([
  '067904', '069104', '076004', '077604', '092902', '184003', '184004',
  '208908', '208909', '236208', '236209', '237208', '248408', '682408',
  '691208', '779708', '810908', '810917', '217208', '217217',
]);

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

/** Há débito federal devido nesta competência (não confundir com receita do trimestre). */
function temDebitoNoMes(impostos) {
  return GRUPOS_DEBITO.some((g) => {
    const v = Number(g.valor(impostos)) || 0;
    return g.devido(impostos) && v > 0;
  });
}

function isSemMovimento(impostos) {
  return !temDebitoNoMes(impostos);
}

function buildDebitos(impostos) {
  const itens = [];
  let id = 1;

  for (const g of GRUPOS_DEBITO) {
    const v = round2(g.valor(impostos));
    if (!g.devido(impostos) || v <= 0) continue;
    const codigo = CODIGO_DEBITO[g.codigo];
    itens.push({
      grupo: g.grupo,
      IdDebito: id++,
      CodigoDebito: codigo,
      ValorDebito: v,
    });
  }

  if (!itens.length) return null;

  const debitos = {};
  for (const item of itens) {
    const { grupo, ...debito } = item;
    if (!debitos[grupo]) debitos[grupo] = { ListaDebitos: [] };
    debitos[grupo].ListaDebitos.push(debito);
  }
  return debitos;
}

/**
 * Validação estrutural antes de gerar/baixar o arquivo (não substitui o validador do e-CAC).
 */
function validarMitJson(mitJson, { cnpj } = {}) {
  const erros = [];
  const avisos = [];

  if (!mitJson?.PeriodoApuracao) {
    erros.push('PeriodoApuracao ausente.');
    return { ok: false, erros, avisos };
  }

  const { MesApuracao, AnoApuracao } = mitJson.PeriodoApuracao;
  if (!MesApuracao || MesApuracao < 1 || MesApuracao > 12) {
    erros.push('MesApuracao inválido.');
  }
  if (!AnoApuracao || AnoApuracao < 2000) {
    erros.push('AnoApuracao inválido.');
  }

  const di = mitJson.DadosIniciais;
  if (!di) {
    erros.push('DadosIniciais ausente.');
    return { ok: false, erros, avisos };
  }

  if (typeof di.SemMovimento !== 'boolean') {
    erros.push('SemMovimento deve ser boolean.');
  }

  if (di.QualificacaoPj !== QUALIFICACAO_PJ_GERAL) {
    avisos.push(`QualificacaoPj=${di.QualificacaoPj} (esperado ${QUALIFICACAO_PJ_GERAL} para PJ em geral).`);
  }

  const cpf = onlyDigits(di.ResponsavelApuracao?.CpfResponsavel);
  if (cpf.length !== 11) {
    erros.push('CpfResponsavel deve ter 11 dígitos.');
  }

  if (di.RegimePisCofins !== undefined && di.TributacaoLucro === TRIBUTACAO_LUCRO_PRESUMIDO) {
    erros.push('RegimePisCofins não deve ser informado em Lucro Presumido.');
  }

  if (!di.SemMovimento) {
    if (di.TributacaoLucro !== TRIBUTACAO_LUCRO_PRESUMIDO) {
      erros.push(`TributacaoLucro deve ser ${TRIBUTACAO_LUCRO_PRESUMIDO} (Presumido).`);
    }
    if (di.VariacoesMonetarias !== VARIACOES_COMPETENCIA) {
      avisos.push('VariacoesMonetarias diferente de 2 (competência).');
    }
    if (!mitJson.Debitos) {
      erros.push('Debitos obrigatório quando SemMovimento=false.');
    } else {
      const chaves = Object.keys(mitJson.Debitos);
      const ordemEsperada = ORDEM_GRUPOS_DEBITO.filter((k) => chaves.includes(k));
      const ordemAtual = chaves.filter((k) => ORDEM_GRUPOS_DEBITO.includes(k));
      if (ordemAtual.join(',') !== ordemEsperada.join(',')) {
        erros.push(`Ordem dos grupos em Debitos incorreta (esperado: ${ordemEsperada.join(', ')}).`);
      }

      let ids = [];
      for (const grupo of ORDEM_GRUPOS_DEBITO) {
        const lista = mitJson.Debitos[grupo]?.ListaDebitos;
        if (!Array.isArray(lista)) continue;
        for (const d of lista) {
          if (!/^\d{6}$/.test(String(d.CodigoDebito || ''))) {
            erros.push(`CodigoDebito inválido em ${grupo}: ${d.CodigoDebito}`);
          }
          if (CODIGOS_SCP_CONHECIDOS.has(String(d.CodigoDebito))) {
            erros.push(`CodigoDebito ${d.CodigoDebito} em ${grupo} é de SCP — exige CnpjScp.`);
          }
          if (!(Number(d.ValorDebito) > 0)) {
            erros.push(`ValorDebito inválido em ${grupo} id ${d.IdDebito}.`);
          }
          ids.push(d.IdDebito);
        }
      }

      const idsOrdenados = [...ids].sort((a, b) => a - b);
      for (let i = 0; i < idsOrdenados.length; i++) {
        if (idsOrdenados[i] !== i + 1) {
          erros.push('IdDebito deve ser sequencial de 1 até a quantidade de débitos.');
          break;
        }
      }
    }
  } else if (mitJson.Debitos) {
    erros.push('Debitos não deve existir quando SemMovimento=true.');
  }

  if (cnpj) {
    const raiz = onlyDigits(cnpj).slice(0, 8);
    const comp = `${AnoApuracao}${String(MesApuracao).padStart(2, '0')}`;
    const nomeEsperado = `${raiz}-MIT-${comp}.json`;
    avisos.push(`Nome do arquivo: ${nomeEsperado}`);
  }

  return { ok: erros.length === 0, erros, avisos };
}

function parseTelefoneMit(foneRaw) {
  const digits = onlyDigits(foneRaw || '');
  if (digits.length < 10) return null;
  const ddd = digits.slice(0, 2);
  const num = digits.slice(2);
  if (!ddd || !num) return null;
  return { Ddd: ddd, NumTelefone: num };
}

function parseCrcMit(crcRaw) {
  const crc = String(crcRaw || '').trim();
  if (!crc) {
    return { UfRegistro: '', NumRegistro: '' };
  }
  const m = crc.match(/^([A-Z]{2})[-\s]?(.+)$/i);
  if (m) {
    return {
      UfRegistro: m[1].toUpperCase(),
      NumRegistro: m[2].replace(/[\/\-\s]/g, ''),
    };
  }
  return {
    UfRegistro: '',
    NumRegistro: crc.replace(/[\/\-\s]/g, ''),
  };
}

function buildResponsavelApuracao(cpfResponsavel, opts = {}) {
  const cpf = onlyDigits(cpfResponsavel).slice(0, 11);
  const crcRaw = String(opts.crc || '').trim();
  if (!crcRaw) {
    const err = new Error(
      'MIT: CRC do contador ausente na marca. Cadastre o CRC em Config. escritório → Dados.',
    );
    err.status = 422;
    err.code = 'MIT_CRC_AUSENTE';
    throw err;
  }
  const tel = parseTelefoneMit(opts.telefone);
  const email = String(opts.email || '').trim().slice(0, 120);
  const crc = parseCrcMit(crcRaw);
  if (!crc.UfRegistro || !crc.NumRegistro) {
    const err = new Error(
      'MIT: CRC do contador sem a UF. Em Configuração do escritório → Dados, informe no formato UF-número (ex.: SP-123456/O-1).',
    );
    err.status = 422;
    err.code = 'MIT_CRC_INVALIDO';
    throw err;
  }

  const resp = { CpfResponsavel: cpf, RegistroCrc: crc };
  if (tel) resp.TelResponsavel = tel;
  if (email) resp.EmailResponsavel = email;
  return resp;
}

const { nomeArquivoCompetencia, TIPOS } = require('./nomeArquivoFiscal');

function buildMitJson({
  ano,
  mes,
  impostos,
  cpfResponsavel,
  cnpj,
  empresa,
  contadorCrc = null,
  contadorEmail = null,
  contadorTelefone = null,
}) {
  const cpf = onlyDigits(cpfResponsavel).slice(0, 11);
  if (cpf.length !== 11) {
    const err = new Error('CPF do responsável inválido (11 dígitos).');
    err.status = 400;
    throw err;
  }

  const semMovimento = isSemMovimento(impostos);
  const competencia = `${ano}${String(mes).padStart(2, '0')}`;
  const cnpjRaiz = onlyDigits(cnpj).slice(0, 8);

  const dadosIniciais = {
    SemMovimento: semMovimento,
    QualificacaoPj: QUALIFICACAO_PJ_GERAL,
  };

  if (!semMovimento) {
    dadosIniciais.TributacaoLucro = TRIBUTACAO_LUCRO_PRESUMIDO;
    dadosIniciais.VariacoesMonetarias = VARIACOES_COMPETENCIA;
  }

  dadosIniciais.ResponsavelApuracao = buildResponsavelApuracao(cpf, {
    crc: contadorCrc,
    email: contadorEmail,
    telefone: contadorTelefone,
  });

  const json = {
    PeriodoApuracao: {
      MesApuracao: Number(mes),
      AnoApuracao: Number(ano),
    },
    DadosIniciais: dadosIniciais,
  };

  if (!semMovimento) {
    const debitos = buildDebitos(impostos);
    if (!debitos) {
      const err = new Error(
        'Inconsistência: há débito devido na apuração, mas nenhum item para o MIT. Revise os cálculos.'
      );
      err.status = 400;
      throw err;
    }
    json.Debitos = debitos;
  }

  const validacao = validarMitJson(json, { cnpj });
  if (!validacao.ok) {
    const err = new Error(`MIT inválido: ${validacao.erros.join(' ')}`);
    err.status = 500;
    err.detalhes = validacao;
    throw err;
  }

  return {
    mitJson: json,
    semMovimento,
    nomeArquivo: nomeArquivoCompetencia(
      TIPOS.IMPOSTO_MIT,
      empresa || { razao_social: 'empresa' },
      competencia,
      'json'
    ),
    observacao: semMovimento
      ? 'Apuração sem movimento gerada. Importe no portal da Receita e encerre a apuração.'
      : 'Apuração com débitos gerada. Importe no portal da Receita ou transmita por aqui.',
    validacao,
  };
}

/** Monta ResponsavelApuracao no layout PascalCase do MIT. */
function mapResponsavelApuracaoEncerramento(resp = {}) {
  const out = { CpfResponsavel: resp.CpfResponsavel || resp.cpfResponsavel };
  const tel = resp.TelResponsavel || resp.telResponsavel;
  if (tel) {
    out.TelResponsavel = {
      Ddd: tel.Ddd || tel.ddd,
      NumTelefone: tel.NumTelefone || tel.numTelefone,
    };
  }
  const email = resp.EmailResponsavel || resp.emailResponsavel;
  if (email) out.EmailResponsavel = email;
  const crc = resp.RegistroCrc || resp.registroCrc;
  if (crc) {
    out.RegistroCrc = {
      UfRegistro: crc.UfRegistro || crc.ufRegistro,
      NumRegistro: crc.NumRegistro || crc.numRegistro,
    };
  }
  return out;
}

/**
 * Payload para ENCAPURACAO314 (Declarar).
 * Sem movimento: layout PascalCase + TransmissaoImediata na raiz (doc Serpro — seção Encerramento).
 * Com movimento: mantém layout de importação sem TransmissaoImediata.
 */
function buildMitEncerramentoPayload(mitJson, { semMovimento } = {}) {
  const semMov =
    semMovimento === true ||
    mitJson?.DadosIniciais?.SemMovimento === true ||
    mitJson?.dadosIniciais?.semMovimento === true;

  if (!semMov) {
    return JSON.parse(JSON.stringify(mitJson));
  }

  const src = JSON.parse(JSON.stringify(mitJson));
  const pa = src.PeriodoApuracao || src.periodoApuracao || {};
  const di = src.DadosIniciais || src.dadosIniciais || {};
  const resp = di.ResponsavelApuracao || di.responsavelApuracao || {};

  const payload = {
    PeriodoApuracao: {
      MesApuracao: pa.MesApuracao ?? pa.mesApuracao,
      AnoApuracao: pa.AnoApuracao ?? pa.anoApuracao,
    },
    DadosIniciais: {
      SemMovimento: true,
      QualificacaoPj: di.QualificacaoPj ?? di.qualificacaoPj,
      ResponsavelApuracao: mapResponsavelApuracaoEncerramento(resp),
    },
    TransmissaoImediata: true,
  };

  if (Array.isArray(src.ListaEventosEspeciais) && src.ListaEventosEspeciais.length) {
    payload.ListaEventosEspeciais = src.ListaEventosEspeciais;
  }

  return payload;
}

module.exports = {
  CODIGO_DEBITO,
  ORDEM_GRUPOS_DEBITO,
  CODIGOS_SCP_CONHECIDOS,
  isSemMovimento,
  temDebitoNoMes,
  buildDebitos,
  validarMitJson,
  buildMitJson,
  buildMitEncerramentoPayload,
};
