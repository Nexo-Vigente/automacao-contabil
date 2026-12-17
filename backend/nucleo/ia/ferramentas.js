/**
 * Ferramentas do Consultor — as "habilidades" que trazem a FONTE DA VERDADE.
 *
 * O quê: tools (schema Anthropic) + executor. Referência (lei, CNAE — compartilhadas)
 *        e DADOS DO ESCRITÓRIO (empresas, faturamento — ISOLADAS no banco do tenant).
 * Por quê: o consultor não chuta — consulta o banco e responde com a fonte.
 *
 * 🔒 ISOLAMENTO: ferramentas de empresa SEMPRE usam `ctx.db.tenant` (banco do escritório
 * do usuário logado). Nunca veem dado de outro cliente. Referência usa `ctx.db.referencia`.
 */

const { decryptEmpresaRow, decryptEmpresaRows } = require('../../utils/encryptFields');
const { getSimplesTabela, aliquotaEfetivaSimples, normalizarAnexo, simular } = require('../../modulos/reforma/reforma-simulacao.service');
const reformaPerfil = require('../../modulos/reforma/reforma-perfil.service');
const reformaReceita = require('../../modulos/reforma/reforma-receita.service');
const obrigacoesMes = require('../../modulos/serpro/obrigacoes-mes.service');
const empresasService = require('../../services/empresas.service');
const logger = require('../../utils/logger');
const consultorDocumento = require('../../services/consultor-documento.service');
const receitaService = require('../../services/receita.service');
const cpsGerar = require('../../modulos/cps/cps-gerar.service');
const { mapearReceitaParaEmpresa, resumoReceitaTexto } = require('../../utils/mapear-receita-empresa');
const { TIPOS_LISTA } = require('../consultor/catalogo-documentos');
const { validarTipoDocumento } = require('../consultor/validar-documento-template');
const carteira = require('../../utils/carteiraEscritorio');
const agendaService = require('../../services/agenda.service');
const pgdasPerfilService = require('../../modulos/serpro/pgdas-perfil.service');
const consultorAuditoria = require('../../services/consultor-auditoria.service');
const esocialService = require('../../modulos/esocial/esocial.service');
const financeiroService = require('../../modulos/financeiro/financeiro.service');
const consultorCnaeService = require('../../services/consultor-cnae.service');
const {
  fmtCnpj,
  fmtCpf,
  fmtDataBr,
  linhaEmpresaPublica,
  regimeLabel,
  normalizarBusca,
  tokensBusca,
  matchTokens,
} = require('../consultor/formato-consultor');
const { dataReferenciaSaoPaulo, prefixoDataSistema } = require('../consultor/data-referencia');
const { getStore } = require('../../utils/serproRequestContext');

// ── Schema das ferramentas ─────────────────────────────────────────────────
const FERRAMENTAS = [
  {
    name: 'buscar_lei',
    description: 'Pesquisa leis/normas na base jurídica do sistema (fonte da verdade). Use SEMPRE que precisar fundamentar algo legal — não cite de memória.',
    input_schema: { type: 'object', properties: { termo: { type: 'string', description: 'palavras-chave (ex.: "Simples Nacional Fator R", "PIS COFINS")' } }, required: ['termo'] },
  },
  {
    name: 'ler_lei',
    description: 'Lê o TEXTO de uma lei da base (use o id #N que veio do buscar_lei). Sem artigo: devolve o índice (estrutura + números dos artigos) pra você escolher. Com artigo: devolve o texto daquele artigo. Use pra confirmar a redação exata antes de afirmar.',
    input_schema: { type: 'object', properties: { id: { type: 'string', description: 'id da lei (o N de "[lei #N]" do buscar_lei)' }, artigo: { type: 'string', description: 'opcional: número do artigo (ex.: "18", "17-A")' } }, required: ['id'] },
  },
  {
    name: 'grep_lei',
    description: 'Busca textual exata dentro do conteúdo integral das leis, como o grep de um editor. Use para localizar artigo/dispositivo específico. Retorna obrigatoriamente o bloco completo do artigo e a lei onde foi encontrado; não conclua que não existe antes desta ferramenta.',
    input_schema: {
      type: 'object',
      properties: {
        artigo: { type: 'string', description: 'número exato do artigo, por exemplo "127" ou "18-A"' },
        diploma: { type: 'string', description: 'lei preferencial, por exemplo "LC 214/2025"; opcional' },
      },
      required: ['artigo'],
    },
  },
  {
    name: 'buscar_cnae',
    description: 'Consulta CNAE na base IBGE + anexo do Simples (Res. CGSN 140/2018) + base legal + confiança. Resolve código Receita→CGSN e Fator R. Busca por código ("6201-5/01") OU por atividade — passe o termo ECONÔMICO traduzido (ex.: "comércio de motocicletas", "serviços advocatícios"), não a gíria do contador ("vender moto"). Se o termo for genérico, a tool responde "vários domínios" com as áreas — nesse caso PERGUNTE ao contador o que a empresa faz antes de classificar. OBRIGATÓRIO antes de afirmar anexo; nunca inventar código/anexo.',
    input_schema: { type: 'object', properties: { termo: { type: 'string', description: 'código ou descrição (ex.: "6201-5/01", "desenvolvimento de programas")' } }, required: ['termo'] },
  },
  {
    name: 'listar_empresas',
    description: 'Pesquisa paginada na carteira deste escritório. Use busca para nome, CNPJ, regime ou município; retorna no máximo 50 por página. NÃO traz sócios.',
    input_schema: {
      type: 'object',
      properties: {
        busca: { type: 'string', description: 'opcional: nome, CNPJ, regime, município ou UF' },
        pagina: { type: 'integer', minimum: 1, description: 'página; padrão 1' },
        limite: { type: 'integer', minimum: 1, maximum: 50, description: 'itens por página; padrão 20, máximo 50' },
      },
      required: [],
    },
  },
  {
    name: 'buscar_socio',
    description: 'Busca SÓCIO/ADMINISTRADOR na carteira inteira por nome ou CPF. OBRIGATÓRIO antes de afirmar "X é sócio de Y" ou "não encontrei sócio". Retorna empresa(s) onde a pessoa aparece no QSA.',
    input_schema: { type: 'object', properties: { termo: { type: 'string', description: 'nome ou CPF do sócio' } }, required: ['termo'] },
  },
  {
    name: 'dados_empresa',
    description: 'Dados COMPLETOS da aba Configuração de uma empresa da carteira: cadastro Receita, regime, CNAEs, QSA, pró-labore/e-Social, parcelamentos, anexos SN, perfil PGDAS e honorário CPS (se cadastrado). Informe CNPJ ou nome.',
    input_schema: { type: 'object', properties: { empresa: { type: 'string', description: 'CNPJ ou nome da empresa' } }, required: ['empresa'] },
  },
  {
    name: 'consultar_cnpj',
    description: 'Consulta CNPJ na Receita Federal (Brasil API) — dados cadastrais oficiais. Use quando o contador informar um CNPJ que ainda não está na carteira ou pedir "pesquisar/consultar CNPJ". NÃO cadastra sozinho; para incluir na carteira use cadastrar_empresa.',
    input_schema: { type: 'object', properties: { cnpj: { type: 'string', description: 'CNPJ com ou sem pontuação (14 dígitos)' } }, required: ['cnpj'] },
  },
  {
    name: 'cadastrar_empresa',
    description: 'Cadastra uma empresa na carteira DESTE escritório a partir do CNPJ (consulta a Receita). FLUXO OBRIGATÓRIO em 2 passos: 1) chame SEM confirmar pra receber a PRÉVIA e mostre ao contador; 2) só chame com confirmar=true DEPOIS que ele disser SIM (ou clicar Confirmar na tela). Nunca cadastre sem confirmação explícita.',
    input_schema: {
      type: 'object',
      properties: {
        cnpj: { type: 'string', description: 'CNPJ da empresa (14 dígitos)' },
        confirmar: { type: 'boolean', description: 'true SOMENTE após confirmação do contador' },
      },
      required: ['cnpj'],
    },
  },
  {
    name: 'editar_empresa',
    description: 'Edita dados cadastrais de uma empresa da carteira (o CNPJ NÃO é editável). FLUXO OBRIGATÓRIO em 2 passos: 1) chame SEM confirmar pra receber a PRÉVIA (de→para) e mostre ao contador; 2) só chame de novo com confirmar=true DEPOIS que o contador disser SIM explicitamente nesta conversa. Nunca use confirmar=true por conta própria.',
    input_schema: {
      type: 'object',
      properties: {
        empresa: { type: 'string', description: 'CNPJ ou nome da empresa' },
        campos: { type: 'object', description: 'objeto { campo: novo_valor } (ex.: { "nome_fantasia": "X", "regime_tributario": "simples_nacional" })' },
        confirmar: { type: 'boolean', description: 'true SOMENTE após o contador confirmar a prévia' },
      },
      required: ['empresa', 'campos'],
    },
  },
  {
    name: 'faturamento',
    description: 'Faturamento (notas) de uma empresa da carteira, por competência. Informe CNPJ ou nome e, opcional, a competência (AAAAMM).',
    input_schema: { type: 'object', properties: { empresa: { type: 'string', description: 'CNPJ ou nome' }, competencia: { type: 'string', description: 'opcional, AAAAMM (ex.: "202606")' } }, required: ['empresa'] },
  },
  {
    name: 'obrigacoes_pendentes',
    description: 'Auditoria de UMA empresa numa competência (AAAAMM): o que está pendente e entregue (MIT, EFD, ISS, DAS, e-Social, parcelamento). Fonte: painel Auditoria + banco. OBRIGATÓRIO antes de afirmar "falta X" ou "já entregou". Vazio = competência de rotina (mês anterior ao calendário).',
    input_schema: { type: 'object', properties: { empresa: { type: 'string', description: 'CNPJ, id, nome fantasia ou razão social' }, competencia: { type: 'string', description: 'opcional AAAAMM (ex. 202606 = jun/2026)' } }, required: ['empresa'] },
  },
  {
    name: 'financeiro_carteira',
    description: 'Receita recorrente do escritório a partir dos CPS cadastrados — MRR, ticket médio, receita anual e honorário mensal POR CLIENTE. MESMA fonte da aba Financeiro (cps_snapshot de cada empresa). Use SEMPRE que perguntarem valor da carteira, quanto recebe por mês, honorários, MRR, receita dos clientes. NÃO peça valor manual antes de consultar aqui.',
    input_schema: {
      type: 'object',
      properties: {
        empresa: { type: 'string', description: 'opcional: filtrar uma empresa (CNPJ ou nome)' },
        carteira: { type: 'string', description: 'opcional: cps_3d | cps_ci | cps_co' },
      },
      required: [],
    },
  },
  {
    name: 'auditoria_mes',
    description: 'Auditoria da CARTEIRA inteira numa competência — igual digest Telegram. Lista quem está pendente/em dia por obrigação. Use para "quem falta ISS", "pendências de junho", "todas as empresas". NUNCA invente nomes sem chamar esta tool.',
    input_schema: {
      type: 'object',
      properties: {
        competencia: { type: 'string', description: 'AAAAMM; vazio = competência de rotina (mês anterior)' },
        obrigacao: { type: 'string', description: 'opcional: iss, das, mit, efd, esocial, parcelamento, dctfweb' },
        filtro: { type: 'string', enum: ['todos', 'pendentes'], description: 'pendentes = só empresas com alguma pendência' },
        busca: { type: 'string', description: 'opcional: filtrar por nome/município' },
      },
      required: [],
    },
  },
  {
    name: 'auditoria_empresa',
    description: 'Auditoria DETALHADA de uma empresa (documento a documento — painel Auditoria). Use após identificar a empresa por listar_empresas ou CNPJ/id.',
    input_schema: { type: 'object', properties: { empresa: { type: 'string', description: 'CNPJ, id, nome fantasia ou razão social' }, competencia: { type: 'string', description: 'opcional AAAAMM' } }, required: ['empresa'] },
  },
  {
    name: 'tabela_simples',
    description: 'Tabela do Simples Nacional (LC 123): faixas de RBT12, alíquota nominal e parcela a deduzir, por anexo (I a V). Use pra mostrar/consultar a tabela.',
    input_schema: { type: 'object', properties: { anexo: { type: 'string', description: 'I, II, III, IV ou V' } }, required: ['anexo'] },
  },
  {
    name: 'calcular_simples',
    description: 'Calcula a alíquota EFETIVA do DAS (e o DAS do mês, se informar a receita) pelo RBT12 e anexo. Pegue o RBT12 somando o faturamento dos últimos 12 meses (ferramenta faturamento) e o anexo (dados_empresa/buscar_cnae).',
    input_schema: { type: 'object', properties: { rbt12: { type: 'number', description: 'receita bruta dos últimos 12 meses (R$)' }, anexo: { type: 'string', description: 'I a V' }, receita_mes: { type: 'number', description: 'opcional: receita do mês pra calcular o DAS' } }, required: ['rbt12', 'anexo'] },
  },
  {
    name: 'simular_regime',
    description: 'Simula a Reforma Tributária para uma empresa do Simples: compara FICAR no Simples × migrar para o regime HÍBRIDO (regular, IBS/CBS por fora), ano a ano até 2033, e recomenda. Já puxa sozinho o RBT12, o anexo (CNAE) e o % B2B (notas). Informe CNPJ ou nome.',
    input_schema: { type: 'object', properties: { empresa: { type: 'string', description: 'CNPJ ou nome da empresa' } }, required: ['empresa'] },
  },
  {
    name: 'agenda',
    description: 'Declarações e prazos do mês (planilha CORAT — aba Declarações, igual ao Dashboard). Use para "obrigações do mês", "agenda fiscal", "vencimentos". NÃO retorna guias DARF de tributos (IOF, IRRF etc.). Competência AAAAMM ou vazio = mês atual.',
    input_schema: { type: 'object', properties: { competencia: { type: 'string', description: 'AAAAMM (ex.: "202606"); vazio = mês atual' } }, required: [] },
  },
  {
    name: 'gerar_estudo',
    description: 'Exporta o estudo DESTA CONVERSA (analise, pesquisa, simulacao do chat). formato pdf ou xlsx. NUNCA use para CPS/contrato de prestacao de servicos de UMA empresa — para CPS use gerar_cps (template fixo). Gatilhos: "pdf desse estudo", "planilha desta analise".',
    input_schema: {
      type: 'object',
      properties: {
        formato: { type: 'string', enum: ['pdf', 'xlsx'], description: 'pdf = relatorio PDF; xlsx = planilha Excel. Use xlsx se o contador pediu planilha/excel.' },
        titulo: { type: 'string', description: 'titulo do estudo' },
        subtitulo: { type: 'string', description: 'opcional: linha abaixo do titulo' },
        empresa: { type: 'string', description: 'opcional: empresa foco (nome ou CNPJ)' },
        resumo: { type: 'string', description: 'opcional: resumo executivo (2-4 frases)' },
        secoes: {
          type: 'array',
          description: 'corpo do estudo — organize como achar melhor',
          items: {
            type: 'object',
            properties: {
              titulo: { type: 'string' },
              paragrafos: { type: 'array', items: { type: 'string' }, description: 'texto corrido da secao' },
              lista: { type: 'array', items: { type: 'string' }, description: 'bullet points' },
              destaque: { type: 'string', description: 'caixa de alerta/destaque' },
              tabela: {
                type: 'object',
                properties: {
                  cabecalhos: { type: 'array', items: { type: 'string' } },
                  linhas: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
                },
              },
            },
          },
        },
        conclusao: { type: 'string', description: 'opcional: conclusao final' },
        referencias: { type: 'array', items: { type: 'string' }, description: 'leis, fontes citadas' },
        aviso: { type: 'string', description: 'opcional: disclaimer legal' },
      },
      required: ['titulo', 'secoes'],
    },
  },
  {
    name: 'gerar_documento',
    description: 'Gera PDF ou planilha de TEMPLATE FIXO — SOMENTE se o contador pedir EXPLICITAMENTE: reforma_empresa (PDF Reforma de UMA empresa), faturamento_relatorio (PDF faturamento), carteira_honorarios / carteira_honorarios_xlsx (simulacao de HONORARIOS da carteira). NUNCA use para exportar estudo/conversa — use gerar_estudo.',
    input_schema: {
      type: 'object',
      properties: {
        tipo: {
          type: 'string',
          enum: ['reforma_empresa', 'faturamento_relatorio', 'carteira_honorarios', 'carteira_honorarios_xlsx'],
          description: 'tipo do documento',
        },
        titulo: { type: 'string', description: 'opcional: titulo amigavel do documento' },
        parametros: {
          type: 'object',
          description: 'reforma_empresa: { empresa }. faturamento_relatorio: { empresa, ano?, mes? }. carteira_*: { honorario_mensal, quantidade_clientes?, imposto_pct? }',
        },
      },
      required: ['tipo', 'parametros'],
    },
  },
  {
    name: 'listar_documentos',
    description: 'Lista documentos PDF/planilha gerados nesta conversa (mais recentes primeiro).',
    input_schema: { type: 'object', properties: { limite: { type: 'number', description: 'maximo de itens (default 10)' } }, required: [] },
  },
  {
    name: 'gerar_cps',
    description: 'Gera o PDF do CPS (Contrato de Prestacao de Servicos) usando o TEMPLATE FIXO do escritorio — mesma rota/API da tela Config da empresa (POST /api/cps). Obrigatorio: empresa (CNPJ ou nome na carteira) e valor_mensal (R$). Se faltar parametro, NAO chame — pergunte ao contador e chame de novo com todos os dados. NUNCA use gerar_estudo para CPS.',
    input_schema: {
      type: 'object',
      properties: {
        empresa: { type: 'string', description: 'CNPJ ou nome da empresa na carteira' },
        valor_mensal: { type: 'number', description: 'honorarios mensais em R$' },
        funcionarios_max: { type: 'number', description: 'maximo de funcionarios na folha (0 se sem funcionarios; default 0)' },
        representante_nome: { type: 'string', description: 'opcional: representante legal (usa QSA se vazio)' },
        representante_cpf: { type: 'string', description: 'opcional: CPF do representante' },
        representante_endereco: { type: 'string', description: 'opcional: endereco do representante' },
        dia_vencimento_honorarios: { type: 'number', description: 'opcional: dia vencimento 1-28 (default 10)' },
      },
      required: [],
    },
  },
];

/** Rótulos estáticos (fallback se input vier vazio). */
const ROTULOS_FALLBACK = {
  buscar_lei: 'pesquisando na base legal',
  ler_lei: 'abrindo texto da lei',
  grep_lei: 'localizando artigo no texto integral',
  buscar_cnae: 'consultando tabela CNAE',
  listar_empresas: 'listando empresas da sua carteira',
  buscar_socio: 'buscando sócio na carteira',
  dados_empresa: 'consultando cadastro da empresa',
  consultar_cnpj: 'consultando CNPJ na Receita',
  cadastrar_empresa: 'preparando cadastro na carteira',
  gerar_cps: 'montando contrato de honorários',
  editar_empresa: 'preparando alteração cadastral',
  faturamento: 'consultando faturamento',
  financeiro_carteira: 'consultando financeiro da carteira',
  obrigacoes_pendentes: 'verificando obrigações da empresa',
  auditoria_mes: 'consultando auditoria da carteira',
  auditoria_empresa: 'abrindo auditoria da empresa',
  tabela_simples: 'consultando tabela do Simples',
  calcular_simples: 'calculando alíquota do DAS',
  simular_regime: 'simulando Reforma Tributária',
  agenda: 'consultando agenda fiscal do mês atual',
  buscar_web: 'pesquisando na web',
  gerar_documento: 'gerando documento',
  gerar_estudo: 'gerando PDF do estudo',
  listar_documentos: 'listando documentos gerados',
};

const MESES_CURTO = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function truncar(txt, max = 44) {
  const s = String(txt || '').trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

function fmtCompetencia(comp) {
  const s = String(comp || '').replace(/\D/g, '');
  if (s.length !== 6) return null;
  const mes = parseInt(s.slice(4, 6), 10);
  const ano = s.slice(0, 4);
  if (mes < 1 || mes > 12) return null;
  return `${MESES_CURTO[mes - 1]}/${ano}`;
}

function fmtEmpresa(empresa) {
  const q = truncar(empresa, 52);
  return q || 'empresa';
}

/**
 * Rótulo humano do passo de ferramenta — tom de execução (gerúndio), impressiona o contador.
 * Usado no transcript (cards) e na gravação da conversa.
 */
function rotuloFerramenta(nome, input = {}) {
  const i = input && typeof input === 'object' ? input : {};
  switch (nome) {
    case 'agenda': {
      const comp = fmtCompetencia(i.competencia);
      return comp
        ? `consultando agenda fiscal de ${comp}`
        : 'consultando agenda fiscal do mês atual';
    }
    case 'listar_empresas':
      return 'listando empresas da sua carteira';
    case 'buscar_socio':
      return i.termo
        ? `buscando sócio «${truncar(i.termo)}» na carteira`
        : ROTULOS_FALLBACK.buscar_socio;
    case 'obrigacoes_pendentes': {
      const emp = fmtEmpresa(i.empresa);
      const comp = fmtCompetencia(i.competencia);
      return comp
        ? `verificando obrigações de ${emp} · ${comp}`
        : `verificando obrigações de ${emp}`;
    }
    case 'auditoria_mes': {
      const comp = fmtCompetencia(i.competencia);
      const obr = i.obrigacao ? ` · ${String(i.obrigacao).toUpperCase()}` : '';
      return comp
        ? `consultando auditoria da carteira · ${comp}${obr}`
        : `consultando auditoria da carteira${obr}`;
    }
    case 'auditoria_empresa': {
      const emp = fmtEmpresa(i.empresa);
      const comp = fmtCompetencia(i.competencia);
      return comp
        ? `abrindo auditoria de ${emp} · ${comp}`
        : `abrindo auditoria de ${emp}`;
    }
    case 'dados_empresa':
      return `consultando cadastro de ${fmtEmpresa(i.empresa)}`;
    case 'consultar_cnpj': {
      const c = String(i.cnpj || '').replace(/\D/g, '');
      return c.length === 14
        ? `consultando CNPJ ${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)} na Receita`
        : ROTULOS_FALLBACK.consultar_cnpj;
    }
    case 'cadastrar_empresa':
      return i.confirmar
        ? 'cadastrando empresa na carteira'
        : 'preparando cadastro na carteira';
    case 'gerar_cps':
      return `gerando CPS de ${fmtEmpresa(i.empresa || '?')}`;
    case 'faturamento': {
      const emp = fmtEmpresa(i.empresa);
      const comp = fmtCompetencia(i.competencia);
      return comp
        ? `consultando faturamento de ${emp} · ${comp}`
        : `consultando faturamento de ${emp}`;
    }
    case 'financeiro_carteira':
      if (i.empresa) return `consultando honorários CPS de ${fmtEmpresa(i.empresa)}`;
      if (i.carteira) return `consultando financeiro · carteira ${String(i.carteira).toUpperCase()}`;
      return ROTULOS_FALLBACK.financeiro_carteira;
    case 'editar_empresa':
      return i.confirmar
        ? `aplicando alteração em ${fmtEmpresa(i.empresa)}`
        : `preparando alteração cadastral em ${fmtEmpresa(i.empresa)}`;
    case 'buscar_lei':
      return i.termo
        ? `pesquisando leis sobre «${truncar(i.termo)}»`
        : ROTULOS_FALLBACK.buscar_lei;
    case 'ler_lei':
      if (i.artigo) return `lendo art. ${String(i.artigo).trim()} da lei #${i.id}`;
      return `abrindo índice da lei #${i.id || '?'}`;
    case 'grep_lei':
      return `localizando art. ${String(i.artigo || '?').trim()}${i.diploma ? ` em ${truncar(i.diploma, 30)}` : ' na base legal'}`;
    case 'buscar_cnae':
      return i.termo
        ? `consultando CNAE «${truncar(i.termo)}»`
        : ROTULOS_FALLBACK.buscar_cnae;
    case 'tabela_simples':
      return `consultando tabela do Simples — Anexo ${String(i.anexo || '?').toUpperCase()}`;
    case 'calcular_simples':
      return `calculando alíquota efetiva do DAS · Anexo ${String(i.anexo || '?').toUpperCase()}`;
    case 'simular_regime':
      return `simulando Reforma Tributária para ${fmtEmpresa(i.empresa)}`;
    case 'buscar_web':
      return i.query
        ? `pesquisando na web: «${truncar(i.query, 50)}»`
        : ROTULOS_FALLBACK.buscar_web;
    case 'gerar_documento': {
      const map = {
        reforma_empresa: 'PDF da Reforma Tributaria',
        faturamento_relatorio: 'relatorio de faturamento',
        carteira_honorarios: 'simulacao de honorarios (PDF)',
        carteira_honorarios_xlsx: 'simulacao de honorarios (planilha)',
        estudo_livre: 'estudo em PDF',
      };
      const rot = map[i.tipo] || i.tipo || 'documento';
      return i.titulo ? `gerando ${rot}: «${truncar(i.titulo)}»` : `gerando ${rot}`;
    }
    case 'gerar_estudo':
      if (i.formato === 'xlsx') return i.titulo ? `gerando planilha do estudo «${truncar(i.titulo)}»` : 'gerando planilha do estudo';
      return i.titulo ? `gerando PDF do estudo «${truncar(i.titulo)}»` : ROTULOS_FALLBACK.gerar_estudo;
    case 'listar_documentos':
      return 'listando documentos gerados nesta conversa';
    default:
      return ROTULOS_FALLBACK[nome] || String(nome || 'executando ferramenta');
  }
}

// quebra o termo em palavras úteis (≥3 letras), pra busca por palavra (melhor recall)
function palavras(termo) {
  return String(termo || '').trim().split(/\s+/).filter((w) => w.replace(/\d/g, '').length >= 3).slice(0, 6);
}

// formata o CNAE: "8630503" → "8630-5/03" (padrão IBGE), evita o modelo errar os traços
function fmtCnae(codigo) {
  const s = String(codigo || '').replace(/\D/g, '');
  return s.length === 7 ? `${s.slice(0, 4)}-${s.slice(4, 5)}/${s.slice(5, 7)}` : String(codigo || '');
}

// ── REFERÊNCIA (compartilhada) ──────────────────────────────────────────────
async function buscarLei(termo, ctx) {
  const limpo = String(termo || '').trim();
  const params = [`%${limpo}%`];
  const ors = ['titulo ILIKE $1', 'descricao ILIKE $1', 'conteudo_texto ILIKE $1'];
  for (const w of palavras(limpo)) { params.push(`%${w}%`); const i = params.length; ors.push(`titulo ILIKE $${i}`, `descricao ILIKE $${i}`); }
  const r = await ctx.db.referencia.query(
    `SELECT id, tipo, numero, ano, titulo, descricao, LEFT(COALESCE(conteudo_texto,''),380) AS trecho
       FROM legal_documents WHERE ${ors.join(' OR ')} ORDER BY ano DESC NULLS LAST LIMIT 5`, params);
  if (r.rows.length === 0) return `Nenhuma lei encontrada para "${termo}".`;
  return r.rows.map((l) => {
    const ref = l.numero ? ` (${l.tipo} ${l.numero}${l.ano ? '/' + l.ano : ''})` : '';
    const trecho = l.trecho ? '\n' + l.trecho.replace(/\s+/g, ' ').trim() + '…' : '';
    return `[lei #${l.id}] ${l.titulo}${ref}\n${l.descricao || ''}${trecho}`;
  }).join('\n\n');
}

// início de artigo REAL = "Art." MAIÚSCULO (convenção do Planalto; mesma regra usada no
// LeiFormatada). "art." minúsculo no meio do texto é referência cruzada, não cabeçalho.
const RE_ART_INICIO = /^Art(?:igo)?\.?\s*(\d+)(?:[º°o])?(?:-([A-Za-z]))?\b/;
// seção REAL = palavra-chave + numeral romano / número / "única" (evita pegar frase quebrada
// que começa com "Capítulo XII desta Lei…" ou "livro-caixa…"). Combinar com limite de tamanho.
const RE_SECAO_LEI = /^(t[íi]tulo|cap[íi]tulo|livro|se[çc][ãa]o|subse[çc][ãa]o)\s+([IVXLCDM]+|[uú]nica|\d+)\b/i;
const chaveArt = (num, letra) => `${String(num)}${letra ? letra.toLowerCase() : ''}`;

/** Extrai o texto de UM artigo (do cabeçalho "Art. N" até o próximo artigo). */
function extrairArtigo(texto, artigoAlvo) {
  const m0 = String(artigoAlvo || '').replace(/[º°]/g, '').match(/(\d+)\s*-?\s*([A-Za-z])?/);
  if (!m0) return '';
  const alvo = chaveArt(m0[1], m0[2]);
  const out = [];
  let capturando = false;
  for (const l of String(texto).split('\n')) {
    const t = l.trim();
    const m = t.match(RE_ART_INICIO);
    if (m) {
      if (capturando) break;                 // chegou o próximo artigo → para
      if (chaveArt(m[1], m[2]) === alvo) { capturando = true; out.push(t); }
      continue;
    }
    if (capturando) out.push(l.replace(/\s+$/, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Índice da lei: seções (Título/Capítulo/…) + números dos artigos (pra escolher sem despejar tudo). */
function indiceLei(texto) {
  const secoes = []; const arts = []; const vistos = new Set();
  for (const l of String(texto).split('\n')) {
    const t = l.trim();
    if (t.length <= 60 && RE_SECAO_LEI.test(t)) { secoes.push(t); continue; }
    const m = t.match(RE_ART_INICIO);
    if (m) {
      const k = `${m[1]}${m[2] ? '-' + m[2].toUpperCase() : ''}`;
      if (!vistos.has(k)) { vistos.add(k); arts.push(k); } // texto compilado repete cabeçalhos
    }
  }
  return { secoes, arts };
}

/** Lê a lei por id: índice (sem artigo) ou o texto de um artigo (com artigo). Custo controlado. */
async function lerLei(id, artigo, ctx) {
  const lid = Number(String(id ?? '').replace(/\D/g, ''));
  if (!lid) return 'Informe o id da lei (o N que aparece como "[lei #N]" no resultado de buscar_lei).';
  const r = await ctx.db.referencia.query(
    'SELECT id, tipo, numero, ano, titulo, conteudo_texto FROM legal_documents WHERE id = $1', [lid]);
  const lei = r.rows[0];
  if (!lei) return `Lei #${lid} não encontrada na base.`;
  const ref = lei.numero ? `${lei.tipo} ${lei.numero}${lei.ano ? '/' + lei.ano : ''}` : (lei.tipo || '');
  const cab = `[lei #${lei.id}] ${lei.titulo}${ref ? ' — ' + ref : ''}`;
  const texto = String(lei.conteudo_texto || '').trim();
  if (!texto) return `${cab}\n\nO texto integral desta lei ainda não está na base. Use web_search pra conferir na fonte oficial (Planalto) e cite a URL.`;

  if (artigo != null && String(artigo).trim() !== '') {
    const bloco = extrairArtigo(texto, artigo);
    if (!bloco) return `${cab}\n\nNão localizei o art. ${String(artigo).trim()} no texto desta lei. Chame ler_lei sem o artigo pra ver o índice.`;
    const corte = bloco.length > 4000 ? bloco.slice(0, 4000) + '\n[…texto truncado]' : bloco;
    return `${cab}\n\n${corte}`;
  }

  const { secoes, arts } = indiceLei(texto);
  const partes = [cab, ''];
  if (secoes.length) partes.push('Estrutura:', secoes.slice(0, 30).join('\n'), '');
  if (arts.length) partes.push(`Artigos (${arts.length}): ${arts.slice(0, 60).join(', ')}${arts.length > 60 ? ', …' : ''}`, '');
  partes.push('Pra ler a redação, chame ler_lei com o número do artigo (ex.: ler_lei(id, "18")).');
  return partes.join('\n');
}

/** Busca exata no corpus legal e só retorna sucesso quando extrai o artigo inteiro. */
async function grepLei(input, ctx) {
  const artigo = String(input?.artigo || '').trim();
  if (!artigo) return 'Informe o número do artigo que deve ser localizado.';
  const diploma = String(input?.diploma || '').trim();
  const numero = diploma.match(/\b(\d{2,})\b/)?.[1] || '';
  const ano = diploma.match(/\b(20\d{2}|19\d{2})\b/)?.[1] || '';
  const tipoLc = /\b(?:lc|lcp|lei\s+complementar)\b/i.test(diploma);

  const params = [];
  const filtros = ["COALESCE(conteudo_texto, '') <> ''"];
  if (numero) { params.push(numero); filtros.push(`regexp_replace(COALESCE(numero,''), '\\D', '', 'g') = $${params.length}`); }
  if (ano) { params.push(Number(ano)); filtros.push(`ano = $${params.length}`); }
  if (tipoLc) filtros.push("(tipo ILIKE '%complementar%' OR tipo ILIKE 'LC%' OR titulo ILIKE '%complementar%')");

  let r = await ctx.db.referencia.query(
    `SELECT id, tipo, numero, ano, titulo, conteudo_texto
       FROM legal_documents WHERE ${filtros.join(' AND ')}
       ORDER BY ano DESC NULLS LAST, id DESC LIMIT 30`, params);
  // Sem diploma ou metadado inconsistente: percorre o corpus textual, ainda com limite seguro.
  if (!r.rows.length) {
    r = await ctx.db.referencia.query(
      `SELECT id, tipo, numero, ano, titulo, conteudo_texto
         FROM legal_documents WHERE COALESCE(conteudo_texto, '') <> ''
         ORDER BY ano DESC NULLS LAST, id DESC LIMIT 100`);
  }

  for (const lei of r.rows) {
    const bloco = extrairArtigo(lei.conteudo_texto, artigo);
    if (!bloco) continue;
    const ref = lei.numero ? `${lei.tipo} ${lei.numero}${lei.ano ? '/' + lei.ano : ''}` : (lei.tipo || '');
    const corte = bloco.length > 7000 ? `${bloco.slice(0, 7000)}\n[…texto truncado]` : bloco;
    return `[lei #${lei.id}] ${lei.titulo}${ref ? ` — ${ref}` : ''}\n[artigo localizado: ${artigo}]\n\n${corte}`;
  }
  return `Não localizei o art. ${artigo}${diploma ? ` em ${diploma}` : ''} após busca textual no conteúdo integral das leis disponíveis.`;
}

async function buscarCnae(termo) {
  return consultorCnaeService.consultar(termo, 8);
}

/** Agenda fiscal do mês — declarações CORAT (igual Dashboard /api/agenda/mes?origem=declaracoes). */
async function agenda(competencia, ctx) {
  const ref = dataReferenciaSaoPaulo();
  const comp = String(competencia || '').replace(/\D/g, '');
  const ano = comp.length === 6 ? Number(comp.slice(0, 4)) : ref.ano;
  const mes = comp.length === 6 ? Number(comp.slice(4, 6)) : ref.mes;
  return agendaService.formatarAgendaDeclaracoesTexto(ano, mes, ref.dataHoje);
}

const REGIME_LABEL = {
  simples_nacional: 'Simples Nacional',
  mei: 'MEI',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
};

function fmtMoeda(v) {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatarSocio(s, idx) {
  const nome = s.nome_socio || s.nome || '?';
  const doc = s.cnpj_cpf_do_socio || s.cpf || '';
  const qual = s.qualificacao_socio || s.qualificacao || '';
  const entrada = fmtDataBr(s.data_entrada_sociedade || s.data_entrada);
  const es = s.esocial || {};
  const ativo = !!(es.ativo ?? es.ativo_esocial);
  const partes = [`  ${idx + 1}. ${nome}`];
  if (doc) partes.push(`CPF ${fmtCpf(doc)}`);
  if (qual) partes.push(qual);
  if (entrada) partes.push(`desde ${entrada}`);
  const linha = partes.join(' · ');
  const esocial = ativo
    ? `     e-Social: ATIVO · pró-labore ${fmtMoeda(es.pro_labore_mensal)}/mês · início ${fmtDataBr(es.data_inicio || es.data_inicio_esocial) || '—'} · NIS ${es.nis || '—'} · CBO ${es.cbo || '—'} · cat. ${es.categoria || es.categoria_esocial || '722'}`
  : (es.pro_labore_mensal != null
    ? `     e-Social: inativo · pró-labore cadastrado ${fmtMoeda(es.pro_labore_mensal)}/mês`
    : '     e-Social: inativo');
  return `${linha}\n${esocial}`;
}

function formatarRegimeAnos(arr) {
  if (!Array.isArray(arr) || !arr.length) return '';
  return arr.map((r) => {
    const ano = r.ano || r.year || '?';
    const regime = REGIME_LABEL[r.regime || r.regime_tributario] || r.regime || r.regime_tributario || '?';
    return `  · ${ano}: ${regime}`;
  }).join('\n');
}

function formatarCnaesSecundarios(arr) {
  if (!Array.isArray(arr) || !arr.length) return '';
  return arr.map((c) => {
    const cod = c?.codigo || c?.cnae || c;
    const desc = c?.descricao || '';
    return `  · ${cod}${desc ? ` — ${desc}` : ''}`;
  }).join('\n');
}

function formatarParcelamentos(arr) {
  if (!Array.isArray(arr) || !arr.length) return '  (nenhum cadastrado)';
  return arr.map((p) => {
    const tipo = p.tipoLabel || p.tipo || 'parcelamento';
    const vig = `${fmtDataBr(p.data_inicio) || '—'} a ${fmtDataBr(p.data_fim) || 'indeterminado'}`;
    return `  · ${tipo}${p.descricao ? ` — ${p.descricao}` : ''} · ${fmtMoeda(p.valor_parcela)}/parcela · ${vig} · ${p.ativo ? 'ativo' : 'inativo'}`;
  }).join('\n');
}

async function formatarPgdas(empresaId, userId, regime) {
  if (!['simples_nacional', 'mei'].includes(regime)) return '';
  if (!userId) return '';
  try {
    const perfil = await pgdasPerfilService.buscarPerfil(empresaId, userId);
    if (!perfil?.configurado) return 'PGDAS: perfil não configurado na aba Configuração.';
    const linhasPgdas = (perfil.linhas || []).map((l) => {
      const ativ = l.labelPadrao || l.idAtividadePadrao || '—';
      const fatorR = l.labelFatorR || l.idAtividadeFatorR;
      return `  · ${l.rotulo || 'Linha'}: atividade ${ativ}${fatorR ? ` · Fator R: ${fatorR}` : ''}`;
    });
    return [
      `PGDAS (configurado ${fmtDataBr(perfil.confirmadoEm) || '—'}):`,
      perfil.resumo ? `  Resumo: ${perfil.resumo}` : '',
      linhasPgdas.length ? linhasPgdas.join('\n') : '  (sem linhas de atividade)',
    ].filter(Boolean).join('\n');
  } catch (_) {
    return '';
  }
}

function formatarBlocoCpsEmpresa(cpsSnapshot) {
  const cps = financeiroService.extrairHonorarioCps(cpsSnapshot);
  if (!cps.temCps) {
    return '— CPS / honorários —\nSem CPS com honorário cadastrado (gerar CPS na Config da empresa ou informar valor manualmente).';
  }
  const linhas = [
    '— CPS / honorários (Financeiro) —',
    `Honorário mensal: ${fmtMoeda(cps.valorMensal)}`,
    `Plano: ${cps.planoLabel || '—'}`,
    `Carteira CPS: ${cps.variantLabel || cps.variant}`,
    `Vencimento honorários: dia ${cps.diaVencimento}`,
    cps.temContrato ? 'Contrato CPS: sim (texto gerado)' : 'Contrato CPS: rascunho/plano apenas',
  ];
  if (cps.atualizadoEm) linhas.push(`Atualizado em: ${fmtDataBr(cps.atualizadoEm) || cps.atualizadoEm}`);
  return linhas.join('\n');
}

async function formatarDadosEmpresaCompleto(e, ctx) {
  const regime = e.regime_tributario || '';
  const anexosManual = Array.isArray(e.anexos_simples_manual) ? e.anexos_simples_manual.join(', ') : '';
  const anexosEf = Array.isArray(e.anexos_simples_efetivos) ? e.anexos_simples_efetivos.join(', ') : '';
  const socios = Array.isArray(e.qsa) ? e.qsa.map(formatarSocio).join('\n') : '';
  const pgdas = await formatarPgdas(e.id, ctx?.userId, regime);

  return [
    `=== ${consultorAuditoria.nomeExibicao(e)} ===`,
    e.nome_fantasia && e.razao_social && e.nome_fantasia.trim().toLowerCase() !== e.razao_social.trim().toLowerCase()
      ? `Razão social: ${e.razao_social}`
      : '',
    `CNPJ: ${fmtCnpj(e.cnpj)}`,
    `[ref interno: ${e.id} — não mostrar ao contador]`,
    '',
    '— Identificação (Receita) —',
    `Situação: ${e.descricao_situacao_cadastral || '?'}${e.data_situacao_cadastral ? ` (${fmtDataBr(e.data_situacao_cadastral)})` : ''}`,
    `Natureza jurídica: ${e.natureza_juridica || '—'} · Porte: ${e.porte || '—'}`,
    `Abertura: ${fmtDataBr(e.data_inicio_atividade) || '—'} · Capital social: ${e.capital_social != null ? fmtMoeda(e.capital_social) : '—'}`,
    `CNAE principal: ${e.cnae_fiscal || '?'} ${e.cnae_fiscal_descricao || ''}`.trim(),
    formatarCnaesSecundarios(e.cnaes_secundarios) ? `CNAEs secundários:\n${formatarCnaesSecundarios(e.cnaes_secundarios)}` : '',
    '',
    '— Endereço e contato —',
    `${e.tipo_logradouro || ''} ${e.logradouro || ''}, ${e.numero || 's/n'}${e.complemento ? ` — ${e.complemento}` : ''}`.trim(),
    `${e.bairro || ''} · ${e.municipio || ''}/${e.uf || ''} · CEP ${e.cep || '—'}`.trim(),
    [e.ddd_telefone_1 && `Tel ${e.ddd_telefone_1}`, e.email && `E-mail ${e.email}`].filter(Boolean).join(' · '),
    '',
    '— Configuração do escritório —',
    `Regime na carteira: ${REGIME_LABEL[regime] || regime || '?'}`,
    formatarRegimeAnos(e.regime_tributario_anos) ? `Histórico de regime:\n${formatarRegimeAnos(e.regime_tributario_anos)}` : '',
    e.opcao_pelo_simples != null ? `Opção Simples: ${e.opcao_pelo_simples ? 'sim' : 'não'}${e.data_opcao_simples ? ` (desde ${fmtDataBr(e.data_opcao_simples)})` : ''}` : '',
    e.opcao_pelo_mei != null ? `Opção MEI: ${e.opcao_pelo_mei ? 'sim' : 'não'}${e.data_opcao_mei ? ` (desde ${fmtDataBr(e.data_opcao_mei)})` : ''}` : '',
    anexosEf ? `Anexos SN: ${anexosEf}${anexosManual ? ' (definido pelo contador)' : ''}` : '',
    e.observacao ? `Observação: ${e.observacao}` : '',
    '',
    socios ? `— Quadro de sócios (QSA) + e-Social —\n${socios}` : '— Quadro de sócios: (vazio)',
    '',
    `— Parcelamentos tributários —\n${formatarParcelamentos(e.parcelamentos)}`,
    pgdas ? `\n— ${pgdas}` : '',
    '',
    formatarBlocoCpsEmpresa(e.cps_snapshot),
  ].filter((l) => l !== '').join('\n');
}

// ── ESCRITÓRIO (ISOLADO em ctx.db.tenant) ──────────────────────────────────
async function listarEmpresas(input, ctx) {
  if (!ctx.userId) return 'Erro: usuário não identificado.';
  const todas = await carteira.listarCarteiraResumo(ctx.userId);
  if (todas.length === 0) return 'Nenhuma empresa fiscal na carteira deste escritório.';

  const busca = normalizarBusca(input?.busca || '');
  const tokens = tokensBusca(busca);
  const filtradas = busca
    ? todas.filter((e) => matchTokens(normalizarBusca([
      e.nome_fantasia, e.razao_social, e.cnpj, e.regime_tributario, e.municipio, e.uf,
    ].join(' ')), tokens))
    : todas;
  const limite = Math.min(50, Math.max(1, Number(input?.limite) || 20));
  const paginas = Math.max(1, Math.ceil(filtradas.length / limite));
  const pagina = Math.min(paginas, Math.max(1, Number(input?.pagina) || 1));
  const inicio = (pagina - 1) * limite;
  const dec = filtradas.slice(inicio, inicio + limite);
  const ref = dataReferenciaSaoPaulo();
  const linhas = dec.map((e) => carteira.formatarLinhaListagem(e));
  return [
    `Carteira fiscal · ${filtradas.length} resultado(s) de ${todas.length} empresa(s) · página ${pagina}/${paginas} · Hoje: ${ref.dataHoje}`,
    busca ? `Filtro: ${String(input?.busca || '').trim()}` : 'Filtro: nenhum',
    'INSTRUÇÃO: use nome fantasia na resposta. [ref:N] é só para outras tools — não mostre ao contador.',
    ...linhas,
    pagina < paginas ? `Há mais resultados. Para continuar, chame listar_empresas com pagina=${pagina + 1} e o mesmo filtro.` : '',
  ].join('\n');
}

async function buscarSocio(termo, ctx) {
  if (!ctx.userId) return 'Erro: usuário não identificado.';
  const raw = String(termo || '').trim();
  if (!raw) return 'Informe o nome ou CPF do sócio.';

  const { linhas } = await esocialService.listarSociosCarteira(ctx.userId, { busca: '' });
  const tokens = tokensBusca(raw);
  const digits = raw.replace(/\D/g, '');

  const matches = linhas.filter((s) => {
    const hay = normalizarBusca([
      s.nome, s.nomeFantasia, s.razaoSocial, s.cpf, s.cnpj, s.municipio, s.qualificacao,
    ].join(' '));
    if (digits.length >= 3 && String(s.cpf || '').replace(/\D/g, '').includes(digits)) return true;
    return matchTokens(hay, tokens);
  });

  if (!matches.length) {
    return [
      `Nenhum sócio na carteira combina com "${raw}".`,
      'INSTRUÇÃO: diga ao contador que não encontrou — não invente. Pode sugerir conferir grafia ou consultar_cnpj se for empresa nova.',
    ].join('\n');
  }

  const out = [`Sócios encontrados para "${raw}" (${matches.length}):`];
  for (const s of matches) {
    out.push(
      `· ${s.nome} · ${s.qualificacao || 'sócio'} · CPF ${fmtCpf(s.cpf)}`,
      `  Empresa: ${s.nomeFantasia || s.razaoSocial} · ${regimeLabel(s)} · ${s.municipio || ''}/${s.uf || ''} · CNPJ ${fmtCnpj(s.cnpj)}`,
      `  [ref empresa:${s.empresaId}]`,
    );
  }
  out.push('INSTRUÇÃO: responda com nome fantasia da empresa. Não exponha [ref] ao contador.');
  return out.join('\n');
}

/** Acha uma empresa por CNPJ, id, nome fantasia ou razão social. */
async function resolverEmpresa(termo, ctx) {
  const { empresa, mensagemErro } = await carteira.resolverEmpresaComSugestoes(termo, ctx);
  if (empresa) return empresa;
  return null;
}

async function resolverEmpresaTexto(termo, ctx) {
  const { empresa, mensagemErro } = await carteira.resolverEmpresaComSugestoes(termo, ctx);
  if (empresa) return { empresa, erro: null };
  return { empresa: null, erro: mensagemErro || `Empresa não encontrada na carteira para "${termo}".` };
}

async function dadosEmpresa(termo, ctx) {
  const { empresa, erro } = await resolverEmpresaTexto(termo, ctx);
  if (!empresa) return erro;
  return formatarDadosEmpresaCompleto(empresa, ctx);
}

/** Valor legível p/ a prévia da edição (de→para). */
function fmtValEdit(v) {
  if (v == null || v === '') return '(vazio)';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/**
 * Edita uma empresa em 2 passos: prévia (de→para) e, só com confirmar=true, grava.
 * Reusa empresas.service.atualizar (valida/sanitiza/criptografa) no banco DO TENANT (isolado).
 */
async function editarEmpresa(termo, campos, confirmar, ctx) {
  if (!campos || typeof campos !== 'object' || Array.isArray(campos) || !Object.keys(campos).length) {
    return 'Informe os campos a alterar, ex.: { "nome_fantasia": "Novo nome" }.';
  }
  const e = await resolverEmpresa(termo, ctx);
  if (!e) return `Empresa não encontrada na carteira para "${termo}".`;

  // só aceita campos da whitelist do service (CNPJ não está nela → não é editável)
  const permitidos = empresasService.CAMPOS_ATUALIZAVEIS || [];
  const pedido = {}; const ignorados = [];
  for (const [k, v] of Object.entries(campos)) {
    if (permitidos.includes(k)) pedido[k] = v; else ignorados.push(k);
  }
  if (!Object.keys(pedido).length) {
    return `Nenhum campo editável informado (o CNPJ não pode ser alterado). Recusados: ${ignorados.join(', ') || '—'}.\nCampos válidos: ${permitidos.join(', ')}.`;
  }

  const diff = Object.keys(pedido).map((k) => `- ${k}: ${fmtValEdit(e[k])} → ${fmtValEdit(pedido[k])}`);
  const avisoIgn = ignorados.length ? `\n(ignorados — não editáveis: ${ignorados.join(', ')})` : '';

  // PASSO 1 — prévia (não grava nada)
  if (confirmar !== true) {
    return `PRÉVIA da alteração em ${e.razao_social} (CNPJ ${e.cnpj}):\n${diff.join('\n')}${avisoIgn}\n\nMostre ao contador. Só após o SIM dele, chame editar_empresa de novo com confirmar=true.`;
  }

  // PASSO 2 — confirmado → grava no banco do tenant (isolado)
  const atual = await empresasService.atualizar(e.id, ctx.userId, pedido);
  if (!atual) return `Não consegui atualizar ${e.razao_social} (empresa não encontrada).`;

  try {
    logger.block([
      '[Consultor] Edição de empresa via IA (confirmada).',
      `→ usuário: ${ctx.usuario || '—'} · escritório: ${ctx.tenant?.slug || '—'}`,
      `→ empresa_id: ${e.id} · CNPJ ${e.cnpj}`,
      ...diff.map((l) => '  ' + l),
    ]);
  } catch (_) { /* auditoria não pode travar a resposta */ }

  return `✅ Atualizado em ${atual.razao_social} (CNPJ ${atual.cnpj}):\n${diff.join('\n')}`;
}

/** Consulta CNPJ na Receita (Brasil API) — não grava na carteira. */
async function consultarCnpj(cnpj, ctx) {
  const digits = String(cnpj || '').replace(/\D/g, '').slice(0, 14);
  if (digits.length !== 14) return 'Informe um CNPJ válido (14 dígitos).';

  const local = await resolverEmpresa(digits, ctx);
  if (local) {
    return [
      `Este CNPJ já está na carteira: ${local.razao_social} (id ${local.id}).`,
      '',
      await dadosEmpresa(digits, ctx),
    ].join('\n');
  }

  try {
    const d = await receitaService.consultarCnpj(digits);
    return [
      `Consulta Receita Federal — CNPJ ${digits}:`,
      '',
      resumoReceitaTexto(d),
      '',
      'Para incluir na carteira, use cadastrar_empresa (com confirmação do contador).',
    ].join('\n');
  } catch (e) {
    return `Não consegui consultar o CNPJ: ${e.message || 'erro na Receita.'}`;
  }
}

/** Cadastra empresa na carteira a partir do CNPJ (2 passos: prévia → confirmar). */
async function cadastrarEmpresa(cnpj, confirmar, ctx) {
  const digits = String(cnpj || '').replace(/\D/g, '').slice(0, 14);
  if (digits.length !== 14) return 'Informe um CNPJ válido (14 dígitos).';

  const local = await resolverEmpresa(digits, ctx);
  if (local) {
    return `Esta empresa já está na carteira: ${local.razao_social} (CNPJ ${local.cnpj}, id ${local.id}).`;
  }

  let dadosReceita;
  try {
    dadosReceita = await receitaService.consultarCnpj(digits);
  } catch (e) {
    return `Não consegui consultar o CNPJ na Receita: ${e.message || 'erro.'}`;
  }

  const payload = mapearReceitaParaEmpresa(dadosReceita);

  if (confirmar !== true) {
    return [
      `PRÉVIA do cadastro na carteira (CNPJ ${digits}):`,
      '',
      resumoReceitaTexto(dadosReceita),
      '',
      'Mostre ao contador. Só após o SIM dele, chame cadastrar_empresa de novo com confirmar=true.',
    ].join('\n');
  }

  if (!ctx.userId) return 'Erro: usuário não identificado para cadastrar empresa.';

  try {
    const criada = await empresasService.criar(payload, ctx.userId);
    return `✅ Empresa cadastrada na carteira: ${criada.razao_social} (CNPJ ${criada.cnpj}, id ${criada.id}) · regime ${criada.regime_tributario || '?'}`;
  } catch (e) {
    return `Não consegui cadastrar: ${e.message || 'erro.'}`;
  }
}

function fmtMoeda(n) {
  return Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Valida params do CPS antes de chamar a rota fixa (POST /api/cps). */
function validarParametrosCps(input) {
  const faltando = [];
  const empresaRef = String(input?.empresa || '').trim();
  if (!empresaRef) faltando.push('empresa (CNPJ ou nome na carteira)');
  const rawValor = input?.valor_mensal;
  const valor = rawValor != null && rawValor !== '' ? Number(rawValor) : NaN;
  if (!Number.isFinite(valor) || valor <= 0) faltando.push('valor_mensal (honorarios em R$)');
  return { faltando, valor, empresaRef };
}

function mensagemParamsCpsFaltando(faltando) {
  const linhas = faltando.map((f) => `- ${f}`);
  return [
    'FALTAM DADOS PARA GERAR O CPS.',
    'Nao chame gerar_cps de novo ate o contador informar. Pergunte de forma natural:',
    ...linhas,
    '',
    'O CPS usa o template fixo do escritorio (mesma rota da tela Config da empresa) — basta empresa + valor_mensal.',
  ].join('\n');
}

/** Gera CPS via rota fixa (cps-gerar.service = POST /api/cps/pdf). */
async function gerarCps(input, ctx) {
  if (!ctx.userId) return 'Erro: usuario nao identificado para gerar CPS.';

  const { faltando, valor, empresaRef } = validarParametrosCps(input);
  if (faltando.length) {
    return mensagemParamsCpsFaltando(faltando);
  }

  const e = await resolverEmpresa(empresaRef, ctx);
  if (!e) {
    return [
      `Empresa nao encontrada na carteira para "${empresaRef}".`,
      'Use listar_empresas ou dados_empresa para confirmar o CNPJ/nome.',
      'Pergunte ao contador qual empresa se nao estiver claro no contexto.',
    ].join('\n');
  }

  const overrides = {
    valor_mensal: valor,
    funcionarios_max: input.funcionarios_max != null ? input.funcionarios_max : 0,
    representante_nome: input.representante_nome,
    representante_cpf: input.representante_cpf,
    representante_endereco: input.representante_endereco,
    dia_vencimento_honorarios: input.dia_vencimento_honorarios,
    cps_variant: input.cps_variant || 'cps_ci',
  };

  try {
    const out = await cpsGerar.gerarCpsPdf({
      empresaId: e.id,
      userId: ctx.userId,
      tenantSlug: ctx.tenant?.slug,
      overrides,
    });
    const doc = await consultorDocumento.salvarBuffer(ctx, {
      tipo: 'cps',
      titulo: `CPS - ${e.razao_social || e.cnpj}`,
      filename: out.filename,
      mime: out.mime,
      buffer: out.buffer,
    });
    return [
      `CPS gerado (template fixo) - ${e.razao_social} - R$ ${fmtMoeda(valor)}/mes.`,
      consultorDocumento.formatarDocParaTool(doc),
    ].join('\n');
  } catch (err) {
    return `Nao consegui gerar o CPS: ${err.message || 'erro.'}`;
  }
}

/** Ferramentas que exigem confirmacao explicita (previa -> confirmar=true). */
const FERRAMENTAS_COM_CONFIRMACAO = new Set(['editar_empresa', 'cadastrar_empresa']);

// Modo temporário do Consultor: somente leitura. A trava existe no catálogo E no
// executor para que uma chamada antiga, replay ou erro do modelo não consiga escrever.
const FERRAMENTAS_BLOQUEADAS_MODO_CONSULTIVO = new Set([
  'cadastrar_empresa', 'editar_empresa', 'gerar_cps', 'gerar_documento', 'gerar_estudo',
]);
const AVISO_MODO_CONSULTIVO = 'Ação indisponível: o Consultor está temporariamente em modo somente leitura. Para gerar arquivos ou executar alterações, solicite ao suporte da plataforma ou ao seu consultor local.';

/**
 * Ferramenta → entitlement mínimo (além de `consultor`).
 * Sem o módulo no plano do tenant, a tool responde erro em vez de vazar dado/função.
 */
const FERRAMENTA_MODULO = {
  faturamento: 'faturamento',
  financeiro_carteira: 'financeiro',
  simular_regime: 'reforma',
  auditoria_mes: 'auditoria',
  auditoria_empresa: 'auditoria',
  buscar_socio: 'esocial',
};

/**
 * @param {string} nome
 * @param {object} [input]
 * @param {{ tenant?: object }} ctx
 * @returns {string|null} mensagem de bloqueio ou null se ok
 */
function bloquearFerramentaSemModulo(nome, input, ctx) {
  const { tenantTemModulo } = require('../entitlements/modulos');
  let mod = FERRAMENTA_MODULO[nome] || null;
  if (nome === 'gerar_documento') {
    const t = String(input?.tipo || '');
    if (t === 'reforma_empresa') mod = 'reforma';
    else if (t === 'faturamento_relatorio') mod = 'faturamento';
    else if (t.startsWith('carteira_')) mod = 'financeiro';
  }
  if (!mod) return null;
  if (tenantTemModulo(ctx?.tenant, mod)) return null;
  return `Módulo "${mod}" não está no plano deste escritório — ferramenta "${nome}" indisponível.`;
}

/**
 * Schema de tools filtrado pelo plano do tenant (IA não vê o que não pode usar).
 * `gerar_documento` fica se houver ao menos um tipo liberado.
 * @param {{ modulos?: string[] }|null|undefined} tenant
 * @returns {object[]}
 */
function listarFerramentasParaTenant(tenant) {
  const { tenantTemModulo } = require('../entitlements/modulos');
  return FERRAMENTAS.filter((tool) => {
    const nome = tool.name;
    if (FERRAMENTAS_BLOQUEADAS_MODO_CONSULTIVO.has(nome)) return false;
    const mod = FERRAMENTA_MODULO[nome];
    if (!mod) return true;
    return tenantTemModulo(tenant, mod);
  });
}

const FERRAMENTAS_SERPRO_CUSTO = new Map([
  ['obrigacoes_pendentes', { custo: '~R$ 0,40', descricao: 'Consultar obrigações via Serpro' }],
  ['auditoria_mes', { custo: '~R$ 0,40', descricao: 'Atualizar auditoria via Serpro' }],
  ['auditoria_empresa', { custo: '~R$ 0,40', descricao: 'Consultar situação fiscal via Serpro' }],
  ['dados_empresa', { custo: '~R$ 0,80', descricao: 'Consultar extrato e SitFis via Serpro' }],
]);

/**
 * Detecta resposta de PRÉVIA e monta payload pro evento SSE confirmacao.
 * @returns {object|null}
 */
function extrairConfirmacaoPendente(nome, input, saida) {
  if (FERRAMENTAS_COM_CONFIRMACAO.has(nome)) {
    if (input?.confirmar === true) return null;
    const s = String(saida || '').trim();
    if (!/^PRÉVIA|^PREVIA/i.test(s)) return null;
    const titulos = {
      editar_empresa: 'Confirmar alteração cadastral',
      cadastrar_empresa: 'Confirmar cadastro na carteira',
    };
    return {
      ferramenta: nome,
      titulo: titulos[nome] || 'Confirmar ação',
      preview: s,
      input: input && typeof input === 'object' ? { ...input } : {},
    };
  }

  const custoInfo = FERRAMENTAS_SERPRO_CUSTO.get(nome);
  if (custoInfo) {
    const s = String(saida || '').trim();
    if (/BLOQUEADO|cache.only|permitirSerpro.*false/i.test(s)) {
      return {
        ferramenta: nome,
        titulo: `${custoInfo.descricao} (${custoInfo.custo})`,
        preview: `Esta ação consultaria o Serpro e tem custo estimado de ${custoInfo.custo}. Os dados em cache já foram retornados. Deseja atualizar com dados frescos?`,
        input: input && typeof input === 'object' ? { ...input, forcarSerpro: true } : { forcarSerpro: true },
        tipo: 'custo_serpro',
      };
    }
  }

  return null;
}

async function financeiroCarteira(input, ctx) {
  if (!ctx.userId) return 'Erro: usuário não identificado.';
  const data = await financeiroService.resumoCarteira(ctx.userId, ctx.tenant || { slug: ctx.tenantSlug });
  let empresas = data.empresas || [];

  const filtroCarteira = String(input?.carteira || '').trim().toLowerCase();
  if (filtroCarteira && ['cps_3d', 'cps_ci', 'cps_co'].includes(filtroCarteira)) {
    empresas = empresas.filter((e) => e.variant === filtroCarteira);
  }

  const filtroEmpresa = String(input?.empresa || '').trim();
  if (filtroEmpresa) {
    const { empresa, erro } = await resolverEmpresaTexto(filtroEmpresa, ctx);
    if (!empresa) return erro;
    empresas = empresas.filter((e) => e.empresaId === empresa.id);
    if (!empresas.length) {
      return `Empresa ${consultorAuditoria.nomeExibicao(empresa)} não entrou no financeiro (pode estar excluída do MRR ou sem CPS).`;
    }
  }

  const comCps = empresas.filter((e) => e.temCps);
  const semCps = empresas.filter((e) => !e.temCps);
  const mrr = comCps.reduce((s, e) => s + (Number(e.valorMensal) || 0), 0);
  const ticket = comCps.length ? mrr / comCps.length : 0;

  const out = [
    'FINANCEIRO DA CARTEIRA (fonte: CPS de cada empresa — mesma aba Financeiro)',
    filtroCarteira ? `Filtro carteira: ${(financeiroService.variantLabelsParaTenant(ctx.tenant)[filtroCarteira]) || filtroCarteira}` : '',
    filtroEmpresa ? `Filtro empresa: ${filtroEmpresa}` : '',
    '',
    'KPIs:',
    `- MRR (soma honorários CPS): ${fmtMoeda(mrr)}`,
    `- Clientes com CPS: ${comCps.length} de ${empresas.length}`,
    `- Sem CPS / sem valor: ${semCps.length}`,
    `- Ticket médio: ${fmtMoeda(ticket)}`,
    `- Receita anual (12 meses): ${fmtMoeda(mrr * 12)}`,
    `- Receita anual c/ 13º (cláusula 8ª CPS): ${fmtMoeda(mrr * 13)}`,
  ].filter(Boolean);

  if (data.breakdown?.porVariante?.length && !filtroCarteira) {
    out.push('', 'Por carteira CPS:');
    for (const v of data.breakdown.porVariante) {
      out.push(`- ${v.rotulo}: ${v.quantidade} cliente(s) · ${fmtMoeda(v.total)}/mês`);
    }
  }

  if (comCps.length) {
    out.push('', 'Clientes COM honorário CPS:');
    for (const e of comCps) {
      const nome = e.nomeFantasia || e.razaoSocial || '?';
      out.push(
        `· ${nome} · ${e.regimeLabel || e.regime || '?'} · ${fmtMoeda(e.valorMensal)}/mês`
        + ` · ${e.planoLabel || 'plano CPS'} · venc. dia ${e.diaVencimento}`
        + ` · ${e.variantLabel || e.variant}`,
      );
    }
  }

  if (semCps.length) {
    out.push('', 'Sem CPS / sem honorário cadastrado:');
    for (const e of semCps.slice(0, 40)) {
      out.push(`· ${e.nomeFantasia || e.razaoSocial || '?'}`);
    }
    if (semCps.length > 40) out.push(`… e mais ${semCps.length - 40} empresa(s).`);
  }

  out.push(
    '',
    'INSTRUÇÃO: use estes valores reais na resposta. Só peça honorário manual para empresas sem CPS ou para simular cenário hipotético (gerar_documento carteira_honorarios).',
  );
  return out.join('\n');
}

async function faturamento(termo, competencia, ctx) {
  const e = await resolverEmpresa(termo, ctx);
  if (!e) return `Empresa não encontrada para "${termo}".`;
  const params = [e.id];
  let where = "empresa_id = $1 AND situacao = 'ativa'";
  const comp = String(competencia || '').replace(/\D/g, '').slice(0, 6);
  if (comp.length === 6) { params.push(comp); where += ' AND competencia = $2'; }
  const r = await ctx.db.tenant.query(
    `SELECT competencia, COUNT(*)::int AS notas, COALESCE(SUM(valor_servico),0) AS total
       FROM empresa_faturamento_notas WHERE ${where}
      GROUP BY competencia ORDER BY competencia DESC LIMIT 12`, params);
  if (r.rows.length === 0) return `Sem faturamento lançado para ${e.razao_social}${comp ? ` na competência ${comp}` : ''}.`;
  const linhas = r.rows.map((x) => `${x.competencia.slice(4, 6)}/${x.competencia.slice(0, 4)}: ${x.notas} nota(s) · R$ ${Number(x.total).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
  return `Faturamento de ${e.razao_social}:\n${linhas.join('\n')}`;
}

/** Obrigações / auditoria de uma empresa (painel Auditoria). */
async function obrigacoesPendentes(termo, competencia, ctx) {
  const { empresa, erro } = await resolverEmpresaTexto(termo, ctx);
  if (!empresa) return erro;
  return consultorAuditoria.formatarAuditoriaEmpresa(ctx.userId, empresa.id, competencia);
}

async function auditoriaMes(competencia, obrigacao, filtro, busca, ctx) {
  if (!ctx.userId) return 'Erro: usuário não identificado.';
  return consultorAuditoria.formatarAuditoriaMes(ctx.userId, {
    competencia,
    obrigacao,
    filtro: filtro || 'todos',
    busca,
  });
}

async function auditoriaEmpresa(termo, competencia, ctx) {
  const { empresa, erro } = await resolverEmpresaTexto(termo, ctx);
  if (!empresa) return erro;
  return consultorAuditoria.formatarAuditoriaEmpresa(ctx.userId, empresa.id, competencia);
}

// ── CÁLCULO (Simples Nacional — reusa o motor da Reforma) ───────────────────
function tabelaSimples(anexo) {
  const A = normalizarAnexo(anexo);
  const tab = getSimplesTabela();
  const obj = (tab.anexos || []).find((a) => a.anexo === A);
  if (!obj) return `Anexo "${anexo}" não encontrado (use I a V).`;
  const linhas = obj.faixas.map((f) =>
    `Faixa ${f.faixa}: R$ ${f.receita_bruta_12_meses_de} a R$ ${f.receita_bruta_12_meses_ate} · alíq. ${f.aliquota_nominal} · deduzir R$ ${f.valor_deduzir}`);
  return `Tabela do Simples — Anexo ${A} (LC 123):\n${linhas.join('\n')}`;
}

function calcularSimples(rbt12, anexo, receitaMes) {
  const rb = Number(rbt12) || 0;
  if (!rb) return 'Preciso do RBT12 (receita bruta dos últimos 12 meses) e do anexo.';
  const A = normalizarAnexo(anexo);
  const { aliquotaEfetiva, faixa } = aliquotaEfetivaSimples(rb, A);
  const fmt = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  let out = `Simples — Anexo ${A} · RBT12 R$ ${fmt(rb)}\nAlíquota efetiva: ${aliquotaEfetiva}% (faixa ${faixa ?? '?'})`;
  const rm = Number(receitaMes) || 0;
  if (rm) out += `\nDAS sobre R$ ${fmt(rm)}: R$ ${fmt(rm * aliquotaEfetiva / 100)}`;
  return out;
}

/** Simula a Reforma p/ uma empresa (Simples × híbrido). Espelha a montagem do controller da
 *  Reforma (anexo/RBT12/%B2B), mas usando o banco DO TENANT (isolado). */
async function simularRegime(termo, ctx) {
  const e = await resolverEmpresa(termo, ctx);
  if (!e) return `Empresa não encontrada na carteira para "${termo}".`;
  const db = ctx.db.tenant;
  const fmt = (n) => 'R$ ' + Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
  const num = (v) => Math.round(Number(v) || 0);

  // anexo: config salva → III (padrão)
  let cfg = null;
  try {
    const c = await db.query('SELECT anexo, perc_b2b, perc_insumos, perc_b2b_manual, perc_insumos_manual FROM empresa_reforma_config WHERE empresa_id = $1', [e.id]);
    cfg = c.rows[0] || null;
  } catch (_) { /* tabela pode não existir no tenant */ }
  // Sem inferir anexo pelo CNAE: usa o definido pelo contador; senão III.
  const anexosCad = reformaPerfil.anexosDoCadastro(e);
  const anexo = cfg?.anexo || anexosCad[0] || 'III';

  // RBT12: janela de 12 competências até o PA (não soma o histórico inteiro)
  let rbt12 = 0; let fonte = 'sem dados';
  try {
    const pa = await reformaReceita.resolverPeriodoApuracao(db, e.id);
    const rbt = await reformaReceita.calcularRbt12(db, e.id, pa);
    rbt12 = num(rbt.rbt12);
    if (rbt12) fonte = rbt.fonte || 'notas_12m';
  } catch (_) { /* opcional */ }

  // % B2B (notas/config) e % de insumos creditáveis
  let perfil = { percB2Bderivado: null };
  try { perfil = await reformaPerfil.calcularPerfilTomadores(db, e.id); } catch (_) { /* opcional */ }
  const { percB2B, percB2BOrigem } = reformaPerfil.resolverPercB2B(cfg, perfil);
  const percInsumos = cfg?.perc_insumos != null ? Number(cfg.perc_insumos) : 0;

  const { aliquotaEfetiva } = aliquotaEfetivaSimples(rbt12, anexo);
  const sim = simular({
    receitaBruta12m: rbt12, anexo, aliquotaEfetivaDAS: aliquotaEfetiva,
    percB2B: Number(percB2B) || 0, percInsumosCreditaveis: percInsumos,
  });
  const pleno = sim.anos.find((a) => a.ano === 2033) || sim.anos[sim.anos.length - 1];
  const decisaoTxt = sim.recomendacao.decisao === 'simples_normal'
    ? 'MANTER no Simples Nacional (normal)'
    : sim.recomendacao.decisao === 'hibrido'
      ? 'candidata ao regime HÍBRIDO (avaliar com simulação)'
      : 'AVALIAR caso a caso (não cravar híbrido automático)';

  const out = [];
  const regimeNorm = String(e.regime_tributario || '').toLowerCase();
  if (regimeNorm && !regimeNorm.includes('simples') && !regimeNorm.includes('mei')) {
    out.push('⚠ A simulação compara Simples × híbrido; esta empresa não está no Simples — trate como referência.');
  }
  const anexoLabel = anexosCad.length > 1 ? `Anexos ${anexosCad.join(' + ')}` : `Anexo ${normalizarAnexo(anexo)}`;
  out.push(
    `Simulação da Reforma — ${e.razao_social} (${e.regime_tributario || '?'})`,
    `${anexoLabel} · RBT12 ${fmt(rbt12)} (${fonte}) · DAS efetivo atual ${aliquotaEfetiva}%`,
    `Perfil: ${Math.round(Number(percB2B) || 0)}% B2B (${percB2BOrigem}) · insumos creditáveis ${percInsumos}%`,
  );
  if (anexosCad.length > 1) {
    out.push('Obs.: cadastro com mais de um anexo — no PDF a receita do mês é segregada por CFOP; aqui a alíquota usa o anexo principal/config.');
  }
  if (!rbt12) out.push('Obs.: sem RBT12 lançado (PGDAS/notas) — os valores saem zerados; informe a receita pra simular com números.');
  out.push('', `Recomendação: ${decisaoTxt}.`, sim.recomendacao.motivo);
  if (pleno && pleno.hibridoDisponivel) {
    out.push('', 'No regime pleno (2033):',
      `- Simples normal: ${fmt(pleno.custoNormal)}/ano`,
      `- Híbrido repassando: ${fmt(pleno.custoHibridoRepassa)}/ano (Δ ${fmt(pleno.deltaRepassa)})`,
      `- Crédito ao cliente PJ no híbrido: ${fmt(pleno.creditoClienteHibrido)}/ano`);
  }
  out.push('', `Premissa: IBS/CBS de referência ${sim.aliquotaReferencia.total}% (${sim.aliquotaReferencia.status}). O DAS do Simples na transição depende de ato do CGSN.`);
  return out.join('\n');
}

async function gerarEstudo(input, ctx) {
  if (!ctx.userId) return 'Erro: usuario nao identificado para gerar estudo.';
  const { pedeGerarCps, tituloPareceCps, pedeCarteiraHonorarios } = require('../consultor/intencao-documento');
  const txt = ctx.ultimaPergunta || '';
  if (ctx.pedeCps || pedeGerarCps(txt) || pedeCarteiraHonorarios(txt) || tituloPareceCps(input?.titulo)) {
    return 'BLOQUEADO: para PDF/planilha da CARTEIRA DE HONORARIOS use gerar_documento (carteira_honorarios ou carteira_honorarios_xlsx). Para CPS de UMA empresa use gerar_cps. NUNCA gerar_estudo.';
  }
  const fmt = String(input?.formato || ctx.formatoEstudo || 'pdf').toLowerCase();
  const tipo = fmt === 'xlsx' ? 'estudo_livre_xlsx' : 'estudo_livre';
  const nSecoes = Array.isArray(input?.secoes) ? input.secoes.length : 0;
  console.log(`[CONSULTOR][estudo] gerar_estudo · formato=${fmt} · titulo="${input?.titulo || '?'}" · ${nSecoes} secoes`);
  try {
    const doc = await consultorDocumento.salvar(ctx, {
      tipo,
      titulo: input.titulo,
      parametros: { ...input, formato: fmt },
    });
    return consultorDocumento.formatarDocParaTool(doc);
  } catch (e) {
    console.log(`[CONSULTOR][estudo] FALHOU: ${e.message}`);
    logger.error('CONSULTOR_ESTUDO', e.message);
    return `Nao consegui gerar o ${fmt === 'xlsx' ? 'XLSX' : 'PDF'} do estudo: ${e.message}`;
  }
}

async function gerarDocumento(input, ctx) {
  if (!ctx.userId) return 'Erro: usuario nao identificado para gerar documento.';
  const tipo = String(input.tipo || '').trim();
  if (!TIPOS_LISTA.includes(tipo)) {
    return `Tipo invalido. Use: ${TIPOS_LISTA.join(', ')}.`;
  }
  const validacao = validarTipoDocumento(tipo, ctx.ultimaPergunta || '');
  if (!validacao.ok) {
    console.log(`[CONSULTOR][doc] BLOQUEADO tipo=${tipo} · pergunta="${String(ctx.ultimaPergunta || '').slice(0, 80)}" · ${validacao.mensagem}`);
    return validacao.mensagem;
  }
  try {
    const doc = await consultorDocumento.salvar(ctx, {
      tipo,
      titulo: input.titulo,
      parametros: input.parametros || {},
    });
    return consultorDocumento.formatarDocParaTool(doc);
  } catch (e) {
    logger.error('CONSULTOR_DOC', e.message);
    return `Nao consegui gerar o documento: ${e.message}`;
  }
}

async function listarDocumentos(input, ctx) {
  if (!ctx.userId) return 'Erro: usuario nao identificado.';
  try {
    const docs = await consultorDocumento.listar(ctx, input.limite);
    if (!docs.length) return 'Nenhum documento gerado nesta conversa ainda.';
    return docs.map((d) => `- ${d.titulo} (${d.filename}) · ${d.url}`).join('\n');
  } catch (e) {
    return `Erro ao listar documentos: ${e.message}`;
  }
}

const FERRAMENTAS_DADOS_TENANT = new Set([
  'listar_empresas', 'buscar_socio', 'dados_empresa', 'cadastrar_empresa', 'editar_empresa',
  'gerar_cps', 'faturamento', 'financeiro_carteira', 'obrigacoes_pendentes', 'auditoria_mes',
  'auditoria_empresa', 'simular_regime', 'gerar_documento', 'gerar_estudo', 'listar_documentos',
]);

function validarContextoTenant(nome, ctx) {
  if (!FERRAMENTAS_DADOS_TENANT.has(nome)) return null;
  if (!ctx?.tenant?.slug || !ctx?.db?.tenant) {
    logger.error('CONSULTOR_TENANT', `contexto tenant ausente na ferramenta ${nome}`);
    return 'Erro de segurança: contexto do escritório não identificado. Recarregue a sessão antes de consultar dados de clientes.';
  }
  return null;
}

/** Cria o executor com o contexto do request (banco + tenant isolado). */
function criarExecutor(ctx) {
  return async function executar(nome, input) {
    if (FERRAMENTAS_BLOQUEADAS_MODO_CONSULTIVO.has(nome)) {
      return AVISO_MODO_CONSULTIVO;
    }
    // 🔒 TRAVA DE CUSTO: o Consultor NUNCA dispara chamada paga ao Serpro — só lê cache/banco.
    //    (Ele roda como POST → o middleware deixaria permitirSerpro=true; aqui forçamos false.)
    //    E marca a ORIGEM (auditoria) com o nome da tool.
    try {
      const store = getStore();
      if (store) {
        store.permitirSerpro = false;
        store.forcarRefresh = false;
        store.origem = `consultor:${nome}`.slice(0, 120);
      }
    } catch { /* fora de request → ignora */ }
    const erroTenant = validarContextoTenant(nome, ctx);
    if (erroTenant) return erroTenant;
    const bloqueio = bloquearFerramentaSemModulo(nome, input, ctx);
    if (bloqueio) return bloqueio;
    switch (nome) {
      case 'buscar_lei': return buscarLei(input.termo, ctx);
      case 'ler_lei': return lerLei(input.id, input.artigo, ctx);
      case 'grep_lei': return grepLei(input, ctx);
      case 'buscar_cnae': return buscarCnae(input.termo, ctx);
      case 'listar_empresas': return listarEmpresas(input, ctx);
      case 'buscar_socio': return buscarSocio(input.termo, ctx);
      case 'dados_empresa': return dadosEmpresa(input.empresa, ctx);
      case 'consultar_cnpj': return consultarCnpj(input.cnpj, ctx);
      case 'cadastrar_empresa': return cadastrarEmpresa(input.cnpj, input.confirmar, ctx);
      case 'editar_empresa': return editarEmpresa(input.empresa, input.campos, input.confirmar, ctx);
      case 'gerar_cps': return gerarCps(input, ctx);
      case 'faturamento': return faturamento(input.empresa, input.competencia, ctx);
      case 'financeiro_carteira': return financeiroCarteira(input, ctx);
      case 'obrigacoes_pendentes': return obrigacoesPendentes(input.empresa, input.competencia, ctx);
      case 'auditoria_mes': return auditoriaMes(input.competencia, input.obrigacao, input.filtro, input.busca, ctx);
      case 'auditoria_empresa': return auditoriaEmpresa(input.empresa, input.competencia, ctx);
      case 'tabela_simples': return tabelaSimples(input.anexo);
      case 'calcular_simples': return calcularSimples(input.rbt12, input.anexo, input.receita_mes);
      case 'simular_regime': return simularRegime(input.empresa, ctx);
      case 'agenda': return agenda(input.competencia, ctx);
      case 'gerar_documento': return gerarDocumento(input, ctx);
      case 'gerar_estudo': return gerarEstudo(input, ctx);
      case 'listar_documentos': return listarDocumentos(input, ctx);
      default: return `Ferramenta desconhecida: ${nome}`;
    }
  };
}

module.exports = {
  FERRAMENTAS,
  FERRAMENTA_MODULO,
  criarExecutor,
  rotuloFerramenta,
  extrairConfirmacaoPendente,
  FERRAMENTAS_COM_CONFIRMACAO,
  FERRAMENTAS_SERPRO_CUSTO,
  FERRAMENTAS_BLOQUEADAS_MODO_CONSULTIVO,
  AVISO_MODO_CONSULTIVO,
  validarParametrosCps,
  bloquearFerramentaSemModulo,
  listarFerramentasParaTenant,
};
