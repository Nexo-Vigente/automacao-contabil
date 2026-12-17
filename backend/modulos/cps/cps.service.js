/**
 * Contrato de Prestação de Serviços (CPS) — texto + PDF (PDFKit).
 * Planos do pacote portal e contabilidade.
 * Marca do escritório configurável por env.
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { pool } = require('../../config/database');
const { decryptSensitiveFields } = require('../../utils/encryptFields');
const { getTenantContext } = require('../../nucleo/tenant/tenant-context');
const {
  requireCpsTenantConfig,
  requireTenantLogoPath,
  isCpsTenantConfigError,
  tenantUsaHonorariosLivres: tenantUsaHonorariosLivresCfg,
} = require('./cps-tenant-config');
const marcaEscritorio = require('./marca-escritorio.service');
const docPdf = require('./escritorio-documento-pdf.service');

/** Plano personalizado (valor e funcionários via body) */
const CPS_PLAN_CUSTOM_ID = 'custom';

/** CPS com cláusula do portal de imóveis (padrão). */
const CPS_VARIANT_3D = 'cps_3d';
/** CPS só contábil, sem portal. A marca sai do cadastro do escritório. */
const CPS_VARIANT_CI = 'cps_ci';
/**
 * CPS Contador — apoio administrativo + suporte TI (CNAEs 8211/6209).
 * Sem responsabilidade técnica contábil. O representante é o que o escritório
 * cadastrou em Configurações.
 */
const CPS_VARIANT_CO = 'cps_co';
/**
 * Nexo Automação Contábil — licenca SaaS + acompanhamento informacional ativo.
 * Sem responsabilidade tecnica contabil; valores mensal e de implantacao sao livres.
 */
const CPS_VARIANT_PLATAFORMA = 'cps_plataforma';

function normalizeCpsVariant(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === CPS_VARIANT_PLATAFORMA || s === 'plataforma' || s === 'plataforma_ci') return CPS_VARIANT_PLATAFORMA;
  if (s === CPS_VARIANT_CO || s === 'co' || s === 'contador') return CPS_VARIANT_CO;
  if (s === CPS_VARIANT_CI || s === 'ci' || s === 'centro_investimentos') return CPS_VARIANT_CI;
  return CPS_VARIANT_3D;
}

/**
 * Os modelos cps_3d / cps_co / cps_plataforma só aparecem se o slug estiver
 * em CPS_TRES_VARIANTES_SLUGS. Vazio = todo escritório usa um modelo só (cps_ci).
 * @param {{ slug?: string }|null|undefined} tenant
 * @returns {boolean}
 */
function tenantTemTresVariantesCps(tenant) {
  const s = String(tenant?.slug || '').toLowerCase().trim();
  if (!s) return false;
  const raw = process.env.CPS_TRES_VARIANTES_SLUGS || '';
  const allow = String(raw)
    .split(',')
    .map((x) => x.toLowerCase().trim())
    .filter(Boolean);
  return allow.includes(s);
}

/**
 * Normaliza variante pedida pelo cliente; se o tenant não for CI, ignora e usa só cps_ci.
 * @param {string|null|undefined} raw
 * @param {{ slug?: string }|null|undefined} tenant
 * @returns {string}
 */
function resolverVarianteCpsParaTenant(raw, tenant) {
  if (!tenantTemTresVariantesCps(tenant)) return CPS_VARIANT_CI;
  return normalizeCpsVariant(raw);
}

function adaptPlanLabelForVariant(label, variant) {
  if (normalizeCpsVariant(variant) !== CPS_VARIANT_CI) return label;
  return String(label).replace(/Portal \+ contabilidade/gi, 'Contabilidade');
}

/**
 * Apenas Portal + contabilidade (pacote único). Valores de referência do portal de imóveis.
 * Na 1ª cláusula o texto segue o modelo CPS - cópia.txt: honorário mensal único; itens 1–3 sem valores parciais.
 */
const CPS_PLANS = [
  {
    id: 'portal_pro_0',
    label: 'Portal + contabilidade — R$ 197,90/mês, até 0 funcionários na folha (corretor autônomo / sem empregados terceiros).',
    valor: 197.9,
    max_funcionarios: 0,
  },
  {
    id: 'portal_pro_3',
    label: 'Portal + contabilidade — R$ 300,00/mês, até 3 funcionários na folha.',
    valor: 300,
    max_funcionarios: 3,
  },
  {
    id: 'portal_pro_10',
    label: 'Portal + contabilidade — R$ 500,00/mês, até 10 funcionários na folha.',
    valor: 500,
    max_funcionarios: 10,
  },
];

function getPlan(planId) {
  return CPS_PLANS.find((p) => p.id === planId) || null;
}

/** Texto da linha 3 (DP) conforme quantidade máxima de funcionários no pacote */
function tituloDpFuncionarios(maxFuncionarios) {
  const n = Number(maxFuncionarios);
  if (Number.isNaN(n) || n < 0) return 'até ___ funcionário(s).';
  if (n === 0) {
    return 'até 0 funcionários (sem folha de empregados de terceiros; apenas pró-labore do representante quando aplicável).';
  }
  return `até ${n} funcionário(s) na folha de pagamento.`;
}

/**
 * Resolve valor mensal, rótulo e teto de funcionários (fixo ou personalizado).
 */
function resolvePlanForContract(planId, overrides = {}) {
  const slug = getTenantContext()?.tenant?.slug || overrides.tenantSlug;
  const permiteExcedentes = require('./modelos-tenant').carregar(slug)?.permiteExcedentes;
  if (planId === CPS_PLAN_CUSTOM_ID) {
    const rawV = overrides.valor_mensal;
    const v =
      typeof rawV === 'number' && !Number.isNaN(rawV)
        ? rawV
        : parseFloat(String(rawV ?? '').replace(/\s/g, '').replace(',', '.'), 10);
    const rawN = overrides.funcionarios_max;
    const n =
      typeof rawN === 'number' && !Number.isNaN(rawN)
        ? Math.floor(rawN)
        : parseInt(String(rawN ?? '').replace(/\D/g, ''), 10);
    if (Number.isNaN(v) || v <= 0) {
      throw new Error('Plano personalizado: informe valor_mensal (número > 0).');
    }
    if (Number.isNaN(n) || n < 0) {
      throw new Error('Plano personalizado: informe funcionarios_max (quantidade máxima de funcionários na folha, ≥ 0).');
    }
    const valor = Math.round(v * 100) / 100;
    const qtdInformada = overrides.quantidade_funcionarios_folha;
    if (qtdInformada !== undefined && qtdInformada !== null && String(qtdInformada).trim() !== '') {
      const q = parseInt(String(qtdInformada).replace(/\D/g, ''), 10);
      if (Number.isNaN(q) || q < 0) {
        throw new Error('Quantidade de funcionários na folha inválida (use um número ≥ 0).');
      }
      if (q > n && !permiteExcedentes) {
        throw new Error(
          `Quantidade de funcionários (${q}) acima do máximo informado para o plano personalizado (${n}).`,
        );
      }
    }
    return {
      valor,
      // Neutro: sem "Portal". Em cps_3d o adaptPlanLabel não mexe; catálogo fixo ainda usa Portal.
      label: `Plano personalizado — honorário mensal ${formatMoney(valor)}, ${tituloDpFuncionarios(n)}`,
      maxFuncionarios: n,
    };
  }
  const p = getPlan(planId);
  if (!p) {
    throw new Error('Plano de CPS inválido.');
  }
  const qtdInformada = overrides.quantidade_funcionarios_folha;
  if (qtdInformada !== undefined && qtdInformada !== null && String(qtdInformada).trim() !== '') {
    const q = parseInt(String(qtdInformada).replace(/\D/g, ''), 10);
    if (Number.isNaN(q) || q < 0) {
      throw new Error('Quantidade de funcionários na folha inválida (use um número ≥ 0).');
    }
    if (q > p.max_funcionarios && !permiteExcedentes) {
      throw new Error(
        `Quantidade de funcionários (${q}) acima do limite do plano selecionado (até ${p.max_funcionarios}).`,
      );
    }
  }
  return {
    valor: p.valor,
    label: p.label,
    maxFuncionarios: p.max_funcionarios,
  };
}

function listPlans() {
  const fixed = CPS_PLANS.map((p) => ({
    id: p.id,
    label: p.label,
    valor: p.valor,
    valor_formatado: formatMoney(p.valor),
    max_funcionarios: p.max_funcionarios,
    requires_custom: false,
  }));
  return [
    ...fixed,
    {
      id: CPS_PLAN_CUSTOM_ID,
      label: 'Personalizado — defina valor mensal e quantidade máxima de funcionários na folha.',
      valor: null,
      valor_formatado: '—',
      max_funcionarios: null,
      requires_custom: true,
    },
  ];
}

function onlyDigits(s) {
  return String(s || '').replace(/\D/g, '');
}

function formatCnpj(v) {
  const d = onlyDigits(v).slice(0, 14);
  if (d.length !== 14) return v || '';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function formatCpf(v) {
  const d = onlyDigits(v).slice(0, 11);
  if (d.length !== 11) return v || '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formatCep(v) {
  const d = onlyDigits(v).slice(0, 8);
  if (d.length !== 8) return v || '';
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function formatMoney(n) {
  const num = Number(n);
  if (Number.isNaN(num)) return 'R$ 0,00';
  return `R$ ${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function valorPorExtensoSimples(n) {
  const unidades = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
  const especiais = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const dezenas = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const centenas = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
  function ate999(v) {
    if (v === 100) return 'cem';
    const partes = [];
    const c = Math.floor(v / 100);
    const resto = v % 100;
    if (c) partes.push(centenas[c]);
    if (resto >= 10 && resto < 20) partes.push(especiais[resto - 10]);
    else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      if (d) partes.push(dezenas[d]);
      if (u) partes.push(unidades[u]);
    }
    return partes.join(' e ');
  }
  function inteiro(v) {
    if (v === 0) return 'zero';
    if (v < 1000) return ate999(v);
    const mil = Math.floor(v / 1000);
    const resto = v % 1000;
    return `${mil === 1 ? 'mil' : `${ate999(mil)} mil`}${resto ? `${resto < 100 ? ' e ' : ' '}${ate999(resto)}` : ''}`;
  }
  const valor = Math.round(Number(n) * 100);
  if (!Number.isFinite(valor) || valor < 0 || valor > 99999999) return formatMoney(n);
  const reais = Math.floor(valor / 100);
  const centavos = valor % 100;
  const partes = [];
  if (reais) partes.push(`${inteiro(reais)} ${reais === 1 ? 'real' : 'reais'}`);
  if (centavos) partes.push(`${inteiro(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
  return partes.join(' e ') || 'zero reais';
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEnderecoEmpresa(empresa) {
  const tipo = (empresa.tipo_logradouro || '').trim();
  const log = (empresa.logradouro || '').trim();
  const num = (empresa.numero || 'S/N').toString().trim();
  const comp = (empresa.complemento || '').trim();
  const bairro = (empresa.bairro || '').trim();
  const mun = (empresa.municipio || '').trim();
  const uf = (empresa.uf || '').trim();
  const cep = empresa.cep ? formatCep(empresa.cep) : '';
  const partes = [];
  if (tipo || log) partes.push(`${tipo ? `${tipo} ` : ''}${log}, n° ${num}`);
  if (comp) partes.push(comp);
  if (bairro) partes.push(bairro);
  const cidade = mun && uf ? `${mun}/${uf}` : mun || uf;
  if (cidade) partes.push(`na cidade de ${cidade}`);
  if (cep) partes.push(`CEP ${cep}`);
  return partes.join(', ');
}

function pickSocioPrincipal(qsa) {
  if (!Array.isArray(qsa) || qsa.length === 0) {
    return { nome: '', cpf: '', qualificacao: 'empresário(a)' };
  }
  const s = qsa[0];
  const cpfRaw = s.cnpj_cpf_do_socio || '';
  const cpf = onlyDigits(cpfRaw).length === 11 ? formatCpf(cpfRaw) : cpfRaw;
  return {
    nome: (s.nome_socio || '').trim(),
    cpf,
    qualificacao: (s.qualificacao_socio || 'empresário(a)').trim() || 'empresário(a)',
  };
}

/** Azul do portal de imóveis (painel). */
const CPS_COR_PRIMARIA = process.env.CPS_COR_PRIMARIA || '#0A4B8F';
const CPS_COR_BARRA_TOPO = process.env.CPS_COR_BARRA_TOPO || '#082f5c';

/** Teal escuro — variante contábil sem portal. */
const CPS_CI_COR_PRIMARIA = process.env.CPS_CI_COR_PRIMARIA || '#0f766e';
const CPS_CI_COR_BARRA_TOPO = process.env.CPS_CI_COR_BARRA_TOPO || '#0a3d3c';

/** Navy + dourado — CPS Contador. */
const CPS_CO_COR_PRIMARIA = process.env.CPS_CO_COR_PRIMARIA || '#15223f';
const CPS_CO_COR_BARRA_TOPO = process.env.CPS_CO_COR_BARRA_TOPO || '#15223f';
const CPS_CO_COR_ACCENT = process.env.CPS_CO_COR_ACCENT || '#c6a23a';

/**
 * Portal de imóveis — limites alinhados ao contrato SaaS do portal
 * e à API de prospecção (trial 3 / assinatura paga 30 pesquisas/mês).
 */
const CPS_PORTAL_3D_ITENS = [
  'Acesso ao painel da plataforma digital de imóveis para cadastro, publicação e gestão de anúncios de imóveis;',
  'Limite de até 10.000 (dez mil) imóveis cadastrados por corretor/usuário do plano, conforme parametrização do sistema;',
  'Ferramenta de prospecção de leads (buscas e listas): até 30 (trinta) pesquisas por mês civil com assinatura paga ativa do pacote; em período de teste sem assinatura paga, até 3 (três) pesquisas por mês civil, conforme registros técnicos da plataforma;',
  'Assistente do Corretor (IA via campo de mensagens do chat no painel): até 200 (duzentas) consultas por mês civil com assinatura paga ativa do pacote Portal + Contabilidade, contabilizadas conforme registros técnicos da plataforma;',
  'Base jurídica (modelos e documentos acessados por botões ou cards na interface da plataforma), conforme versão em produção: o uso nesse modo não consome a franquia mensal de consultas do Assistente do Corretor prevista no item anterior;',
  'Encaminhamento de contatos de interessados nos anúncios ao corretor, divulgação na vitrine do portal e demais funcionalidades do painel disponibilizadas durante a vigência, respeitados os limites acima e eventuais atualizações técnicas.',
];

/**
 * Identidade do CONTRATADO = marca cadastrada na Config do escritório.
 * @param {string} [tenantSlug]
 */
async function getIdentidadeContratada(tenantSlug) {
  const m = await marcaEscritorio.requireMarcaEscritorio(tenantSlug);
  return {
    razao: m.razao_social,
    cnpj: m.cnpj,
    fantasia: m.nome_fantasia,
    endereco: m.endereco,
    repNome: m.contador_nome,
    repCpf: m.contador_cpf,
    crc: m.contador_crc,
    foro: m.foro,
    pix_chave: m.pix_chave,
    pagamento_metodo: m.pagamento_metodo || 'pix',
  };
}

/** Cláusula CONTRATADA dinâmica — dados do tenant (EI = "representada por si própria"). */
function montarClausulaContratada(ident, { html = false } = {}) {
  const b = html ? (s) => `<b>${s}</b>` : (s) => s;
  const fant = ident.fantasia && ident.fantasia.toUpperCase() !== ident.razao.toUpperCase()
    ? ` (nome fantasia ${b(ident.fantasia.toUpperCase())})`
    : '';
  const ei = !!ident.repNome && ident.razao.toUpperCase() === ident.repNome.toUpperCase();
  const sede = ident.endereco ? `, com sede na ${ident.endereco}` : '';
  const cpfTxt = ident.repCpf ? `, inscrit${ei ? 'a' : 'o'} no CPF sob o nº ${formatCpf(ident.repCpf)}` : '';
  const crcTxt = ident.crc ? `, ${marcaEscritorio.formatarCrc(ident.crc)}` : '';
  const endTxt = ident.repEndereco ? `, residente e domiciliado(a) na ${ident.repEndereco}` : '';
  const rep = ei
    ? `neste ato representada por si própria${cpfTxt}`
    : (ident.repNome
      ? `neste ato representada por ${ident.repNome}${cpfTxt}${crcTxt}${endTxt}`
      : 'neste ato representada na forma de seus atos constitutivos');
  const qualificacao = ei ? 'empresária individual' : 'pessoa jurídica de direito privado';
  return `${b('CONTRATADA:')} ${b(ident.razao.toUpperCase())}${fant}, ${qualificacao}, inscrita no CNPJ sob o nº ${formatCnpj(ident.cnpj)}${sede}, ${rep}, doravante denominada ${b('CONTRATADA')};`;
}

/**
 * Slug do tenant atual: override explícito → contexto da request → DEV_TENANT.
 */
function resolverSlugTenant(explicit) {
  return marcaEscritorio.resolverSlug(explicit);
}

/**
 * Config do CONTRATADO = marca na Config do escritório.
 */
async function getContratadoConfig(_variant, tenantSlug) {
  const m = await marcaEscritorio.requireMarcaEscritorio(tenantSlug);
  return marcaEscritorio.toContratadoCfg(m);
}

function resolveCpsLogoPath(cfg) {
  const explicit = (cfg.logo_path || '').trim();
  if (explicit && fs.existsSync(explicit)) return explicit;
  return null;
}

/**
 * Data por extenso em pt-BR, fuso America/Sao_Paulo (vigência e assinatura).
 */
function dataPorExtensoSaoPaulo(date = new Date()) {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).formatToParts(date);
  const day = parts.find((p) => p.type === 'day')?.value || '';
  const monthRaw = parts.find((p) => p.type === 'month')?.value || '';
  const year = parts.find((p) => p.type === 'year')?.value || '';
  const month =
    monthRaw.length > 0 ? monthRaw.charAt(0).toUpperCase() + monthRaw.slice(1) : '';
  return `${day} de ${month} de ${year}`;
}

function hojeExtenso() {
  return dataPorExtensoSaoPaulo(new Date());
}

const MESES_EXTENSO = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** Converte "YYYY-MM-DD" em "DD de Mês de AAAA" (calendário civil, sem deslocar dia). */
function dataExtensoFromIsoDateString(raw) {
  if (raw == null || String(raw).trim() === '') return null;
  const m = String(raw).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10) - 1;
  const day = parseInt(m[3], 10);
  if (mo < 0 || mo > 11 || day < 1 || day > 31) return null;
  const mes = MESES_EXTENSO[mo];
  if (!mes) return null;
  return `${String(day).padStart(2, '0')} de ${mes} de ${y}`;
}

/** Dia do mês (1–31) para vencimento dos honorários na cláusula sétima; padrão 20, como no modelo CPS - cópia.txt. */
function resolveDiaVencimentoHonorarios(overrides) {
  const raw = overrides.dia_vencimento_honorarios;
  if (raw === undefined || raw === null || String(raw).trim() === '') return 20;
  const n =
    typeof raw === 'number' && !Number.isNaN(raw)
      ? Math.floor(raw)
      : parseInt(String(raw).replace(/\D/g, ''), 10);
  if (Number.isNaN(n) || n < 1 || n > 31) {
    throw new Error('Dia de vencimento dos honorários inválido (informe um número de 1 a 31).');
  }
  return n;
}

function foroDoContrato(origem) {
  const foro = String(origem?.foro || '').trim();
  return foro || 'comarca do domicílio do contratado';
}

function linhaLocalData(origem, data) {
  const foro = String(origem?.foro || '').trim();
  const cidade = foro.replace(/^comarca de\s+/i, '').split(',')[0].trim();
  return cidade ? `${cidade}, ${data}.` : `${data}.`;
}

/**
 * Monta o texto integral do CPS.
 * @param {object} params
 * @param {object} params.empresa — registro empresa (API /empresas/:id)
 * @param {string} params.planId — id em CPS_PLANS ou "custom"
 * @param {object} [params.overrides] — representante; se custom: valor_mensal, funcionarios_max
 */
async function buildContractText({ empresa, planId, overrides = {} }) {
  const authenticatedSlug = getTenantContext()?.tenant?.slug;
  if (authenticatedSlug) overrides = { ...overrides, tenantSlug: authenticatedSlug };
  const variant = normalizeCpsVariant(overrides.cps_variant);
  if (variant === CPS_VARIANT_PLATAFORMA) {
    return buildContractTextPlataforma({ empresa, overrides });
  }
  if (variant === CPS_VARIANT_CO) {
    return buildContractTextContador({ empresa, overrides });
  }
  const resolved = resolvePlanForContract(planId, overrides);
  const label = adaptPlanLabelForVariant(resolved.label, variant);
  const diaVencimentoHonorarios = resolveDiaVencimentoHonorarios(overrides);
  const { valor, maxFuncionarios } = resolved;
  const regimeSn = overrides.regime_contratacao !== 'lucro_presumido';
  const regimeTxt = regimeSn
    ? 'Regime tributário da contratante: Simples Nacional.'
    : 'Regime tributário da contratante: Lucro Presumido.';
  const cfg = await getContratadoConfig(variant, overrides.tenantSlug);
  const razao = (empresa.razao_social || empresa.nome_fantasia || 'CONTRATANTE').trim();
  const cnpjFmt = formatCnpj(empresa.cnpj);
  const endereco = buildEnderecoEmpresa(empresa);

  const socio = pickSocioPrincipal(empresa.qsa);
  const repNome = (overrides.representante_nome || socio.nome || '_______________________').trim();
  const repCpf = overrides.representante_cpf
    ? formatCpf(overrides.representante_cpf)
    : socio.cpf || '_______________________';
  const repEnd =
    (overrides.representante_endereco || '').trim() ||
    '_______________________________________________________';
  const qualifRep = (overrides.representante_qualificacao || socio.qualificacao || 'empresário(a)').trim();

  const valorFmt = formatMoney(valor);
  const valorExtenso = valorPorExtensoSimples(valor);
  const dpEscopo = tituloDpFuncionarios(maxFuncionarios);

  const pessoaFisica = ['PF', 'PF_CEI'].includes(empresa.tipo_pessoa);
  const cpfContratante = formatCpf(empresa.cpf || overrides.representante_cpf);
  const ceiCaepf = onlyDigits(empresa.cei_caepf || '');
  const identificacaoContratante = pessoaFisica
    ? `pessoa física inscrita no CPF sob o n.º ${cpfContratante}${ceiCaepf ? ` e no ${ceiCaepf.length === 14 ? 'CAEPF' : 'CEI'} sob o n.º ${ceiCaepf}` : ''}`
    : `inscrita no CNPJ (MF) sob n.º ${cnpjFmt}`;
  const apoioOperacional = cfg.profissional_nome && cfg.profissional_cpf
    ? `, e ${cfg.profissional_nome}, inscrito(a) no CPF n.° ${cfg.profissional_cpf}, atuando em caráter de apoio operacional e administrativo, sem substituir a responsabilidade técnica do(a) Contador(a)`
    : '';
  const intro = `Pelo presente instrumento particular de Contrato de Prestação de Serviços Contábeis, de um lado ${razao} com endereço na ${endereco}, ${identificacaoContratante}, doravante denominada CONTRATANTE${pessoaFisica ? '' : `, neste ato representada por ${repNome}, brasileiro(a), ${qualifRep}, inscrito(a) CPF n.° ${repCpf}, residente e domiciliado(a) na ${repEnd}`}, e de outro lado ${cfg.contratado_razao}, pessoa jurídica inscrita no CNPJ n° ${cfg.contratado_cnpj}, com sede na ${cfg.escritorio_endereco}, doravante denominada CONTRATADO(A), representada por sua equipe, sendo ${cfg.contador_nome}, Contador(a), a responsável técnica pelos serviços contábeis objeto deste contrato, com registro no Conselho Regional de Contabilidade sob o nº ${cfg.contador_crc}${apoioOperacional}, mediante as cláusulas e condições seguintes, têm entre si justo e contratado o seguinte:`;

  const disposicaoRt = `DA RESPONSABILIDADE TÉCNICA E DO APOIO OPERACIONAL

Para todos os fins deste instrumento, inclusive perante terceiros e órgãos fiscalizadores, a responsabilidade técnica pelos serviços contábeis é exclusiva de ${cfg.contador_nome}, inscrito(a) no CRC sob o nº ${cfg.contador_crc}.${cfg.profissional_nome ? ` ${cfg.profissional_nome} exerce atividades de apoio operacional e administrativo vinculadas ao escritório, sem assunção de responsabilidade técnica contábil substituta da Contadora.` : ''}`;

  const cabecalhoServicos =
    variant === CPS_VARIANT_CI
      ? `SERVIÇOS CONTRATADOS

A CONTRATANTE contrata os serviços contábeis discriminados na Cláusula Primeira abaixo, pelo valor mensal único indicado na referida cláusula.`
      : `SERVIÇOS CONTRATADOS

A CONTRATANTE contrata o pacote único denominado "Portal + Contabilidade", integrado pelos serviços discriminados na Cláusula Primeira abaixo, pelo valor mensal único indicado na referida cláusula.`;

  const portalNumerado = CPS_PORTAL_3D_ITENS.map(
    (linha, idx) => `4.${idx + 1}. ${linha}`,
  ).join('\n');

  const blocoSecaoPortal =
    variant === CPS_VARIANT_CI
      ? ''
      : `
4. PORTAL DE IMÓVEIS (serviços de plataforma digital, sem confundir com a responsabilidade técnica contábil)
${portalNumerado}
`;

  const escopoSecoesExclusao = variant === CPS_VARIANT_CI ? '1 a 3' : '1 a 4';

  /* 1ª cláusula alinhada ao modelo CPS - cópia.txt: um único honorário mensal; itens 1–3 sem valores fracionados */
  const clausulaPrimeira = `CLÁUSULA PRIMEIRA.

Instrumento Particular de Contrato de Prestação de Serviços Profissionais Contábeis, administrativos e preparaçoes de documentos.

O profissional contratado obriga-se a prestar seus serviços profissionais ao contratante, nas seguintes áreas, pelo honorário mensal único de ${valorFmt} (${valorExtenso}), referente ao pacote contratado (${label}). ${regimeTxt} O pagamento dos honorários observará o disposto na cláusula sétima.

1. CONTABILIDADE
1.1. Elaboração da Contabilidade de acordo com as Normas Brasileiras de Contabilidade.
1.2. Emissão de balancetes.
1.3. Elaboração de Balanço Patrimonial e demais Demonstrações Contábeis obrigatórias.

2. OBRIGAÇÕES FISCAIS
2.1. Orientação e controle de aplicação dos dispositivos legais vigentes, sejam federais, estaduais ou municipais.
2.2. Elaboração dos registros fiscais obrigatórios, eletrônicos ou não, perante os órgãos municipais, estaduais e federais, bem como as demais obrigações que se fizerem necessárias.
2.3. Atendimento às demais exigências previstas na legislação, bem como aos eventuais procedimentos fiscais.

3. DEPARTAMENTO DE PESSOAL — ${dpEscopo}
3.1. Registros de empregados e serviços correlatos.
3.2. Elaboração da folha de pagamento dos empregados e de pró-labore, bem como das guias de recolhimento dos encargos sociais e tributos afins.
3.3. Elaboração, orientação e controle da aplicação dos preceitos da Consolidação das Leis do Trabalho, bem como daqueles atinentes à Previdência Social e de outros aplicáveis às relações de trabalho mantidas pela contratante.
${blocoSecaoPortal}
PARÁGRAFO PRIMEIRO. EMISSÃO DE NOTAS FISCAIS. A emissão de notas fiscais eletrônicas (NF-e, NFS-e ou equivalentes) relativas à atividade da CONTRATANTE é de sua responsabilidade, cabendo ao CONTRATADO a orientação técnica no limite do pacote contratado, ressalvados serviços extraordinários expressamente ajustados à parte.

PARÁGRAFO SEGUNDO. EXCLUSÕES DO VALOR MENSAL DO PACOTE. Não estão incluídos no honorário mensal único: serviços extraordinários previstos na cláusula nona; alterações societárias e atos na Junta Comercial; certidões, taxas e custas de terceiros; representação em processos administrativos ou judiciais; e demais demandas fora do escopo das seções ${escopoSecoesExclusao} desta cláusula, podendo ser cobrados à parte, com preço prévio acordado.${(() => {
    const raw = overrides.quantidade_funcionarios_folha;
    if (raw === undefined || raw === null || String(raw).trim() === '') return '';
    const q = parseInt(String(raw).replace(/\D/g, ''), 10);
    if (Number.isNaN(q) || q < 0) return '';
    return `\n\nNa data da assinatura deste instrumento, a contratante declara possuir ${q} empregado(s) na folha de pagamento, respeitado o limite de até ${maxFuncionarios} funcionário(s) previsto no plano contratado.`;
  })()}`;

  const resto = loadClausulasFixasDoArquivo();
  if (resto.clausula12 && String(cfg.foro || '').trim()) {
    resto.clausula12 = resto.clausula12.replace('comarca do domicílio do contratado', String(cfg.foro).trim());
  }

  const metodoPagContrato = marcaEscritorio.normalizarPagamentoMetodo(
    overrides.pagamento_metodo || cfg.pagamento_metodo || cfg.identidade?.pagamento_metodo,
  );
  const meioPagamento = marcaEscritorio.fraseMeioPagamento(metodoPagContrato, {
    pixChave: cfg.pix_chave || cfg.identidade?.pix_chave,
    cnpjFallback: cfg.contratado_cnpj,
  });

  const clausulaSetima = `CLÁUSULA SÉTIMA. O(A) contratante pagará ao contratado(a) pelos serviços prestados os honorários mensais de ${valorFmt} (${valorExtenso}), referente ao plano contratado, com vencimento todo dia ${diaVencimentoHonorarios} do mês subsequente.

PARÁGRAFO PRIMEIRO. O pagamento será efetuado ${meioPagamento} (de titularidade do(a) contratado(a)) ou outro meio acordado entre as partes.

PARÁGRAFO SEGUNDO. Os honorários serão reajustados anualmente em comum acordo entre as partes ou quando houver aumento dos serviços contratados.`;

  const inicioVigencia =
    dataExtensoFromIsoDateString(overrides.data_inicio_vigencia) || dataPorExtensoSaoPaulo(new Date());
  const dataAssinaturaExtenso =
    dataExtensoFromIsoDateString(overrides.data_assinatura) || dataPorExtensoSaoPaulo(new Date());
  const clausulaDecimaPrimeira = `CLÁUSULA DÉCIMA PRIMEIRA. Este instrumento é feito por tempo indeterminado, iniciando-se em ${inicioVigencia}, podendo ser rescindido por qualquer uma das partes a qualquer tempo, mediante Aviso Prévio de 30 (trinta) dias, por escrito, sem multa penal ou compensatória.`;

  /** Parágrafos após a 11ª cláusula: distrato e entrega de documentos — sem multa por rescisão (modelo CPS tinha parágrafo com multa compensatória, removido por acordo comercial). */
  const paragrafos11RescisaoSemMulta = `PARÁGRAFO PRIMEIRO. O rompimento do vínculo contratual obriga as partes à celebração de distrato com a especificação da cessação das responsabilidades dos contratantes.

PARÁGRAFO SEGUNDO. O(A) contratado(a) obriga-se a entregar os documentos, Livros Contábeis e Fiscais e/ou arquivos eletrônicos ao contratante ou a outro profissional da Contabilidade por ele(a) indicado(a), após a assinatura do distrato entre as partes.`;

  const dataLocal = linhaLocalData(cfg, dataAssinaturaExtenso);

  const documentoAssinatura = pessoaFisica
    ? `CPF: ${cpfContratante}${ceiCaepf ? ` · ${ceiCaepf.length === 14 ? 'CAEPF' : 'CEI'}: ${ceiCaepf}` : ''}`
    : `CNPJ: ${cnpjFmt}`;
  const assinaturas = `_______________________________________________________
${razao}
${documentoAssinatura}

____________________________________________________
${cfg.contratado_razao}
CNPJ: ${cfg.contratado_cnpj}`;

  const fechamento = resto.fechamento || 'E, para firmeza e como prova de assim haverem contratado, firmam este instrumento particular, impresso em duas vias de igual teor e forma, assinado pelas partes contratantes e pelas testemunhas abaixo.';

  const modelosTenant = require('./modelos-tenant');
  const modelo = modelosTenant.carregar(resolverSlugTenant(overrides.tenantSlug));
  if (modelo) {
    const quantidade = Number(overrides.quantidade_funcionarios_folha);
    if (overrides.quantidade_funcionarios_folha == null || String(overrides.quantidade_funcionarios_folha).trim() === '' ||
        !Number.isInteger(quantidade) || quantidade < 0) {
      const err = new Error('Informe a quantidade atual de funcionários (zero é válido).'); err.status = 400; throw err;
    }
    const dp = overrides.escopo_contrato === 'somente_departamento_pessoal';
    if (overrides.escopo_contrato && !['completo', 'somente_departamento_pessoal'].includes(overrides.escopo_contrato)) {
      const err = new Error('Selecione um escopo de contrato válido.'); err.status = 400; throw err;
    }
    let honorarios = `${valorFmt} (${valorExtenso})`;
    if (Array.isArray(overrides.valor_escalonado) && overrides.valor_escalonado.length) {
      const faixas = overrides.valor_escalonado;
      // Uma primeira faixa até a competência-limite e outra a partir do mês seguinte.
      const [primeira, segunda] = faixas;
      const mes = /^\d{4}-(0[1-9]|1[0-2])$/;
      const next = primeira?.ate && new Date(`${primeira.ate}-01T12:00:00Z`);
      if (next && !Number.isNaN(next.getTime())) next.setUTCMonth(next.getUTCMonth() + 1);
      if (faixas.length !== 2 || !mes.test(primeira?.ate || '') || !mes.test(segunda?.desde || '') ||
          !next || Number.isNaN(next.getTime()) || next.toISOString().slice(0, 7) !== segunda.desde ||
          faixas.some((p) => !Number.isFinite(Number(p.valor)) || Number(p.valor) <= 0) || Number(primeira.valor) !== valor) {
        const err = new Error('Informe duas faixas consecutivas de honorários, começando pelo valor mensal informado.'); err.status = 400; throw err;
      }
      honorarios = faixas.map((p) => `${formatMoney(Number(p.valor))} (${valorPorExtensoSimples(Number(p.valor))}) ${p.ate ? 'até a competência' : 'a partir da competência'} ${(p.ate || p.desde).slice(5)}/${(p.ate || p.desde).slice(0, 4)}`).join('; ');
    }
    const scopeStart = clausulaPrimeira.indexOf(dp ? '3. DEPARTAMENTO DE PESSOAL' : '1. CONTABILIDADE');
    let servicos = clausulaPrimeira.slice(scopeStart, clausulaPrimeira.indexOf('PARÁGRAFO PRIMEIRO.')).trim();
    servicos = servicos.replace(/3\. DEPARTAMENTO DE PESSOAL[^\n]*/, `3. DEPARTAMENTO DE PESSOAL - até ${maxFuncionarios} funcionário(s) incluído(s) nos honorários; excedentes conforme cláusula sétima.`);
    if (dp) servicos = servicos.replace('3. DEPARTAMENTO', '1. DEPARTAMENTO').replace(/\n3\./g, '\n1.');
    const crcOrganizacao = String(cfg.organizacao_crc || overrides.organizacao_crc || '').trim();
    const introModelo = intro.replace('residente e domiciliado(a) na ', 'com endereço profissional na ')
      .replace(`CNPJ n° ${cfg.contratado_cnpj},`, `CNPJ n° ${cfg.contratado_cnpj}, registrada no CRC sob nº ${crcOrganizacao || '[CRC DA ORGANIZAÇÃO A INFORMAR]'},`);
    return modelosTenant.render(modelo, {
      QUALIFICACAO_PARTES: introModelo,
      RESPONSABILIDADE_TECNICA: disposicaoRt,
      HONORARIOS: honorarios,
      REGIME: dp ? '' : ` ${regimeTxt}`,
      SERVICOS: servicos,
      EMISSAO_NOTAS_OU_ESCOPO_DP: dp
        ? 'O objeto deste contrato é restrito ao Departamento Pessoal. Não inclui escrituração contábil, balanços ou obrigações fiscais desvinculadas da folha.'
        : 'A emissão de notas fiscais eletrônicas relativas à atividade da CONTRATANTE é de sua responsabilidade, cabendo ao CONTRATADO a orientação técnica no limite do pacote contratado, ressalvados serviços extraordinários expressamente ajustados à parte.',
      FUNCIONARIOS_ATUAIS: overrides.quantidade_funcionarios_folha ?? '[QUANTIDADE A INFORMAR]',
      FUNCIONARIOS_LIMITE: maxFuncionarios,
      DOCUMENTACAO: dp ? 'a documentação de pessoal necessária aos serviços contratados' : 'toda a documentação fisco-contábil e de pessoal',
      INFORMACOES_ADMINISTRACAO: dp ? 'A contratante fornecerá em tempo hábil as informações de admissões, desligamentos, afastamentos, férias e demais dados necessários às obrigações de Departamento Pessoal.' : 'A contratante fornecerá, antes do encerramento do exercício social, a Carta de Responsabilidade da Administração.',
      ENTREGAS: dp ? 'os documentos de Departamento Pessoal' : 'os balancetes, o Balanço Patrimonial, as demais demonstrações contábeis e documentos contratados',
      DIA_VENCIMENTO: diaVencimentoHonorarios,
      MEIO_PAGAMENTO: meioPagamento,
      INICIO_VIGENCIA: inicioVigencia,
      DOCUMENTOS_RESCISAO: dp ? 'os documentos e arquivos eletrônicos relativos ao Departamento Pessoal' : 'os documentos, livros contábeis e fiscais e arquivos eletrônicos',
      LOCAL_DATA_ASSINATURA: dataLocal,
      ASSINATURAS: pessoaFisica ? assinaturas : assinaturas.replace(documentoAssinatura, `${documentoAssinatura}\nRepresentante: ${repNome} - CPF: ${repCpf}`),
    });
  }

  const blocos = [
    intro,
    '',
    disposicaoRt,
    '',
    cabecalhoServicos,
    '',
    clausulaPrimeira,
    '',
    resto.clausulasMeio,
    '',
    clausulaSetima,
    '',
    resto.clausulasPosSetima,
    '',
    clausulaDecimaPrimeira,
    '',
    paragrafos11RescisaoSemMulta,
    '',
    resto.clausula12,
  ];
  if ((resto.ratificacao || '').trim()) {
    blocos.push('', resto.ratificacao);
  }
  blocos.push('', fechamento, '', dataLocal, '', '', assinaturas);
  return blocos.join('\n');
}

/** Blocos estáveis extraídos do modelo (cláusulas 2–6, 8–9, 12, fechamento). Ratificação arbitral é opcional (modelo antigo). Sem CLÁUSULA DÉCIMA (multa por atraso). Parágrafos após a 11ª são montados em buildContractText (rescisão sem multa). */
function loadClausulasFixasDoArquivo() {
  const filePath = path.join(__dirname, '../../data/cps/CPS - cópia.txt');
  let raw = '';
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (_) {
    return clausulasFixasFallback();
  }
  const lines = raw.split(/\r?\n/);
  const from2 = lines.findIndex((l) => l.startsWith('CLÁUSULA SEGUNDA'));
  const from7 = lines.findIndex((l) => l.startsWith('CLÁUSULA SÉTIMA'));
  const from8 = lines.findIndex((l) => l.startsWith('CLÁUSULA OITAVA'));
  const from11 = lines.findIndex((l) => l.startsWith('CLÁUSULA DÉCIMA PRIMEIRA'));
  const from12 = lines.findIndex((l) => l.trim().startsWith('CLÁUSULA DÉCIMA SEGUNDA'));
  const fromRat = lines.findIndex((l) => l.startsWith('RATIFICAÇÃO DA CLÁUSULA ARBITRAL'));
  const fromE = lines.findIndex((l) => l.startsWith('E, para firmeza'));
  const fromDecimaSo = lines.findIndex((l) => {
    const t = l.trim();
    return t.startsWith('CLÁUSULA DÉCIMA.') && !t.includes('PRIMEIRA') && !t.includes('SEGUNDA');
  });

  if (from2 < 0 || from7 < 0 || from8 < 0 || from11 < 0 || from12 < 0 || fromE < 0) {
    return clausulasFixasFallback();
  }

  const clausulasMeio = lines.slice(from2, from7).join('\n').trim();
  const ateAntesDecima = fromDecimaSo >= 0 ? fromDecimaSo : from11;
  const clausulasPosSetima = lines.slice(from8, ateAntesDecima).join('\n').trim();
  const paragrafos11 = lines.slice(from11 + 1, from12).join('\n').trim();
  let clausula12;
  let ratificacao;
  if (fromRat > from12) {
    clausula12 = lines.slice(from12, fromRat).join('\n').trim();
    ratificacao = lines.slice(fromRat, fromE).join('\n').trim();
  } else {
    clausula12 = lines.slice(from12, fromE).join('\n').trim();
    ratificacao = '';
  }
  const fechamento = lines[fromE] ? lines[fromE].trim() : '';

  return { clausulasMeio, clausulasPosSetima, paragrafos11, clausula12, ratificacao, fechamento };
}

function clausulasFixasFallback() {
  return {
    clausulasMeio: `CLÁUSULA SEGUNDA. O(A) contratado(a) assume inteira responsabilidade pelos serviços técnicos a que se obrigou, assim como pelas orientações que prestar.

CLÁUSULA TERCEIRA. O(A) contratante se obriga a preparar, mensalmente, toda a documentação fisco-contábil e de pessoal, que deverá ser disponibilizada ao contratado(a) em tempo hábil, conforme cronograma pactuado entre as partes, a fim de que possa executar seus serviços na conformidade com o citado neste instrumento.

PARÁGRAFO PRIMEIRO. Responsabilizar-se-á o(a) contratado(a) por todos os documentos a ele(a) entregue pelo(a) contratante, enquanto permanecerem sob sua guarda para a consecução dos serviços pactuados, salvo comprovados casos fortuitos e motivos de força maior.

PARÁGRAFO SEGUNDO. O(A) Contratante tem ciência da Lei 9.613/98, alterada pela Lei 12.683/2012, especificamente no que trata da lavagem de dinheiro, regulamentada pela Resolução CFC n.º 1.445/13 do Conselho Federal de Contabilidade.

CLÁUSULA QUARTA. O(A) contratante(a) se obriga, antes do encerramento do exercício social, a fornecer ao contratado(a) a Carta de Responsabilidade da Administração.

CLÁUSULA QUINTA. As orientações dadas pelo(a) contratado(a) deverão ser seguidas pela contratante, eximindo-se o(a) primeiro(a) das consequências da não observância do seu cumprimento.

CLÁUSULA SEXTA. O(A) contratado(a) se obriga a entregar ao contratante, mediante protocolo, com tempo hábil, os balancetes, o Balanço Patrimonial e as demais demonstrações contábeis, documentos necessários para que este efetue os devidos pagamentos e recolhimentos obrigatórios, bem como comprovante de entrega das obrigações acessórias.

PARÁGRAFO ÚNICO. As multas decorrentes da entrega fora do prazo contratado das obrigações previstas no caput deste artigo, ou que forem decorrentes da imperfeição ou inexecução dos serviços por parte do(a) contratado(a), serão de sua responsabilidade.`,
    clausulasPosSetima: `CLÁUSULA OITAVA. No mês de dezembro de cada ano, será cobrado o equivalente a 1 (um) honorário mensal, a ser pago em duas parcelas, a primeira no dia 30 de Novembro e a segunda no dia 20 de Dezembro, por conta do Encerramento do Balanço Patrimonial e demais obrigações anuais.

CLÁUSULA NONA. Todos os serviços extraordinários não contratados que forem necessários ou solicitados pelo contratante serão cobrados à parte, com preços previamente convencionados.`,
    paragrafos11: `PARÁGRAFO PRIMEIRO. O rompimento do vínculo contratual obriga as partes à celebração de distrato com a especificação da cessação das responsabilidades dos contratantes.

PARÁGRAFO SEGUNDO. O(A) contratado(a) obriga-se a entregar os documentos, Livros Contábeis e Fiscais e/ou arquivos eletrônicos ao contratante ou a outro profissional da Contabilidade por ele(a) indicado(a), após a assinatura do distrato entre as partes.`,
    clausula12: `CLÁUSULA DÉCIMA SEGUNDA. As partes elegem o foro da comarca do domicílio do contratado, para dirimir quaisquer litígios ou controvérsias decorrentes do presente contrato, renunciando a qualquer outro, por mais privilegiado que seja.

PARÁGRAFO ÚNICO. Aplica-se ao presente instrumento a legislação brasileira vigente.`,
    ratificacao: '',
    fechamento: `E, para firmeza e como prova de assim haverem contratado, firmam este instrumento particular, impresso em duas vias de igual teor e forma, assinado pelas partes contratantes e pelas testemunhas abaixo.`,
  };
}

/* ============================================================================
 * CPS CONTADOR (cps_co) — apoio admin + suporte TI, sem responsabilidade
 * técnica contábil. Renderizado via Puppeteer.
 * ========================================================================= */

/**
 * Catálogo MODULAR do escopo de CPS Contador.
 * Cada módulo agrupa sub-itens. O escritório seleciona apenas os itens que efetivamente fará
 * para AQUELE cliente — flexível por contrato. Aparece na Cláusula 2ª agrupado por módulo.
 */
const CPS_CO_MODULOS = [
  {
    id: 'fiscal', label: 'Automação Fiscal',
    itens: [
      { id: 'simples_nacional', label: 'Apuração e DAS do Simples Nacional' },
      { id: 'lucro_presumido', label: 'Apuração e guias do Lucro Presumido' },
      { id: 'lucro_real_mit', label: 'Lucro Real / MIT' },
      { id: 'esocial', label: 'e-Social' },
      { id: 'dctfweb', label: 'DCTFWeb' },
      { id: 'situacao_fiscal', label: 'Situação Fiscal (Receita Federal)' },
      { id: 'caixa_postal_rfb', label: 'Caixa Postal RFB / e-CAC' },
      { id: 'sped_ecd', label: 'Contabilidade (SPED/ECD)' },
      { id: 'defis', label: 'DEFIS' },
      { id: 'regime_apuracao', label: 'Regime de Apuração' },
      { id: 'mei', label: 'MEI' },
      { id: 'nfse', label: 'Emissão de NFS-e' },
      { id: 'agenda_tributaria', label: 'Agenda Tributária' },
    ],
  },
  {
    id: 'gestao', label: 'Aplicativo de Gestão do Escritório',
    itens: [
      { id: 'acompanhamento_obrigacoes', label: 'Acompanhamento de obrigações por cliente' },
      { id: 'status_empresa', label: 'Status por empresa' },
      { id: 'controle_equipe', label: 'Controle de equipe' },
      { id: 'notificacoes', label: 'Notificações automáticas' },
    ],
  },
  {
    id: 'financeira', label: 'Automação Financeira',
    itens: [
      { id: 'cobranca_automatica', label: 'Cobrança automática via gateway de pagamento' },
      { id: 'controle_recebimentos', label: 'Controle de recebimentos' },
      { id: 'conciliacao', label: 'Conciliação financeira' },
    ],
  },
  {
    id: 'implementacao', label: 'Implementação Assistida',
    itens: [
      { id: 'cadastro_empresas', label: 'Cadastro das empresas' },
      { id: 'certificados_senhas', label: 'Organização de certificados digitais e senhas' },
      { id: 'config_notas', label: 'Configuração de emissão de notas' },
      { id: 'treinamento_equipe', label: 'Treinamento da equipe' },
    ],
  },
  {
    id: 'manutencao', label: 'Manutenção e Evolução',
    itens: [
      { id: 'suporte_continuo', label: 'Suporte contínuo' },
      { id: 'atualizacoes', label: 'Atualizações dos módulos' },
      { id: 'reunioes', label: 'Reuniões periódicas' },
      { id: 'novas_funcionalidades', label: 'Novas funcionalidades sob demanda' },
    ],
  },
  {
    id: 'apoio_admin', label: 'Apoio Administrativo',
    itens: [
      { id: 'organizacao_carteira', label: 'Organização da carteira de clientes da CONTRATANTE' },
      { id: 'documentos_planilhas', label: 'Elaboração e formatação de documentos, planilhas e controles internos' },
      { id: 'comunicacao_clientes', label: 'Apoio na comunicação com clientes, fornecedores e parceiros' },
      { id: 'arquivamento_documentos', label: 'Organização e arquivamento de documentos físicos e digitais' },
      { id: 'ferramentas_digitais', label: 'Apoio no uso de ferramentas digitais (planilhas, sistemas, nuvem)' },
      { id: 'pdfs_reforma', label: 'Geração de PDFs e documentos (ex.: documento da Reforma Tributária)' },
      { id: 'relatorios', label: 'Geração de relatórios e indicadores' },
      { id: 'processos_cps', label: 'Criação de processos (CPS) sob orientação da CONTRATANTE' },
    ],
  },
];

/** Lista plana dos itens do CPS Contador. */
const CPS_CO_SERVICOS_SAAS = CPS_CO_MODULOS.flatMap((m) => m.itens.map((i) => ({ ...i, modulo_id: m.id, modulo_label: m.label })));
const CPS_CO_MODELO_CONTADOR_ID = 'modelo_contador';

/** Escopo contratável do Nexo Automação Contábil. O preset marca apenas o produto recorrente. */
const CPS_PLATAFORMA_MODULOS = [
  {
    id: 'plataforma', label: 'Licença e acesso ao Nexo Automação Contábil',
    itens: [
      { id: 'licenca_saas', label: 'Licença mensal de uso do Nexo Automação Contábil no modelo SaaS' },
      { id: 'ambiente_escritorio', label: 'Ambiente individual do escritório e credenciais de acesso' },
      { id: 'modulos_habilitados', label: 'Acesso aos módulos habilitados no plano contratado' },
      { id: 'relatorios_pdfs', label: 'Geração de análises, simulações, relatórios e documentos em PDF' },
      { id: 'manutencao_atualizacoes', label: 'Manutenção corretiva e atualizações da plataforma' },
      { id: 'suporte_tecnico', label: 'Suporte técnico para utilização da plataforma' },
    ],
  },
  {
    id: 'acompanhamento', label: 'Consultoria Ativa — acompanhamento informacional',
    itens: [
      { id: 'canal_whatsapp', label: 'Criação e manutenção de canal de comunicação pelo WhatsApp' },
      { id: 'monitoramento_fontes', label: 'Monitoramento de fontes oficiais e mudanças relevantes' },
      { id: 'alertas_relevantes', label: 'Alertas sobre alterações identificadas como relevantes ao escritório' },
      { id: 'explicacao_pratica', label: 'Explicação prática das mudanças comunicadas, com indicação da fonte' },
      { id: 'estudos_tecnicos', label: 'Estudos técnicos e materiais em PDF sobre temas selecionados' },
      { id: 'comunicados_clientes', label: 'Modelos de comunicados para o escritório adaptar e enviar aos clientes' },
      { id: 'duvidas_materiais', label: 'Esclarecimentos gerais sobre os materiais e alertas enviados' },
    ],
  },
  {
    id: 'implementacao', label: 'Implantação assistida (opcional)',
    itens: [
      { id: 'cadastro_empresas', label: 'Cadastro inicial das empresas indicadas pela CONTRATANTE' },
      { id: 'importacao_xml_dados', label: 'Importação e organização inicial de XML e dados disponibilizados' },
      { id: 'configuracao_ambiente', label: 'Configuração inicial do ambiente e das funcionalidades contratadas' },
      { id: 'treinamento_inicial', label: 'Treinamento inicial da equipe para uso da plataforma' },
    ],
  },
  {
    id: 'projetos', label: 'Projetos adicionais (opcional)',
    itens: [
      { id: 'diagnostico_processos', label: 'Diagnóstico de processos internos para oportunidades de automação' },
      { id: 'automacoes_sob_demanda', label: 'Desenvolvimento de automações sob demanda, conforme escopo escrito' },
    ],
  },
];

const CPS_PLATAFORMA_ITENS_PADRAO = CPS_PLATAFORMA_MODULOS
  .filter((modulo) => modulo.id === 'plataforma' || modulo.id === 'acompanhamento')
  .flatMap((modulo) => modulo.itens.map((item) => item.id));
const CPS_PLATAFORMA_MODELO_ID = 'plataforma_ci_ativa';

/** Converte um valor inteiro 0–9999 em palavras (pt-BR). Suficiente p/ honorários mensais. */
function _numInteiroPorExtenso(n) {
  if (n === 0) return 'zero';
  if (n === 100) return 'cem';
  const unidades = ['', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove'];
  const dez_dezenove = ['dez', 'onze', 'doze', 'treze', 'quatorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
  const dezenas = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
  const centenas = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
  function ate999(num) {
    if (num === 0) return '';
    if (num === 100) return 'cem';
    const c = Math.floor(num / 100);
    const resto = num % 100;
    const partes = [];
    if (c > 0) partes.push(centenas[c]);
    if (resto >= 10 && resto <= 19) {
      partes.push(dez_dezenove[resto - 10]);
    } else {
      const d = Math.floor(resto / 10);
      const u = resto % 10;
      if (d > 0) partes.push(dezenas[d]);
      if (u > 0) {
        if (d > 0) partes.push('e ' + unidades[u]);
        else partes.push(unidades[u]);
      }
    }
    return partes.filter(Boolean).join(' e ').replace(/ e e /g, ' e ');
  }
  if (n < 1000) return ate999(n);
  const milhar = Math.floor(n / 1000);
  const resto = n % 1000;
  const milhaTxt = milhar === 1 ? 'mil' : `${ate999(milhar)} mil`;
  if (resto === 0) return milhaTxt;
  const sep = resto < 100 || resto % 100 === 0 ? ' e ' : ', ';
  return `${milhaTxt}${sep}${ate999(resto)}`;
}

/** "550,00" -> "quinhentos e cinquenta reais"; "1234,50" -> "mil duzentos e trinta e quatro reais e cinquenta centavos". Retorna '' se valor inválido. */
function valorReaisPorExtenso(valor) {
  const n = Number(valor);
  if (!Number.isFinite(n) || n < 0) return '';
  const cent = Math.round(n * 100);
  const reais = Math.floor(cent / 100);
  const centavos = cent % 100;
  if (reais === 0 && centavos === 0) return 'zero reais';
  const partes = [];
  if (reais > 0) {
    if (reais > 9999) return ''; // fora do escopo desta função
    partes.push(`${_numInteiroPorExtenso(reais)} ${reais === 1 ? 'real' : 'reais'}`);
  }
  if (centavos > 0) {
    partes.push(`${_numInteiroPorExtenso(centavos)} ${centavos === 1 ? 'centavo' : 'centavos'}`);
  }
  return partes.join(' e ');
}

function buildContadorBracketsClient(empresa, overrides) {
  const razao = (empresa?.razao_social || 'CONTRATANTE').trim().toUpperCase();
  const fantasia = (empresa?.nome_fantasia || '').trim();
  const cnpjFmt = formatCnpj(empresa?.cnpj || '');
  const enderecoLogradouro = [
    (empresa?.tipo_logradouro || '').trim(),
    (empresa?.logradouro || '').trim(),
  ].filter(Boolean).join(' ');
  const numero = String(empresa?.numero || 'S/N').trim();
  const complemento = (empresa?.complemento || '').trim();
  const bairro = (empresa?.bairro || '').trim();
  const municipio = (empresa?.municipio || '').trim();
  const uf = (empresa?.uf || '').trim();
  const cep = empresa?.cep ? formatCep(empresa.cep) : '';

  const enderecoPartes = [];
  if (enderecoLogradouro) enderecoPartes.push(`${enderecoLogradouro}, nº ${numero}`);
  else enderecoPartes.push(`nº ${numero}`);
  if (complemento) enderecoPartes.push(complemento);
  if (bairro) enderecoPartes.push(`bairro ${bairro}`);
  if (municipio && uf) enderecoPartes.push(`${municipio}/${uf}`);
  else if (municipio) enderecoPartes.push(municipio);
  if (cep) enderecoPartes.push(`CEP ${cep}`);

  const naturezaJuridica = String(empresa?.natureza_juridica || '').toLowerCase();
  const ehIndividual = /individual|empresário|empresaria/i.test(naturezaJuridica);
  const qualificacaoEmpresa = ehIndividual ? 'empresária individual' : 'pessoa jurídica';
  const representante = overrides?.representante_nome ? String(overrides.representante_nome).trim() : '';
  const representacao = ehIndividual && !representante
    ? 'neste ato representada por si própria'
    : (representante ? `neste ato representada por ${representante}` : 'neste ato representada por seu(a) sócio(a)');

  return {
    razao,
    fantasia,
    cnpjFmt,
    enderecoCompleto: enderecoPartes.join(', '),
    qualificacaoEmpresa,
    representacao,
  };
}

/** Constrói as 13 cláusulas do contrato Contador em forma estruturada. */
function buildContadorClauses(empresa, overrides = {}, ident = null) {
  const valorRaw = overrides.valor_mensal;
  const valor = (typeof valorRaw === 'number' && !Number.isNaN(valorRaw))
    ? valorRaw
    : parseFloat(String(valorRaw ?? '').replace(/\s/g, '').replace(',', '.'));
  if (Number.isNaN(valor) || valor <= 0) {
    throw new Error('CPS Contador: informe o valor mensal (preço livre).');
  }

  // Itens selecionados (achatado entre módulos). Mantém compat: aceita o campo antigo `servicos_contador`.
  const itensSelecionadosRaw = Array.isArray(overrides.servicos_contador)
    ? overrides.servicos_contador
    : (Array.isArray(overrides.contador_itens) ? overrides.contador_itens : []);
  const itensValidos = itensSelecionadosRaw.filter((id) =>
    CPS_CO_MODULOS.some((m) => m.itens.some((i) => i.id === id)),
  );

  const diaSemana = (overrides.dia_visita_semanal || 'terças-feiras').trim();
  const diaVenc = resolveDiaVencimentoHonorarios(overrides);
  const vencimentoTxt = `todo dia ${diaVenc} de cada mês`;

  const valorFmt = formatMoney(valor);
  const valorExtenso = valorReaisPorExtenso(valor);
  const valorParenteses = valorExtenso ? ` (${valorExtenso})` : '';

  /* CLÁUSULA 1ª — OBJETO E ESCOPO (fundidas) */
  const clausula1Items = [
    `1.1. O presente contrato tem por objeto a prestação, pela CONTRATADA à CONTRATANTE, de serviços combinados de escritório e apoio administrativo (CNAE 8211-4/00) e de suporte técnico em tecnologia da informação (CNAE 6209-1/00), em apoio à rotina operacional do estabelecimento da CONTRATANTE.`,
    `1.2. Os serviços serão executados em regime de visita semanal presencial, conforme Cláusula 3ª, podendo ser complementados por atendimento remoto (telefone, e-mail, WhatsApp) durante o horário comercial, conforme demanda da CONTRATANTE.`,
  ];
  if (itensValidos.length === 0) {
    // Escopo aberto — sem itens marcados, o escopo é genérico.
    clausula1Items.push('1.3. Os serviços compreendem o apoio administrativo e o suporte tecnológico geral conforme a demanda da CONTRATANTE, dentro da carga horária ajustada na Cláusula 3ª, sem entregas pré-fixadas.');
  } else {
    clausula1Items.push('1.3. Os serviços contratados, organizados por área, são especificamente os seguintes:');
    let subItemNum = 1;
    for (const modulo of CPS_CO_MODULOS) {
      const itensDoModulo = modulo.itens.filter((i) => itensValidos.includes(i.id));
      if (itensDoModulo.length === 0) continue;
      clausula1Items.push(`1.3.${subItemNum}. ${modulo.label}:`);
      itensDoModulo.forEach((it, idx) => {
        clausula1Items.push({ sub: `${String.fromCharCode(97 + idx)}) ${it.label};` });
      });
      subItemNum++;
    }
    clausula1Items.push('1.4. Itens não listados acima NÃO integram o objeto deste contrato; quando necessários, serão orçados em apartado com preço prévio acordado.');
  }
  clausula1Items.push(`1.${itensValidos.length === 0 ? '4' : '5'}. Não integram o objeto deste contrato serviços contábeis, fiscais ou tributários de responsabilidade técnica de profissional inscrito no CRC (tais como escrituração, apuração de tributos, emissão de guias, entrega de obrigações acessórias, declarações fiscais ou planejamento tributário), os quais, se desejados, deverão ser contratados em apartado, junto a profissional ou escritório habilitado.`);
  clausula1Items.push(`1.${itensValidos.length === 0 ? '5' : '6'}. As demandas a serem executadas em cada visita serão definidas pela CONTRATANTE dentro do escopo acima, respeitada a carga horária ajustada na Cláusula 3ª. Demandas que extrapolem a carga horária semanal poderão ser executadas mediante prévio ajuste, com remuneração suplementar a ser combinada caso a caso.`);

  /* CLÁUSULA 2ª — PREÇO E PAGAMENTO (antiga 3ª) */
  const metodoPag = marcaEscritorio.normalizarPagamentoMetodo(
    overrides.pagamento_metodo || ident?.pagamento_metodo,
  );
  const meio = marcaEscritorio.fraseMeioPagamento(metodoPag, {
    pixChave: ident?.pix_chave,
    cnpjFallback: ident ? formatCnpj(ident.cnpj) : null,
  });
  const textoPagamento = `2.2. O pagamento será efetuado ${vencimentoTxt}, ${meio} (de titularidade da CONTRATADA) ou outro meio acordado entre as partes.`;
  const clausula2Items = [
    `2.1. Pelos serviços descritos neste contrato, a CONTRATANTE pagará à CONTRATADA o valor mensal de ${valorFmt}${valorParenteses}.`,
    textoPagamento,
    `2.3. O atraso no pagamento superior a 5 (cinco) dias sujeitará a CONTRATANTE à multa de 2% (dois por cento) e juros de mora de 1% (um por cento) ao mês, sem prejuízo da suspensão dos serviços enquanto perdurar a inadimplência.`,
    `2.4. O valor da mensalidade será reajustado anualmente pela variação do IPCA, ou outro índice que venha a substituí-lo, contado da data de início deste contrato.`,
    `2.5. Eventuais taxas, emolumentos, custas e tributos exigidos por órgãos públicos para emissão de documentos, certidões ou guias correrão por conta exclusiva da CONTRATANTE.`,
  ];

  /* CLÁUSULA 3ª — JORNADA (antiga 4ª) */
  const clausula3Items = [
    `3.1. A CONTRATADA prestará atendimento presencial à CONTRATANTE durante 1 (um) dia por semana, às ${diaSemana}, em horário comercial a ser ajustado entre as partes.`,
    `3.2. Em caso de feriado nacional, estadual ou municipal que recair no dia de atendimento, ou de impedimento justificado de qualquer das partes, o atendimento será reagendado para outro dia útil da mesma semana ou da semana seguinte, mediante prévia comunicação.`,
    `3.3. Demandas urgentes fora do dia de atendimento poderão ser tratadas remotamente por telefone, e-mail ou aplicativo de mensagens, dentro do horário comercial.`,
  ];

  /* CLÁUSULA 4ª — PRAZO E VIGÊNCIA (antiga 5ª) */
  const inicioVigenciaPlaceholder = '___/___/_____';
  const inicioVigencia = dataExtensoFromIsoDateString(overrides.data_inicio_vigencia) || inicioVigenciaPlaceholder;
  const clausula4Items = [
    `4.1. O presente contrato vigorará por prazo indeterminado, com início em ${inicioVigencia}.`,
    `4.2. Qualquer das partes poderá rescindi-lo imotivadamente, mediante aviso prévio por escrito de 30 (trinta) dias, sem que tal rescisão gere multa ou indenização.`,
    `4.3. Findo o aviso prévio, ou em caso de rescisão por descumprimento, a CONTRATADA entregará à CONTRATANTE, em até 10 (dez) dias úteis, todos os documentos, arquivos e materiais da CONTRATANTE sob sua guarda em razão do contrato, mediante recibo.`,
  ];

  /* CLÁUSULA 5ª — OBRIGAÇÕES DA CONTRATADA (antiga 6ª) */
  const clausula5Items = [
    { sub: 'a) prestar os serviços com diligência, zelo e qualidade técnica;' },
    { sub: 'b) comparecer ao local de atendimento no dia e horário ajustados (Cláusula 3ª);' },
    { sub: 'c) manter sigilo sobre as informações da CONTRATANTE (Cláusula 8ª);' },
    { sub: 'd) orientar a CONTRATANTE quanto às boas práticas de organização administrativa e de uso de ferramentas digitais;' },
    { sub: 'e) devolver à CONTRATANTE, sempre que solicitado, os documentos sob sua guarda em razão do contrato.' },
  ];

  /* CLÁUSULA 6ª — OBRIGAÇÕES DA CONTRATANTE (antiga 7ª) */
  const clausula6Items = [
    { sub: 'a) definir e comunicar à CONTRATADA, em cada visita, as demandas administrativas a serem trabalhadas;' },
    { sub: 'b) fornecer os documentos, informações, acessos, equipamentos e materiais necessários à execução dos serviços;' },
    { sub: 'c) efetuar os pagamentos no prazo ajustado;' },
    { sub: 'd) revisar e validar os documentos, planilhas e demais entregas elaborados pela CONTRATADA antes de utilizá-los perante terceiros;' },
    { sub: 'e) responder integralmente pelo conteúdo, pela destinação e pelos efeitos jurídicos, fiscais ou trabalhistas das comunicações, documentos e procedimentos cuja elaboração ou execução tenha solicitado;' },
    { sub: 'f) manter o ambiente de trabalho em condições adequadas e seguras durante as visitas.' },
  ];

  /* CLÁUSULA 7ª — RESPONSABILIDADE (antiga 8ª) */
  const clausula7Items = [
    '7.1. A CONTRATADA executa apoio administrativo e suporte tecnológico, não assumindo a responsabilidade técnica por matéria contábil, fiscal, tributária, trabalhista ou jurídica, que, quando aplicável, é exclusiva de profissional habilitado no respectivo conselho de classe contratado em apartado pela CONTRATANTE.',
    '7.2. A CONTRATADA responde pelos serviços executados conforme as orientações e os documentos fornecidos pela CONTRATANTE, não respondendo por:',
    { sub: 'a) multas, juros, autuações ou penalidades de natureza fiscal, tributária, trabalhista ou administrativa, ainda que decorram de tarefa por ela executada a pedido da CONTRATANTE;' },
    { sub: 'b) decisões tomadas pela CONTRATANTE com base nos documentos, planilhas ou comunicações elaborados em apoio;' },
    { sub: 'c) períodos anteriores ao início deste contrato.' },
    '7.3. A CONTRATANTE manterá a CONTRATADA indene de qualquer responsabilização que decorra das hipóteses acima.',
  ];

  /* CLÁUSULA 8ª — LGPD (antiga 9ª) */
  const clausula8Items = [
    '8.1. As partes obrigam-se a manter sigilo sobre todas as informações a que tiverem acesso em razão deste contrato, inclusive após o seu término.',
    '8.2. Para os fins da Lei nº 13.709/2018 (LGPD), a CONTRATANTE é a CONTROLADORA de seus dados pessoais e dos dados de terceiros que vier a entregar à CONTRATADA, atuando esta como OPERADORA, tratando os dados exclusivamente para a execução deste contrato e adotando medidas razoáveis de segurança.',
    '8.3. Encerrado o contrato, a CONTRATADA, conforme orientação da CONTRATANTE, eliminará ou devolverá os dados pessoais e documentos sob sua guarda, ressalvadas as hipóteses legais de guarda obrigatória.',
  ];

  /* CLÁUSULA 9ª — AUSÊNCIA DE VÍNCULO (antiga 10ª) */
  const clausula9Items = [
    '9.1. As partes são autônomas e independentes, inexistindo entre elas, ou entre a CONTRATANTE e os sócios e colaboradores da CONTRATADA, qualquer vínculo empregatício, societário, de subordinação ou de exclusividade.',
    '9.2. Cada parte responde por seus próprios encargos trabalhistas, previdenciários e tributários.',
  ];

  /* CLÁUSULA 10ª — RESCISÃO (antiga 11ª) */
  const clausula10Items = [
    '10.1. O contrato poderá ser rescindido: (a) imotivadamente, mediante aviso prévio de 30 (trinta) dias, na forma da Cláusula 4ª; (b) por descumprimento de qualquer obrigação, não sanado em 10 (dez) dias após notificação escrita; (c) por acordo entre as partes.',
    '10.2. A rescisão não desobriga a CONTRATANTE do pagamento dos serviços já prestados até a data efetiva do encerramento.',
    '10.3. A rescisão não afeta as obrigações de confidencialidade (Cláusula 8ª), que subsistem pelos prazos nelas previstos.',
  ];

  /* CLÁUSULA 11ª — DISPOSIÇÕES GERAIS (antiga 12ª) */
  const clausula11Items = [
    '11.1. Toda comunicação entre as partes será feita por escrito, admitido o meio eletrônico (e-mail e aplicativos de mensagem).',
    '11.2. A tolerância quanto a qualquer descumprimento não implica novação nem renúncia de direitos.',
    '11.3. A eventual nulidade de qualquer cláusula não prejudica as demais.',
    '11.4. Quaisquer alterações somente terão validade mediante aditivo escrito assinado pelas partes.',
  ];

  /* CLÁUSULA 12ª — FORO (antiga 13ª) */
  const clausula12Items = [
    `12.1. As partes elegem o foro da ${foroDoContrato(ident)}, com renúncia a qualquer outro, por mais privilegiado que seja, para dirimir as questões oriundas deste contrato.`,
  ];

  return [
    { title: 'CLÁUSULA 1ª — DO OBJETO E DO ESCOPO DOS SERVIÇOS', items: clausula1Items },
    { title: 'CLÁUSULA 2ª — DO PREÇO E DA FORMA DE PAGAMENTO', items: clausula2Items },
    { title: 'CLÁUSULA 3ª — DA JORNADA E DO ATENDIMENTO', items: clausula3Items },
    { title: 'CLÁUSULA 4ª — DO PRAZO E DA VIGÊNCIA', items: clausula4Items },
    { title: 'CLÁUSULA 5ª — DAS OBRIGAÇÕES DA CONTRATADA', items: clausula5Items },
    { title: 'CLÁUSULA 6ª — DAS OBRIGAÇÕES DA CONTRATANTE', items: clausula6Items },
    { title: 'CLÁUSULA 7ª — DA RESPONSABILIDADE E DA AUSÊNCIA DE RESPONSABILIDADE TÉCNICA CONTÁBIL', items: clausula7Items },
    { title: 'CLÁUSULA 8ª — DA CONFIDENCIALIDADE E DA PROTEÇÃO DE DADOS (LGPD)', items: clausula8Items },
    { title: 'CLÁUSULA 9ª — DA AUSÊNCIA DE VÍNCULO', items: clausula9Items },
    { title: 'CLÁUSULA 10ª — DA RESCISÃO', items: clausula10Items },
    { title: 'CLÁUSULA 11ª — DAS DISPOSIÇÕES GERAIS', items: clausula11Items },
    { title: 'CLÁUSULA 12ª — DO FORO', items: clausula12Items },
  ];
}

function parseValorLivre(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return 0;
  const valor = typeof raw === 'number'
    ? raw
    : parseFloat(String(raw).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) / 100 : 0;
}

/**
 * Contrato do Nexo Automação Contábil: licenca SaaS, acompanhamento informacional ativo e
 * implantacao opcional. Nao inclui execucao ou responsabilidade tecnica contabil.
 */
function buildPlataformaClauses(empresa, overrides = {}, ident = null) {
  const itensRaw = Array.isArray(overrides.plataforma_itens) ? overrides.plataforma_itens : [];
  const itensValidos = Array.from(new Set(itensRaw)).filter((id) =>
    CPS_PLATAFORMA_MODULOS.some((modulo) => modulo.itens.some((item) => item.id === id)),
  );
  if (itensValidos.length === 0) {
    throw new Error('A plataforma: selecione ao menos um serviço contratado.');
  }

  const valorMensal = parseValorLivre(overrides.valor_mensal);
  const valorImplantacao = parseValorLivre(overrides.valor_implantacao);
  const idsRecorrentes = CPS_PLATAFORMA_MODULOS
    .filter((modulo) => modulo.id === 'plataforma' || modulo.id === 'acompanhamento')
    .flatMap((modulo) => modulo.itens.map((item) => item.id));
  const idsImplantacao = CPS_PLATAFORMA_MODULOS
    .filter((modulo) => modulo.id === 'implementacao' || modulo.id === 'projetos')
    .flatMap((modulo) => modulo.itens.map((item) => item.id));
  const possuiRecorrente = itensValidos.some((id) => idsRecorrentes.includes(id));
  const possuiImplantacao = itensValidos.some((id) => idsImplantacao.includes(id));

  if (possuiRecorrente && valorMensal <= 0) {
    throw new Error('A plataforma: informe o valor mensal dos serviços recorrentes.');
  }
  if (!possuiRecorrente && valorImplantacao <= 0) {
    throw new Error('A plataforma: informe o valor da implantação ou selecione serviços recorrentes.');
  }
  if (valorImplantacao > 0 && !possuiImplantacao) {
    throw new Error('A plataforma: selecione ao menos um item de implantação ou projeto para cobrar a implantação.');
  }

  const diaVenc = resolveDiaVencimentoHonorarios(overrides);
  const metodoPag = marcaEscritorio.normalizarPagamentoMetodo(
    overrides.pagamento_metodo || ident?.pagamento_metodo,
  );
  const meio = marcaEscritorio.fraseMeioPagamento(metodoPag, {
    pixChave: ident?.pix_chave,
    cnpjFallback: ident ? formatCnpj(ident.cnpj) : null,
  });
  const inicio = dataExtensoFromIsoDateString(overrides.data_inicio_vigencia) || '___/___/_____';

  const clausula1Items = [
    '1.1. O presente contrato tem por objeto a concessão onerosa, temporária, não exclusiva e intransferível de licença de uso do Nexo Automação Contábil, no modelo software como serviço (SaaS), bem como a prestação dos serviços expressamente selecionados abaixo.',
    '1.2. A expressão comercial "Consultoria Ativa", quando contratada, designa o acompanhamento informacional descrito neste instrumento e não transfere à CONTRATADA responsabilidade técnica contábil, fiscal, tributária ou jurídica.',
    '1.3. Integram o objeto somente os seguintes itens:',
  ];
  let grupo = 1;
  for (const modulo of CPS_PLATAFORMA_MODULOS) {
    const selecionados = modulo.itens.filter((item) => itensValidos.includes(item.id));
    if (!selecionados.length) continue;
    clausula1Items.push(`1.3.${grupo}. ${modulo.label}:`);
    selecionados.forEach((item, index) => {
      clausula1Items.push({ sub: `${String.fromCharCode(97 + index)}) ${item.label};` });
    });
    grupo += 1;
  }
  clausula1Items.push('1.4. Itens não selecionados não integram este contrato. Novos serviços, ampliações de escopo, integrações ou desenvolvimentos dependerão de proposta ou aditivo escrito, com valor e prazo previamente acordados.');
  clausula1Items.push('1.5. Não integram o objeto a escrituração contábil ou fiscal, a apuração de tributos, a emissão de guias, a transmissão de declarações e obrigações acessórias, o planejamento tributário individualizado, a representação perante órgãos públicos ou qualquer atividade privativa de profissional habilitado, salvo contratação específica e separada.');

  const clausula2Items = [];
  if (valorMensal > 0) {
    clausula2Items.push(`2.1. Pela licença e pelos serviços recorrentes selecionados, a CONTRATANTE pagará a mensalidade de ${formatMoney(valorMensal)} (${valorReaisPorExtenso(valorMensal)}), com vencimento todo dia ${diaVenc} de cada mês.`);
  }
  if (valorImplantacao > 0) {
    clausula2Items.push(`2.${clausula2Items.length + 1}. Pela implantação assistida e/ou projeto inicial selecionado, a CONTRATANTE pagará o valor único de ${formatMoney(valorImplantacao)} (${valorReaisPorExtenso(valorImplantacao)}), conforme o cronograma de início acordado entre as partes.`);
  }
  clausula2Items.push(`2.${clausula2Items.length + 1}. O pagamento será efetuado ${meio} (de titularidade da CONTRATADA) ou por outro meio expressamente acordado entre as partes.`);
  clausula2Items.push(`2.${clausula2Items.length + 1}. O atraso superior a 5 (cinco) dias sujeitará a CONTRATANTE à multa de 2% (dois por cento) e juros de mora de 1% (um por cento) ao mês, sem prejuízo da suspensão do acesso e dos serviços recorrentes enquanto perdurar a inadimplência.`);
  if (valorMensal > 0) {
    clausula2Items.push(`2.${clausula2Items.length + 1}. A mensalidade será reajustada anualmente pela variação do IPCA, ou índice que venha a substituí-lo, contado do início da vigência.`);
  }

  const clausula3Items = [
    '3.1. A CONTRATADA disponibilizará o ambiente e as funcionalidades contratadas durante a vigência, observadas manutenções programadas, correções, indisponibilidades de terceiros e eventos fora de seu controle razoável.',
    '3.2. Credenciais são pessoais e intransferíveis. A CONTRATANTE responde pelos usuários autorizados, pelo sigilo das senhas e pela licitude e exatidão dos dados inseridos.',
    '3.3. A CONTRATADA poderá atualizar a plataforma para segurança, correção e evolução, preservando as funcionalidades essenciais do escopo contratado.',
    '3.4. Limites técnicos, franquias de integrações ou consumos de terceiros, quando aplicáveis, seguirão a proposta comercial ou a configuração do plano efetivamente habilitado.',
  ];

  const clausula4Items = [
    '4.1. Quando selecionado, o acompanhamento informacional será realizado por canal eletrônico indicado pelas partes, inclusive grupo ou conversa no WhatsApp.',
    '4.2. A CONTRATADA monitorará fontes oficiais e enviará alertas, explicações, estudos e modelos de comunicação sobre mudanças identificadas como relevantes ao perfil geral do escritório.',
    '4.3. Os envios ocorrerão conforme a identificação de fatos relevantes; não há obrigação de quantidade mínima de comunicados em período sem mudança pertinente, nem atendimento ininterrupto ou resposta imediata.',
    '4.4. O esclarecimento de dúvidas limita-se aos materiais e alertas enviados. Análise individual de operação, cliente, enquadramento ou planejamento tributário depende de contratação específica.',
  ];

  const clausula5Items = [
    { sub: 'a) disponibilizar o acesso e executar os itens selecionados com diligência e boa-fé;' },
    { sub: 'b) prestar suporte técnico relacionado ao uso das funcionalidades contratadas;' },
    { sub: 'c) manter medidas razoáveis de segurança, confidencialidade e continuidade;' },
    { sub: 'd) indicar, nos materiais informacionais, a fonte utilizada quando aplicável;' },
    { sub: 'e) comunicar indisponibilidades relevantes de que tenha conhecimento e atuar para restabelecer o serviço.' },
  ];

  const clausula6Items = [
    { sub: 'a) fornecer informações, documentos, acessos e dados corretos necessários ao escopo selecionado;' },
    { sub: 'b) manter profissional contábil habilitado responsável pelas decisões e obrigações do escritório e de seus clientes;' },
    { sub: 'c) revisar e validar alertas, simulações, relatórios, PDFs e comunicados antes de utilizá-los ou encaminhá-los a terceiros;' },
    { sub: 'd) proteger credenciais e restringir o acesso aos usuários autorizados;' },
    { sub: 'e) efetuar os pagamentos nos prazos acordados;' },
    { sub: 'f) obter as autorizações e bases legais necessárias para inserir dados pessoais e documentos de terceiros na plataforma.' },
  ];

  const clausula7Items = [
    '7.1. A plataforma, os alertas, os estudos, as simulações, os relatórios, os modelos de comunicação e as respostas fornecem apoio informacional e operacional. A decisão, a validação e a responsabilidade técnica permanecem com o profissional habilitado da CONTRATANTE.',
    '7.2. A CONTRATADA não garante economia tributária, ausência de autuação, resultado financeiro específico ou aplicabilidade automática de material geral a caso concreto.',
    '7.3. A CONTRATADA não responde por dados incorretos ou incompletos fornecidos pela CONTRATANTE, uso indevido de credenciais, decisão tomada sem validação profissional, falha de serviço externo ou descumprimento de orientação e prazo por parte da CONTRATANTE.',
  ];

  const clausula8Items = [
    '8.1. A CONTRATADA permanece titular da plataforma, do código, da identidade visual, dos métodos e dos materiais próprios, concedendo apenas a licença de uso prevista neste contrato.',
    '8.2. É vedado copiar, sublicenciar, ceder, realizar engenharia reversa, explorar comercialmente ou permitir acesso de terceiros não autorizados, ressalvado o uso regular dos relatórios e comunicados gerados para os clientes do próprio escritório.',
  ];

  const clausula9Items = [
    '9.1. As partes manterão sigilo sobre informações confidenciais acessadas em razão deste contrato, inclusive após seu término.',
    '9.2. Para fins da Lei nº 13.709/2018 (LGPD), a CONTRATANTE atua como CONTROLADORA dos dados de seus usuários e clientes, e a CONTRATADA como OPERADORA quando tratar esses dados para executar o objeto contratado.',
    '9.3. Encerrado o contrato, os dados serão devolvidos, exportados, anonimizados ou eliminados conforme solicitação da CONTRATANTE, obrigações legais e procedimentos técnicos razoáveis da plataforma.',
  ];

  const somenteImplantacao = valorMensal <= 0;
  const clausula10Items = somenteImplantacao
    ? [
      `10.1. O contrato inicia em ${inicio} e, quanto ao escopo de implantação ou projeto, vigora até a conclusão e entrega dos itens selecionados.`,
      '10.2. Alteração de escopo, retrabalho decorrente de dados incorretos ou nova demanda dependerá de ajuste escrito entre as partes.',
    ]
    : [
      `10.1. O contrato vigorará por prazo indeterminado, com início em ${inicio}.`,
      '10.2. Qualquer das partes poderá rescindir o contrato mediante aviso prévio escrito de 30 (trinta) dias, sem multa, permanecendo devidos os valores vencidos e os serviços já executados.',
      '10.3. O acesso poderá ser suspenso em caso de inadimplência, risco de segurança, uso ilícito ou violação relevante deste instrumento, assegurada comunicação quando tecnicamente possível.',
    ];

  const clausula11Items = [
    '11.1. As partes são autônomas e independentes, inexistindo vínculo empregatício, societário, representação, exclusividade ou responsabilidade técnica compartilhada.',
    '11.2. Comunicações contratuais poderão ocorrer por e-mail ou aplicativo de mensagens indicado pelas partes.',
    '11.3. Alterações de escopo, preço ou condições dependerão de registro escrito, inclusive por proposta ou aditivo aceito pelas partes.',
    '11.4. A eventual nulidade de uma disposição não prejudicará as demais.',
  ];

  const clausula12Items = [
    `12.1. As partes elegem o foro da ${foroDoContrato(ident)}, com renúncia a qualquer outro, por mais privilegiado que seja, para dirimir as questões oriundas deste contrato.`,
  ];

  return [
    { title: 'CLÁUSULA 1ª — DO OBJETO E DOS SERVIÇOS CONTRATADOS', items: clausula1Items },
    { title: 'CLÁUSULA 2ª — DO PREÇO E DA FORMA DE PAGAMENTO', items: clausula2Items },
    { title: 'CLÁUSULA 3ª — DO ACESSO E DA OPERAÇÃO DA PLATAFORMA', items: clausula3Items },
    { title: 'CLÁUSULA 4ª — DO ACOMPANHAMENTO INFORMACIONAL ATIVO', items: clausula4Items },
    { title: 'CLÁUSULA 5ª — DAS OBRIGAÇÕES DA CONTRATADA', items: clausula5Items },
    { title: 'CLÁUSULA 6ª — DAS OBRIGAÇÕES DA CONTRATANTE', items: clausula6Items },
    { title: 'CLÁUSULA 7ª — DA RESPONSABILIDADE PROFISSIONAL', items: clausula7Items },
    { title: 'CLÁUSULA 8ª — DA PROPRIEDADE INTELECTUAL E DA LICENÇA', items: clausula8Items },
    { title: 'CLÁUSULA 9ª — DA CONFIDENCIALIDADE E DA PROTEÇÃO DE DADOS', items: clausula9Items },
    { title: 'CLÁUSULA 10ª — DA VIGÊNCIA, SUSPENSÃO E RESCISÃO', items: clausula10Items },
    { title: 'CLÁUSULA 11ª — DAS DISPOSIÇÕES GERAIS', items: clausula11Items },
    { title: 'CLÁUSULA 12ª — DO FORO', items: clausula12Items },
  ];
}

async function buildContadorPreamble(empresa, overrides, variant = CPS_VARIANT_CO) {
  const c = buildContadorBracketsClient(empresa, overrides);
  const ident = await getIdentidadeContratada(overrides.tenantSlug, { variant });
  const fantasiaSuffix = c.fantasia ? ` (nome fantasia ${c.fantasia.toUpperCase()})` : '';
  return {
    contratada: montarClausulaContratada(ident, { html: true }),
    contratante: `<b>CONTRATANTE:</b> <b>${c.razao}</b>${fantasiaSuffix}, ${c.qualificacaoEmpresa}, inscrita no CNPJ sob o nº ${c.cnpjFmt}, com sede ${c.enderecoCompleto ? `na ${c.enderecoCompleto}` : 'no endereço cadastrado'}, ${c.representacao}, doravante denominada <b>CONTRATANTE</b>;`,
  };
}

function representacaoPlataforma(c, overrides, { html = false } = {}) {
  const nome = String(overrides?.representante_nome || '').trim();
  if (!nome) return c.representacao;
  const cpf = onlyDigits(overrides?.representante_cpf);
  const qualificacao = String(overrides?.representante_qualificacao || 'empresário(a)').trim();
  const endereco = String(overrides?.representante_endereco || '').trim();
  const safe = html ? escapeHtml : (valor) => String(valor);
  const partes = [
    `neste ato representada por ${safe(nome)}`,
    safe(qualificacao),
  ];
  if (cpf.length === 11) partes.push(`inscrito(a) no CPF sob o nº ${formatCpf(cpf)}`);
  if (endereco) partes.push(`residente e domiciliado(a) na ${safe(endereco)}`);
  return partes.join(', ');
}

async function buildPlataformaPreamble(empresa, overrides) {
  const c = buildContadorBracketsClient(empresa, overrides);
  const ident = await getIdentidadeContratada(overrides.tenantSlug, { variant: CPS_VARIANT_PLATAFORMA });
  const fantasiaSuffix = c.fantasia ? ` (nome fantasia ${escapeHtml(c.fantasia.toUpperCase())})` : '';
  return {
    contratada: montarClausulaContratada(ident, { html: true }),
    contratante: `<b>CONTRATANTE:</b> <b>${escapeHtml(c.razao)}</b>${fantasiaSuffix}, ${escapeHtml(c.qualificacaoEmpresa)}, inscrita no CNPJ sob o nº ${escapeHtml(c.cnpjFmt)}, com sede ${c.enderecoCompleto ? `na ${escapeHtml(c.enderecoCompleto)}` : 'no endereço cadastrado'}, ${representacaoPlataforma(c, overrides, { html: true })}, doravante denominada <b>CONTRATANTE</b>;`,
  };
}

async function buildContractTextContador({ empresa, overrides = {} }) {
  const c = buildContadorBracketsClient(empresa, overrides);
  const ident = await getIdentidadeContratada(overrides.tenantSlug, { variant: CPS_VARIANT_CO });
  const clauses = buildContadorClauses(empresa, overrides, ident);
  const fantasiaSuffix = c.fantasia ? ` (nome fantasia ${c.fantasia.toUpperCase()})` : '';
  const partes = [
    'Pelo presente instrumento particular, as partes a seguir qualificadas:',
    '',
    montarClausulaContratada(ident, { html: false }),
    '',
    `CONTRATANTE: ${c.razao}${fantasiaSuffix}, ${c.qualificacaoEmpresa}, inscrita no CNPJ sob o nº ${c.cnpjFmt}, com sede ${c.enderecoCompleto ? `na ${c.enderecoCompleto}` : 'no endereço cadastrado'}, ${c.representacao}, doravante denominada CONTRATANTE;`,
    '',
    'têm entre si, justas e contratadas, as cláusulas e condições seguintes:',
  ];
  for (const cl of clauses) {
    partes.push('', cl.title);
    for (const it of cl.items) {
      if (typeof it === 'string') partes.push(it);
      else partes.push(`    ${it.sub}`);
    }
  }
  partes.push('', 'E, por estarem assim justas e contratadas, as partes firmam o presente instrumento em 2 (duas) vias de igual teor e forma, na presença das testemunhas abaixo.');
  const dataAssLinha = dataExtensoFromIsoDateString(overrides.data_assinatura) || hojeExtenso();
  partes.push('', linhaLocalData(ident, dataAssLinha));
  return partes.join('\n');
}

async function buildContractTextPlataforma({ empresa, overrides = {} }) {
  const c = buildContadorBracketsClient(empresa, overrides);
  const ident = await getIdentidadeContratada(overrides.tenantSlug, { variant: CPS_VARIANT_PLATAFORMA });
  const clauses = buildPlataformaClauses(empresa, overrides, ident);
  const fantasiaSuffix = c.fantasia ? ` (nome fantasia ${c.fantasia.toUpperCase()})` : '';
  const partes = [
    'Pelo presente instrumento particular, as partes a seguir qualificadas:',
    '',
    montarClausulaContratada(ident, { html: false }),
    '',
    `CONTRATANTE: ${c.razao}${fantasiaSuffix}, ${c.qualificacaoEmpresa}, inscrita no CNPJ sob o nº ${c.cnpjFmt}, com sede ${c.enderecoCompleto ? `na ${c.enderecoCompleto}` : 'no endereço cadastrado'}, ${representacaoPlataforma(c, overrides)}, doravante denominada CONTRATANTE;`,
    '',
    'têm entre si, justas e contratadas, as cláusulas e condições seguintes:',
  ];
  for (const cl of clauses) {
    partes.push('', cl.title);
    for (const item of cl.items) {
      if (typeof item === 'string') partes.push(item);
      else partes.push(`    ${item.sub}`);
    }
  }
  partes.push('', 'E, por estarem assim justas e contratadas, as partes firmam o presente instrumento em 2 (duas) vias de igual teor e forma, na presença das testemunhas abaixo.');
  const dataAssLinha = dataExtensoFromIsoDateString(overrides.data_assinatura) || hojeExtenso();
  partes.push('', linhaLocalData(ident, dataAssLinha));
  return partes.join('\n');
}

async function renderContadorHtmlForPdf({ empresa, overrides = {}, variant = CPS_VARIANT_CO }) {
  const ehPlataforma = normalizeCpsVariant(variant) === CPS_VARIANT_PLATAFORMA;
  const cfg = await getContratadoConfig(variant, overrides.tenantSlug);
  const clauses = ehPlataforma
    ? buildPlataformaClauses(empresa, overrides, cfg.identidade)
    : buildContadorClauses(empresa, overrides, cfg.identidade);
  const pre = ehPlataforma
    ? await buildPlataformaPreamble(empresa, overrides)
    : await buildContadorPreamble(empresa, overrides, variant);
  const dataAssLinha = dataExtensoFromIsoDateString(overrides.data_assinatura) || hojeExtenso();
  const c = buildContadorBracketsClient(empresa, overrides);

  const clausulasHtml = clauses.map((cl) => {
    const corpo = cl.items.map((it) => {
      if (typeof it === 'string') return `<p class="item">${escapeHtml(it)}</p>`;
      return `<p class="sub">${escapeHtml(it.sub)}</p>`;
    }).join('');
    return `<div class="clausula"><h2>${escapeHtml(cl.title)}</h2>${corpo}</div>`;
  }).join('');

  const corBarra = cfg.cps_cor_barra_topo;
  const { paperTitleFromBrand, resolvePdfBrandPalette } = require('./pdf-brand-contrast');
  const palette = resolvePdfBrandPalette({
    navy: cfg.cps_cor_primaria,
    gold: corBarra,
    title: cfg.cps_cor_accent || '',
  });
  const corAccent = paperTitleFromBrand({
    navy: cfg.cps_cor_primaria,
    gold: corBarra,
    title: cfg.cps_cor_accent || '',
  });
  const marca1 = escapeHtml(cfg.marca_linha1);
  const marca2 = escapeHtml(cfg.marca_linha2);

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 18mm 18mm 16mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.5; color: #1a1a1a; margin: 0; }
    .bar { height: 8px; background: ${corBarra}; margin: -2mm -3mm 0; }
    .head { text-align: center; padding: 14px 0 12px; border-bottom: 2px solid ${corBarra}; margin-bottom: 18px; }
    .head h1 { font-family: Arial, sans-serif; font-size: 15pt; font-weight: 800; color: ${corAccent}; margin: 0; letter-spacing: .5px; }
    .head .sub { font-family: Arial, sans-serif; font-size: 8.5pt; letter-spacing: 3px; color: ${palette.goldText}; font-weight: 700; margin-top: 4px; }
    .title { text-align: center; font-family: Arial, sans-serif; font-size: 13pt; font-weight: 800; color: ${corAccent}; line-height: 1.25; margin: 0 0 16px; }
    p { text-align: justify; margin: 0 0 9px; orphans: 2; widows: 2; }
    p.party { margin-bottom: 11px; }
    .clausula { page-break-inside: auto; }
    h2 { font-family: Arial, sans-serif; font-size: 11.5pt; font-weight: 800; color: ${corAccent}; margin: 17px 0 8px; page-break-after: avoid; }
    p.item { margin: 0 0 8px; }
    p.sub { margin: 0 0 6px 26px; text-align: justify; }
    .fecho { margin-top: 16px; }
    .data { text-align: center; margin: 22px 0 30px; }
    .assin { display: flex; justify-content: space-between; gap: 40px; margin-top: 30px; page-break-inside: avoid; }
    .assin .col { flex: 1; text-align: center; }
    .assin .ln { border-top: 1px solid #333; margin: 30px 8px 4px; }
    .assin b { font-size: 10.5pt; }
    .assin small { display: block; font-size: 8.5pt; color: #555; margin-top: 2px; }
    .test { margin-top: 24px; font-size: 10pt; }
    .test p { margin: 14px 0 0; }
    .nota { text-align: center; font-style: italic; font-size: 8.5pt; color: #888; margin-top: 22px; }
  </style></head><body>
    <div class="bar"></div>
    <div class="head"><h1>${marca1}</h1><div class="sub">${marca2}</div></div>
    <div class="title">${ehPlataforma
      ? 'CONTRATO DE LICENÇA DE USO DO NEXO AUTOMAÇÃO CONTÁBIL<br>E ACOMPANHAMENTO INFORMACIONAL ATIVO'
      : 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS<br>DE APOIO ADMINISTRATIVO E SUPORTE TECNOLÓGICO'}</div>

    <p>Pelo presente instrumento particular, as partes a seguir qualificadas:</p>
    <p class="party">${pre.contratada}</p>
    <p class="party">${pre.contratante}</p>
    <p>têm entre si, justas e contratadas, as cláusulas e condições seguintes:</p>

    ${clausulasHtml}

    <div class="fecho">
      <p>E, por estarem assim justas e contratadas, as partes firmam o presente instrumento em 2 (duas) vias de igual teor e forma, na presença das testemunhas abaixo.</p>
      <p class="data">${escapeHtml(linhaLocalData(cfg, dataAssLinha))}</p>
      <div class="assin">
        <div class="col"><div class="ln"></div><b>CONTRATADA</b><small>${escapeHtml(cfg.contratado_razao)}</small>${cfg.profissional_nome ? `<small>${escapeHtml(cfg.profissional_nome)}</small>` : ''}</div>
        <div class="col"><div class="ln"></div><b>CONTRATANTE</b><small>${escapeHtml(c.razao)}</small>${c.fantasia ? `<small>${escapeHtml(c.fantasia.toUpperCase())}</small>` : ''}</div>
      </div>
      <div class="test">
        <p>Testemunha 1: __________________________________   CPF: ________________</p>
        <p>Testemunha 2: __________________________________   CPF: ________________</p>
      </div>
      <p class="nota">Documento elaborado para uso comercial. Recomenda-se a revisão por advogado(a) antes da assinatura.</p>
    </div>
  </body></html>`;
}

async function generateContadorPdfBufferPuppeteer({ empresa, overrides = {}, variant = CPS_VARIANT_CO }) {
  const html = await renderContadorHtmlForPdf({ empresa, overrides, variant });
  const docPdf = require('./escritorio-documento-pdf.service');
  return docPdf.htmlToPdf(html, { waitUntil: 'domcontentloaded', timeout: 45000 });
}

async function wrapHtmlForPdf(contractPlainText, variant, tenantSlug) {
  const cfg = await getContratadoConfig(variant, tenantSlug);
  const body = escapeHtml(contractPlainText);
  const titulo = `${escapeHtml(cfg.marca_linha1)} — ${escapeHtml(cfg.marca_linha2)}`;
  const { paperTitleFromBrand, resolvePdfBrandPalette } = require('./pdf-brand-contrast');
  const palette = resolvePdfBrandPalette({
    navy: cfg.cps_cor_primaria,
    gold: cfg.cps_cor_barra_topo,
    title: cfg.cps_cor_accent || '',
  });
  const tituloCor = paperTitleFromBrand({
    navy: cfg.cps_cor_primaria,
    gold: cfg.cps_cor_barra_topo,
    title: cfg.cps_cor_accent || '',
  });
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 0;
    font-family: 'Times New Roman', Times, serif;
    font-size: 11pt;
    line-height: 1.45;
    color: #111;
  }
  .top-bar {
    height: 48px;
    background: ${escapeHtml(cfg.cps_cor_barra_topo)};
    width: 100%;
  }
  .header {
    text-align: center;
    padding: 18px 24px 12px;
    border-bottom: 1px solid ${escapeHtml(palette.surface)}33;
  }
  .header h1 {
    margin: 0;
    font-size: 15pt;
    font-weight: 700;
    color: ${escapeHtml(tituloCor)};
    letter-spacing: 0.02em;
  }
  .header p {
    margin: 6px 0 0;
    font-size: 10pt;
    color: #444;
  }
  .doc-title {
    text-align: center;
    font-size: 11pt;
    font-weight: 700;
    margin: 16px 24px 8px;
    color: ${escapeHtml(tituloCor)};
  }
  pre.body {
    margin: 0;
    padding: 12px 28px 32px;
    white-space: pre-wrap;
    word-wrap: break-word;
    font-family: 'Times New Roman', Times, serif;
    font-size: 11pt;
  }
</style>
</head>
<body>
  <div class="top-bar"></div>
  <div class="header">
    <h1>${titulo}</h1>
    <p>Contrato de Prestação de Serviços Contábeis</p>
  </div>
  <div class="doc-title">CONTRATO DE PRESTAÇÃO DE SERVIÇOS (CPS)</div>
  <pre class="body">${body}</pre>
</body>
</html>`;
}

/**
 * PDF com faixa superior e marca do escritório (PDFKit). Reutilizável para CPS, distrato, etc.
 * @param {string} plainText
 * @param {{ pdfTitle?: string, subtitleLine?: string, mainTitle?: string }} [branding]
 */
async function generateBrandedPdfBuffer(plainText, branding = {}) {
  const tenantSlug = resolverSlugTenant(branding.tenantSlug);
  // Exige marca completa na Config (banco + logo) — sem marca padrão embutida.
  await requireCpsTenantConfig(tenantSlug);
  await requireTenantLogoPath(tenantSlug);
  const html = await docPdf.wrapCpsHtml(plainText, {
    tenantSlug,
    mainTitle: branding.mainTitle || 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS (CPS)',
    subtitleLine: branding.subtitleLine || 'Contrato de Prestação de Serviços Contábeis',
    headerTag: branding.headerTag || 'CPS',
    headerTagSub: branding.headerTagSub || 'CONTRATO',
    titleHtml: branding.titleHtml || null,
  });
  return docPdf.htmlToPdf(html, { waitUntil: 'domcontentloaded', timeout: 45000 });
}

/**
 * PDF CPS (wrapper de generateBrandedPdfBuffer).
 * @param {string} plainText
 * @param {{ variant?: string }} [options]
 */
function tenantUsaHonorariosLivres(tenantSlug) {
  const slug = resolverSlugTenant(tenantSlug);
  try {
    return tenantUsaHonorariosLivresCfg(slug);
  } catch (_) {
    // Sem marca ainda: fallback seguro = honorários livres (não-CI).
    return !tenantTemTresVariantesCps({ slug });
  }
}

function generatePdfBuffer(plainText, options = {}) {
  if (/\[(?:CRC DA ORGANIZAÇÃO|QUANTIDADE) A INFORMAR\]/.test(plainText)) {
    const err = new Error('Complete os campos indicados na prévia antes de exportar a CPS.');
    err.status = 422;
    throw err;
  }
  const variant = normalizeCpsVariant(options.variant);
  const tenantSlug = options.tenantSlug || options.overrides?.tenantSlug;
  if (variant === CPS_VARIANT_CO || variant === CPS_VARIANT_PLATAFORMA) {
    const overrides = { ...(options.overrides || {}), tenantSlug };
    return generateContadorPdfBufferPuppeteer({
      empresa: options.empresa || {},
      overrides,
      variant,
    });
  }
  return generateBrandedPdfBuffer(plainText, {
    pdfTitle: 'CPS',
    subtitleLine: 'Contrato de Prestação de Serviços Contábeis',
    mainTitle: 'CONTRATO DE PRESTAÇÃO DE SERVIÇOS (CPS)',
    variant,
    tenantSlug,
  });
}

module.exports = {
  CPS_PLAN_CUSTOM_ID,
  CPS_PLANS,
  CPS_VARIANT_3D,
  CPS_VARIANT_CI,
  CPS_VARIANT_CO,
  CPS_VARIANT_PLATAFORMA,
  CPS_CO_SERVICOS_SAAS,
  CPS_CO_MODULOS,
  CPS_CO_MODELO_CONTADOR_ID,
  CPS_PLATAFORMA_MODULOS,
  CPS_PLATAFORMA_ITENS_PADRAO,
  CPS_PLATAFORMA_MODELO_ID,
  normalizeCpsVariant,
  resolverVarianteCpsParaTenant,
  tenantTemTresVariantesCps,
  getContratadoConfig,
  getPlan,
  listPlans,
  resolvePlanForContract,
  buildContractText,
  buildContractTextContador,
  buildContractTextPlataforma,
  buildPlataformaClauses,
  wrapHtmlForPdf,
  generateBrandedPdfBuffer,
  generatePdfBuffer,
  generateContadorPdfBufferPuppeteer,
  tenantUsaHonorariosLivres,
  adaptPlanLabelForVariant,
  formatCnpj,
  formatCpf,
  formatMoney,
};
