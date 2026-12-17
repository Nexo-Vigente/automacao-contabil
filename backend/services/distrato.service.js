/**
 * Distrato de prestação de serviços contábeis — apenas CONTRATANTE (empresa) e CONTRATADO (contador anterior).
 * Conteúdo alinhado ao Cap. II da Resolução CFC nº 1.590/2020 (arts. 6º a 10º). Revisão jurídica recomendada.
 */
const cpsService = require('../modulos/cps/cps.service');

const MESES_EXTENSO = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function isoParaExtenso(iso) {
  if (iso == null || String(iso).trim() === '') return null;
  const m = String(iso).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  if (mo < 0 || mo > 11 || day < 1 || day > 31) return null;
  const mes = MESES_EXTENSO[mo];
  return `${String(day).padStart(2, '0')} de ${mes} de ${y}`;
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

function pickSocioPrincipal(empresa) {
  const qsa = empresa?.qsa;
  if (!Array.isArray(qsa) || qsa.length === 0) {
    return { nome: '', cpf: '', qualificacao: 'empresário(a)' };
  }
  const s = qsa[0];
  const cpfRaw = s.cnpj_cpf_do_socio || '';
  const d = onlyDigits(cpfRaw);
  const cpf = d.length === 11 ? cpsService.formatCpf(cpfRaw) : cpfRaw;
  return {
    nome: (s.nome_socio || '').trim(),
    cpf,
    qualificacao: (s.qualificacao_socio || 'empresário(a)').trim() || 'empresário(a)',
  };
}

function buildEnderecoEmpresa(empresa) {
  const tipo = (empresa.tipo_logradouro || '').trim();
  const log = (empresa.logradouro || '').trim();
  const num = (empresa.numero || 'S/N').toString().trim();
  const comp = (empresa.complemento || '').trim();
  const bairro = (empresa.bairro || '').trim();
  const mun = (empresa.municipio || '').trim();
  const uf = (empresa.uf || '').trim();
  const cep = onlyDigits(empresa.cep).slice(0, 8);
  const cepFmt = cep.length === 8 ? `${cep.slice(0, 5)}-${cep.slice(5)}` : '';
  const partes = [];
  if (tipo || log) partes.push(`${tipo ? `${tipo} ` : ''}${log}, n° ${num}`);
  if (comp) partes.push(comp);
  if (bairro) partes.push(bairro);
  const cidade = mun && uf ? `${mun}/${uf}` : mun || uf;
  if (cidade) partes.push(`na cidade de ${cidade}`);
  if (cepFmt) partes.push(`CEP ${cepFmt}`);
  return partes.join(', ');
}

function formatDocAntigo(payload) {
  const nome = String(payload.antigo_nome_razao || '').trim();
  const crc = String(payload.antigo_crc || '').trim();
  const end = String(payload.antigo_endereco || '').trim();
  const cnpjDigits = onlyDigits(payload.antigo_cnpj);
  const cpfDigits = onlyDigits(payload.antigo_cpf);
  const partes = [
    `${nome}, com escritório em ${end}, registrado(a) no CRC sob o n° ${crc}`,
  ];
  if (cnpjDigits.length === 14) partes.push(`CNPJ (MF) ${cpsService.formatCnpj(cnpjDigits)}`);
  if (cpfDigits.length === 11) partes.push(`CPF (MF) ${cpsService.formatCpf(cpfDigits)}`);
  return partes.join(', ');
}

/**
 * @param {object} params
 * @param {object} params.empresa
 * @param {object} params.payload — campos do formulário (snake_case)
 */
function buildDistratoText({ empresa, payload }) {
  const razao = (empresa.razao_social || empresa.nome_fantasia || '').trim() || '_______________';
  const cnpjEmp = cpsService.formatCnpj(empresa.cnpj);
  const endEmp = buildEnderecoEmpresa(empresa);
  const socio = pickSocioPrincipal(empresa);
  const repNome = String(payload.representante_nome || '').trim() || socio.nome || '_______________';
  const repCpfRaw = String(payload.representante_cpf || '').trim() || socio.cpf;
  const repCpf =
    onlyDigits(repCpfRaw).length === 11 ? cpsService.formatCpf(repCpfRaw) : repCpfRaw || '_______________';
  const repQual =
    String(payload.representante_qualificacao || '').trim() || socio.qualificacao || 'representante legal';

  const contratoData = String(payload.contrato_anterior_data || '').trim();
  const prazoDias = (() => {
    const n = parseInt(String(payload.prazo_entrega_dias || '60').replace(/\D/g, ''), 10);
    if (Number.isNaN(n) || n < 1) return 60;
    return Math.min(n, 365);
  })();

  const dataLocal =
    isoParaExtenso(payload.data_assinatura_distrato) || hojeExtensoSaoPaulo();

  const antigoBloco = formatDocAntigo(payload);

  const obsServ = String(payload.observacoes_servicos || '').trim();
  const obsAcess = String(payload.obrigacoes_acessorias_obs || '').trim();

  const intro = `DISTRATO DE PRESTAÇÃO DE SERVIÇOS CONTÁBEIS E CESSAÇÃO DE RESPONSABILIDADES

Pelo presente instrumento particular, de um lado ${razao}, pessoa jurídica de direito privado, inscrita no CNPJ (MF) sob o n° ${cnpjEmp}, com sede em ${endEmp}, doravante denominada CONTRATANTE, neste ato representada por ${repNome}, CPF n° ${repCpf}, na qualidade de ${repQual}, e de outro lado ${antigoBloco}, doravante denominado(a) CONTRATADO(A), têm entre si justo e contratado o seguinte:`;

  const cl1 = `CLÁUSULA PRIMEIRA. As partes, de comum acordo, dão por rescindido o instrumento de Contrato de Prestação de Serviços Contábeis firmado em ${contratoData}, sem que reste qualquer vínculo obrigacional entre elas, exceto pelo disposto nas cláusulas seguintes e na legislação aplicável.`;

  const cl2 = `CLÁUSULA SEGUNDA. O presente distrato estabelece a cessação das responsabilidades na forma do Capítulo II da Resolução CFC nº 1.590, de 19 de março de 2020, observada a boa-fé e a transparência entre as partes.`;

  const cl3 = `CLÁUSULA TERCEIRA. Nos termos do art. 7º da Resolução CFC nº 1.590/2020, cabe à CONTRATANTE recepcionar os documentos de sua titularidade que estejam em poder do(a) CONTRATADO(A), podendo indicar representante para tanto, mediante autorização por escrito.`;

  const cl4 = `CLÁUSULA QUARTA. Nos termos do art. 9º da Resolução CFC nº 1.590/2020, a forma e o prazo de devolução de livros contábeis e auxiliares, documentos e arquivos das obrigações fiscais entregues ao Fisco, inclusive arquivos eletrônicos, ficam assim estabelecidos: o(a) CONTRATADO(A) entregará à CONTRATANTE, mediante protocolo ou outro meio idôneo de comprovação, toda a documentação disponível em seu poder, no prazo de até ${prazoDias} dias contados da assinatura deste instrumento. A relação detalhada dos documentos entregues poderá constar em termo anexo ou de conferência assinado pelas partes.

PARÁGRAFO ÚNICO. Nos termos do parágrafo único do art. 9º da Resolução CFC nº 1.590/2020, cabe ao(a) CONTRATADO(A) a elaboração das demonstrações contábeis do período correspondente à sua responsabilidade técnica, salvo disposição expressa em contrário neste instrumento.`;

  const cl5 = `CLÁUSULA QUINTA. Nos termos do art. 10 da Resolução CFC nº 1.590/2020, ao(à) CONTRATADO(A) rescindente caberá o cumprimento das obrigações tributárias acessórias cujo período de competência tenha decorrido na vigência do contrato ora rescindido, ainda que o prazo de vencimento da exigência seja posterior ao término da vigência contratual, salvo expressa disposição em sentido contrário neste instrumento.`;

  const cl6 = `CLÁUSULA SEXTA. A CONTRATANTE declara ciência de que, conforme o art. 8º da Resolução CFC nº 1.590/2020, eventual profissional que venha a assumir a responsabilidade técnica deverá ser informado, por sua iniciativa, acerca dos fatos de que deva tomar conhecimento para a continuidade dos serviços.`;

  const cl7 = `CLÁUSULA SÉTIMA. Fica desde já consignado que, na hipótese de impossibilidade de celebração do distrato por recusa de uma das partes, a parte interessada deverá observar o procedimento de notificação previsto no parágrafo único do art. 6º da Resolução CFC nº 1.590/2020.`;

  const blocos = [intro, '', cl1, '', cl2, '', cl3, '', cl4, '', cl5, '', cl6, '', cl7];

  if (obsServ) {
    blocos.push('', `DAS ATIVIDADES — ESPECIFICAÇÃO DAS PARTES`, '', obsServ);
  }
  if (obsAcess) {
    blocos.push('', `OBRIGAÇÕES ACESSÓRIAS — ACORDO DAS PARTES`, '', obsAcess);
  }

  blocos.push(
    '',
    `E, por estarem assim justas e contratadas, firmam o presente distrato em duas vias de igual teor e forma, na presença das testemunhas abaixo.`,
    '',
    `______________________________________________`,
    `${dataLocal}.`,
    '',
    `_________________________________                    _________________________________`,
    `CONTRATANTE                                          CONTRATADO(A)`,
    '',
    `Testemunhas:`,
    '',
    `1. _________________________________  CPF: ____________________`,
    '',
    `2. _________________________________  CPF: ____________________`,
  );

  return blocos.join('\n');
}

function validatePayload(payload) {
  const nome = String(payload.antigo_nome_razao || '').trim();
  const crc = String(payload.antigo_crc || '').trim();
  const end = String(payload.antigo_endereco || '').trim();
  const contratoData = String(payload.contrato_anterior_data || '').trim();
  if (!nome) throw new Error('Informe o nome ou razão social do contador / escritório anterior.');
  if (!crc) throw new Error('Informe o registro no CRC do contador anterior.');
  if (!end) throw new Error('Informe o endereço do escritório do contador anterior.');
  if (!contratoData) throw new Error('Informe a data ou referência do contrato anterior (ex.: data de assinatura).');
}

async function generatePdfBuffer(plainText, tenantSlug) {
  return cpsService.generateBrandedPdfBuffer(plainText, {
    pdfTitle: 'Distrato contábil',
    subtitleLine: 'Distrato entre contratante e contador anterior',
    mainTitle: 'DISTRATO DE PRESTAÇÃO DE SERVIÇOS CONTÁBEIS',
    headerTag: 'DISTRATO',
    headerTagSub: 'CONTÁBIL',
    titleHtml: 'Distrato de <em>Prestação de Serviços</em>',
    tenantSlug,
  });
}

module.exports = {
  buildDistratoText,
  validatePayload,
  generatePdfBuffer,
};
