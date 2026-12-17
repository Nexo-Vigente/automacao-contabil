/**
 * Carta modelo: cliente solicita documentação ao contador anterior, com envio/cópia para o e-mail do escritório.
 * Lista de itens: nomes únicos lidos internamente de data/regimes/*.json (não citar isso no texto da carta).
 */
const fs = require('fs');
const path = require('path');
const cpsService = require('../modulos/cps/cps.service');

const DATA_REGIMES = path.join(__dirname, '../data/regimes');
const ARQUIVOS_REGIME = [
  'simples_nacional.json',
  'lucro_presumido.json',
  'lucro_real.json',
  'mei.json',
];

const EMAIL_PADRAO = process.env.CARTA_MIGRACAO_EMAIL || 'contato@exemplo.com';

/** Citação oficial (contrato e distrato de serviços contábeis; Cap. II = distrato). */
const RES_CFC_1590 = 'Resolução CFC nº 1.590, de 19 de março de 2020';

const MESES_EXTENSO = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function isoParaExtenso(iso) {
  if (iso == null || String(iso).trim() === '') return null;
  const m = String(iso).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  if (mo < 0 || mo > 11 || day < 1 || day > 31) return null;
  return `${String(day).padStart(2, '0')} de ${MESES_EXTENSO[mo]} de ${y}`;
}

function hojeExtensoSaoPaulo() {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).formatToParts(new Date());
  const day = parts.find((p) => p.type === 'day')?.value || '';
  const monthRaw = parts.find((p) => p.type === 'month')?.value || '';
  const year = parts.find((p) => p.type === 'year')?.value || '';
  const month =
    monthRaw.length > 0 ? monthRaw.charAt(0).toUpperCase() + monthRaw.slice(1) : '';
  return `${day} de ${month} de ${year}`;
}

/** Nomes de obrigações únicos (por código interno), a partir dos JSONs em data/regimes. */
function loadItensChecklistRegimes() {
  const byCodigo = new Map();
  for (const arquivo of ARQUIVOS_REGIME) {
    const p = path.join(DATA_REGIMES, arquivo);
    if (!fs.existsSync(p)) continue;
    let j;
    try {
      j = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (_) {
      continue;
    }
    const obs = Array.isArray(j.obrigacoes) ? j.obrigacoes : [];
    for (const o of obs) {
      const cod = (o.codigo || '').trim();
      const nome = (o.nome || '').trim();
      if (cod && nome && !byCodigo.has(cod)) byCodigo.set(cod, nome);
    }
  }
  return Array.from(byCodigo.entries())
    .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
    .map(([codigo, nome]) => ({ codigo, nome }));
}

const ITENS_FIXOS_MIGRACAO = [
  'Livros contábeis (Diário, Razão e auxiliares), balancetes e demonstrações do período sob responsabilidade do escritório;',
  'Arquivos digitais e recibos de transmissão das obrigações acessórias federais, estaduais, municipais e trabalhistas aplicáveis;',
  'Notas fiscais eletrônicas e documentação de suporte mantida em poder do contador;',
  'Relação das procurações eletrônicas, dos certificados digitais ICP-Brasil da empresa (e-CNPJ e/ou e-CPF do representante, quando couber: tipo A1 ou A3, titular, validade) e dos acessos (e-CAC, Simples Nacional, prefeitura, estadual etc.); se o escritório custodiar arquivo de certificado (.pfx) ou token/cartão A3, solicita-se devolução à empresa ou entrega segura combinada, sem envio de senha por e-mail;',
  'Cronograma ou relação das obrigações já entregues e eventualmente pendentes, por competência.',
];

function buildCartaTexto({ empresa, payload }) {
  const email = String(payload.email_contato || EMAIL_PADRAO).trim() || EMAIL_PADRAO;
  const local = String(payload.local_cidade || '_____________________').trim() || '_____________________';
  const dataExtenso =
    isoParaExtenso(payload.data_carta) || hojeExtensoSaoPaulo();

  const incluirEmpresa = payload.incluir_identificacao_empresa === true;
  let verboSolicitar = 'Venho por meio desta solicitar';
  let pedidoDigital = 'Solicito que os arquivos e informações sejam disponibilizados em formato digital, quando possível, e que seja encaminhada cópia ou comprovante de envio';
  let prefixoContratante = '';
  if (incluirEmpresa && empresa) {
    const razao = (empresa.razao_social || empresa.nome_fantasia || '').trim();
    const cnpj = empresa.cnpj ? cpsService.formatCnpj(empresa.cnpj) : '';
    if (razao || cnpj) {
      prefixoContratante = `Nós, ${razao || '_______________'}${cnpj ? `, inscrita no CNPJ sob o n° ${cnpj}` : ''}, `;
      verboSolicitar = 'vimos por meio desta solicitar';
      pedidoDigital =
        'Solicitamos que os arquivos e informações sejam disponibilizados em formato digital, quando possível, e que seja encaminhada cópia ou comprovante de envio';
    }
  }

  const itensRegimes = loadItensChecklistRegimes();
  const linhasRegimes = itensRegimes.map((item, i) => `${i + 1}. ${item.nome};`);
  const baseNum = linhasRegimes.length;
  const linhasFixos = ITENS_FIXOS_MIGRACAO.map(
    (t, i) => `${baseNum + i + 1}. ${t}`,
  );
  const checklist = [...linhasRegimes, ...linhasFixos].join('\n');

  const obs = String(payload.observacao_livre || '').trim();
  const fechamentoDisp =
    prefixoContratante && verboSolicitar.includes('vimos')
      ? 'Colocamo-nos à disposição para alinhar prazos e forma de entrega.'
      : 'Coloco-me à disposição para alinhar prazos e forma de entrega.';

  const nomeEmpresaSolicitante = empresa
    ? ((empresa.razao_social || empresa.nome_fantasia || '').trim() || '_______________')
    : '_______________';

  const usaNos = Boolean(prefixoContratante && verboSolicitar.includes('vimos'));
  const pedidoDadosEscritorio = usaNos
    ? `Solicitamos, ainda, o encaminhamento dos dados cadastrais completos do escritório contábil (razão social ou denominação, CNPJ, endereço completo, nome do profissional responsável e número de registro no CRC), necessários para elaboração do distrato da prestação de serviços contábeis entre esse escritório e nossa empresa, conforme o disposto na ${RES_CFC_1590} (Capítulo II — Do distrato de prestação de serviços contábeis).`
    : `Solicito, ainda, o encaminhamento dos dados cadastrais completos do escritório contábil (razão social ou denominação, CNPJ, endereço completo, nome do profissional responsável e número de registro no CRC), necessários para elaboração do distrato da prestação de serviços contábeis entre esse escritório e a empresa contratante, conforme o disposto na ${RES_CFC_1590} (Capítulo II — Do distrato de prestação de serviços contábeis).`;

  const pedidoCertificadoDigital = usaNos
    ? 'Solicitamos, ainda, informações sobre o certificado digital ICP-Brasil utilizado para transmissões em nome da empresa (em geral e-CNPJ da pessoa jurídica e/ou e-CPF do representante legal, conforme o caso): tipo A1 (arquivo instalado em computador) ou A3 (token ou cartão), titular, validade e se o escritório possui ou possuía em custódia cópia do certificado, arquivo (.pfx) ou token. Havendo devolução, que seja feita de forma segura (presencial, malote ou outro canal acordado). Não solicitamos o envio de arquivo de certificado nem de senha por e-mail.'
    : 'Solicito, ainda, informações sobre o certificado digital ICP-Brasil utilizado para transmissões em nome da empresa (em geral e-CNPJ e/ou e-CPF do representante legal, conforme o caso): tipo A1 ou A3 (token/cartão), titular, validade e se o escritório possui ou possuía em custódia cópia do certificado, arquivo (.pfx) ou token. Havendo devolução, que seja feita de forma segura (presencial, malote ou outro canal acordado). Não se deve enviar arquivo de certificado nem senha por e-mail.';

  const corpo = `CARTA DE SOLICITAÇÃO DE DOCUMENTAÇÃO PARA MIGRAÇÃO CONTÁBIL

${local}, ${dataExtenso}.

Ao responsável pelos serviços contábeis em nome da empresa,

${prefixoContratante}${verboSolicitar} a entrega da documentação contábil, fiscal, trabalhista e demais arquivos digitais de titularidade da empresa, necessários à continuidade dos serviços e à adequada transição de responsabilidade técnica, nos termos da legislação aplicável e da ${RES_CFC_1590}.

${pedidoDigital} para o e-mail ${email}, para acompanhamento pelo novo escritório contábil.

${pedidoDadosEscritorio}

${pedidoCertificadoDigital}

Segue rol exemplificativo da documentação e das obrigações acessórias a serem entregues, conforme aplicável ao caso da empresa, sem prejuízo de outros documentos necessários:

${checklist}
${obs ? `\nObservações adicionais:\n${obs}\n` : ''}
${fechamentoDisp}

Atenciosamente,

${nomeEmpresaSolicitante}

E-mail para envio de documentação (cópia / comprovação): ${email}`;

  return corpo;
}

async function generatePdfBuffer(plainText, tenantSlug) {
  return cpsService.generateBrandedPdfBuffer(plainText, {
    pdfTitle: 'Carta documentação contábil',
    subtitleLine: 'Solicitação de documentos ao contador anterior',
    mainTitle: 'CARTA DE SOLICITAÇÃO DE DOCUMENTAÇÃO',
    headerTag: 'CARTA',
    headerTagSub: 'DOCUMENTAÇÃO',
    titleHtml: 'Carta de <em>Solicitação de Documentação</em>',
    tenantSlug,
  });
}

module.exports = {
  buildCartaTexto,
  generatePdfBuffer,
  EMAIL_PADRAO,
  loadItensChecklistRegimes,
};
