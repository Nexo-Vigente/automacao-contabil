/**
 * Contador responsável do escritório — só da marca (Config → Dados).
 * Sem cadastro completo → erro 422. Sem .env, sem inventar nome/CPF/CRC.
 */
const marcaSvc = require('./marca-escritorio.service');

const EFD_HINT =
  'Abra Configuração do escritório → Dados do escritório e preencha os dados do contador.';

function formatCpf(cpfRaw) {
  const d = String(cpfRaw || '').replace(/\D/g, '');
  if (d.length !== 11) return '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function extrairContador(m) {
  const nome = String(m.contador_nome || '').trim();
  const cpfDigits = String(m.contador_cpf || '').replace(/\D/g, '');
  const crc = String(m.contador_crc || '').trim();
  return { nome, cpfDigits, crc, endereco: String(m.endereco || '').trim() };
}

/**
 * Exige contador completo na marca do tenant (+ marca completa para PDFs).
 * @param {string} [tenantSlug]
 */
async function resolverContadorEscritorio(tenantSlug) {
  const m = await marcaSvc.requireMarcaEscritorio(tenantSlug);
  const { nome, cpfDigits, crc, endereco } = extrairContador(m);
  const faltando = [];
  if (!nome) faltando.push('nome do contador');
  if (cpfDigits.length !== 11) faltando.push('CPF do contador (11 dígitos)');
  if (!crc) faltando.push('CRC do contador');
  if (faltando.length) {
    throw new marcaSvc.MarcaEscritorioError(
      `Contador incompleto na marca: falta ${faltando.join(', ')}. ${marcaSvc.CADASTRO_HINT}`,
      { code: 'CONTADOR_INCOMPLETO' },
    );
  }
  return { nome, cpf: formatCpf(cpfDigits), cpfDigits, crc, endereco, fonte: 'marca' };
}

/**
 * Versão leve para EFD: só exige nome, CPF, CRC e endereço.
 * NÃO valida logo, cores, PIX, foro nem marca_linha — EFD gera TXT, não PDF.
 * @param {string} [tenantSlug]
 */
async function resolverContadorParaEfd(tenantSlug) {
  const m = await marcaSvc.loadMarcaEscritorio(tenantSlug);
  if (!m) {
    throw new marcaSvc.MarcaEscritorioError(
      `Dados do escritório não cadastrados. ${EFD_HINT}`,
      { code: 'MARCA_AUSENTE' },
    );
  }
  const { nome, cpfDigits, crc, endereco } = extrairContador(m);
  const faltando = [];
  if (!nome) faltando.push('nome do contador');
  if (cpfDigits.length !== 11) faltando.push('CPF do contador (11 dígitos)');
  if (!crc) faltando.push('CRC do contador');
  if (!endereco) faltando.push('endereço do escritório');
  if (faltando.length) {
    throw new marcaSvc.MarcaEscritorioError(
      `EFD: falta ${faltando.join(', ')}. ${EFD_HINT}`,
      { code: 'CONTADOR_EFD_INCOMPLETO' },
    );
  }
  return { nome, cpf: formatCpf(cpfDigits), cpfDigits, crc, endereco, fonte: 'marca' };
}

/**
 * Monta override do bloco 0100 (EFD) a partir da marca + IBGE da empresa.
 *
 * Aceita endereço em dois formatos:
 *   travessão: "Rua X, 123 — Bairro — Cidade/UF — CEP 00000-000"
 *   vírgula:   "Rua X, 123, Compl, Bairro, Cidade/UF, CEP 00000-000"
 *
 * @param {object} contador — retorno de resolverContadorParaEfd
 * @param {object} empresa — row com codigo_municipio_ibge
 */
function montarContadorEfdDaMarca(contador, empresa) {
  const endereco = String(contador?.endereco || '').trim();

  const cepM = endereco.match(/\b(\d{5})-?(\d{3})\b/);
  const cep = cepM ? `${cepM[1]}${cepM[2]}` : '';

  const numM = endereco.match(/,\s*n[º°.]?\s*(\d+\w*)/i)
    || endereco.match(/\bn[º°.]?\s*(\d+\w*)/i)
    || endereco.match(/,\s*(\d{1,6})\b/);
  const numero = numM ? String(numM[1]).slice(0, 10) : '';

  let bairro = '';
  let complemento = '';
  const dashParts = endereco.split(/\s*[—–]\s*/);
  if (dashParts.length >= 2) {
    bairro = dashParts[1].replace(/\bCEP\b.*$/i, '').replace(/\b\d{5}-?\d{3}\b/, '').trim();
  }
  if (!bairro) {
    const commaParts = endereco.split(/\s*,\s*/);
    const clean = commaParts
      .slice(2)
      .map(p => p.replace(/\bCEP\b.*$/i, '').replace(/\b\d{5}-?\d{3}\b/, '').trim())
      .filter(Boolean);
    const cidadeIdx = clean.findIndex(p => /\/\s*[A-Z]{2}\s*$/i.test(p));
    if (cidadeIdx > 0) {
      bairro = clean[cidadeIdx - 1];
      if (cidadeIdx > 1) complemento = clean.slice(0, cidadeIdx - 1).join(', ');
    } else {
      const naoNumero = clean.filter(p => !/^\d+\w*$/.test(p) && !/\/\s*[A-Z]{2}\s*$/i.test(p));
      if (naoNumero.length) bairro = naoNumero[naoNumero.length - 1];
    }
  }
  bairro = bairro.slice(0, 60);

  const logradouroBruto = endereco
    .split(/\s*[,—–]\s*/)[0]
    .replace(/\bCEP\b.*$/i, '')
    .replace(/\b\d{5}-?\d{3}\b/, '')
    .trim();
  const logradouro = (logradouroBruto || endereco).slice(0, 60);

  const codMun = String(empresa?.codigo_municipio_ibge || '').replace(/\D/g, '').padStart(7, '0').slice(0, 7);

  const faltando = [];
  if (!cep) faltando.push('CEP (ex.: CEP 11661-030)');
  if (!numero) faltando.push('número (ex.: Rua X, 123)');
  if (!bairro) faltando.push('bairro');
  if (codMun.length !== 7 || codMun === '0000000') {
    faltando.push('código IBGE do município na empresa');
  }
  if (faltando.length) {
    throw new marcaSvc.MarcaEscritorioError(
      `EFD: endereço incompleto — ${faltando.join('; ')}. `
      + 'Formato aceito: "Rua X, 123, Bairro, Cidade/UF, CEP 00000-000". '
      + EFD_HINT,
      { code: 'CONTADOR_EFD_ENDERECO' },
    );
  }
  return {
    nome: contador.nome,
    cpfDigits: contador.cpfDigits,
    crc: contador.crc,
    cep,
    logradouro,
    numero,
    complemento,
    bairro,
    codMun,
  };
}

module.exports = {
  resolverContadorEscritorio,
  resolverContadorParaEfd,
  montarContadorEfdDaMarca,
  formatCpf,
};
