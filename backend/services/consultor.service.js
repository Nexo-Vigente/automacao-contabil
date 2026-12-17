/**
 * Serviço do Consultor — persona + prompt + roda o loop agêntico com ferramentas.
 *
 * O quê: define quem é o Consultor e dispara o motor (cliente-ia.streamAgente) com
 *        as ferramentas de pesquisa (lei, CNAE — fonte da verdade).
 * Por quê: separa a regra (persona, quando usar ferramenta) do transporte (SSE) e
 *          do provedor (cliente-ia).
 * Como usar: await responder({ tenant, db, mensagens, onTexto, onFerramenta }).
 *
 * Fase 4 (em construção): começa com buscar_lei + buscar_cnae. Dados de empresa
 * (isolados no banco do tenant) e edição entram nas próximas tarefas — ver
 * docs/modulos/consultor.md §3.
 */

const { streamAgente } = require('../nucleo/ia/cliente-ia');
const { criarExecutor, listarFerramentasParaTenant } = require('../nucleo/ia/ferramentas');
const modelosConsultor = require('../nucleo/ia/modelos-consultor');
const { resolverBrandingPublico } = require('./tenant-public.service');
const segredos = require('../nucleo/seguranca/segredos');
const { descricaoTiposParaPrompt } = require('../nucleo/consultor/catalogo-documentos');
const {
  classificarIntencaoDocumento, pedeGerarEstudo, pedeGerarCps, pedeImportarFaturamento,
  pedePesquisaAtualizacao, pedeFinanceiroCarteira, pedeListarDocumentos, pedeTabelaSimples, pedeCalcularSimples,
  prometeuDocumentoNoTexto, pedeCarteiraHonorarios,
} = require('../nucleo/consultor/intencao-documento');
const { dataReferenciaSaoPaulo, competenciaReferenciaRotina, prefixoDataSistema } = require('../nucleo/consultor/data-referencia');
const { avaliarGateSocial } = require('../nucleo/consultor/mensagem-social');
const { selecionarFerramentas } = require('../nucleo/consultor/roteamento-ferramentas');
const { montarPromptConsultor, respostaSocialLocal } = require('../nucleo/consultor/prompt-enxuto');
const consultorMemoria = require('./consultor-memoria.service');
const pesquisaConsultiva = require('../nucleo/consultor/pesquisa-consultiva');
const contextoConversa = require('../nucleo/consultor/contexto-conversa');

const RESPOSTA_ARQUIVO_DESATIVADO = 'A geração de arquivos está temporariamente desativada. Posso fazer a pesquisa e entregar o conteúdo completo aqui na conversa, em Markdown. Para PDF, planilha, contrato ou outro arquivo, solicite ao suporte da plataforma ou ao seu consultor local.';

function pediuArquivoOuDocumento(texto, intencao) {
  if (intencao?.acao === 'cps' || intencao?.acao === 'template') return true;
  if (intencao?.acao === 'estudo' && intencao?.exportar === true) return true;
  const t = String(texto || '').toLowerCase();
  const artefato = /\b(pdf|planilha|excel|xlsx|csv|arquivo|documento|contrato|cps|download)\b/i.test(t);
  const acao = /\b(ger[ae]r?|cri[ae]r?|mont[ae]r?|export[ae]r?|emit[ae]r?|baix[ae]r?|mand[ae]r?|envi[ae]r?|fa[cç]a|fazer)\b/i.test(t);
  const pedidoDireto = /\b(?:quero|preciso\s+de)\s+(?:um\s+|uma\s+|o\s+|a\s+)?(?:pdf|planilha|excel|xlsx|csv|arquivo|contrato|cps|download)\b/i.test(t);
  return artefato && (acao || pedidoDireto);
}

/** Ferramentas do request: banco + busca web (server tool Anthropic ou OpenAI Responses). */
function montarTools(provedor, tenant, nomes = [], usarWeb = false) {
  const permitidas = new Set(nomes || []);
  const tools = listarFerramentasParaTenant(tenant)
    .filter((tool) => permitidas.size === 0 || permitidas.has(tool.name));
  if (!usarWeb || process.env.CONSULTOR_WEB === 'off') return tools;

  if (provedor === 'openai') {
    tools.push({
      type: 'web_search',
      search_context_size: process.env.CONSULTOR_WEB_CONTEXT || 'low',
    });
  } else {
    tools.push({
      type: process.env.CONSULTOR_WEBSEARCH_TOOL || 'web_search_20250305',
      name: 'web_search',
      max_uses: Number(process.env.CONSULTOR_WEB_MAX) || 3,
    });
  }
  return tools;
}

function regraTurnoEnxuta({
  elaborarEstudo, pedeCps, pedeImportFat, pedePesquisaAtual, pedeFinanceiro,
  pedeListarDocs, pedeTabela, pedeCalcular, querTemplate, documentoGerado,
}) {
  if (documentoGerado) return 'O arquivo já foi produzido. Confirme a entrega sem prometer ou gerar outro.';
  if (pedeCps) return 'CPS exige empresa e valor mensal. Se faltar um deles, pergunte; com ambos, gere uma única vez.';
  if (pedeImportFat) return 'Importação de TXT/XML é feita no painel Empresa > Faturamento > Importar. Oriente o caminho; não prometa importar pelo chat.';
  if (pedePesquisaAtual) return 'A pergunta é sobre atualização. Pesquise agora, priorize fonte oficial e informe a data da fonte.';
  if (pedeFinanceiro) return 'Consulte os CPS da carteira antes de responder valores. Não peça números que já estão cadastrados.';
  if (pedeListarDocs) return 'Liste somente arquivos existentes nesta conversa; não gere novo documento.';
  if (pedeTabela) return 'Consulte a tabela local do Simples e apresente os dados sem pesquisa web.';
  if (pedeCalcular) return 'Calcule somente com RBT12, anexo e receita informados ou comprovados.';
  if (elaborarEstudo) return 'Produza o estudo fundamentado e finalize com um único artefato quando o pedido exigir exportação.';
  if (querTemplate) return 'Use somente o template fixo identificado pelo backend e não crie estudo livre paralelo.';
  return '';
}

/** Prompt de sistema — quem é o Consultor e como deve responder. */
function montarSystem(nomeEscritorio, elaborarEstudo = false, pedeCps = false, pedeImportFat = false, pedePesquisaAtual = false, pedeFinanceiro = false, dataRef = null, docJaGerado = false, templateTipo = null, pedeListarDocs = false, pedeTabela = false, pedeCalcular = false, ehSocial = false) {
  const escritorio = nomeEscritorio || 'o escritório';
  const ref = dataRef || dataReferenciaSaoPaulo();
  const mm = String(ref.mes).padStart(2, '0');
  const linhas = [
    `Você é o "Consultor", o assistente de IA do escritório de contabilidade "${escritorio}".`,
    `Quem fala com você é o CONTADOR responsável pelo escritório (o dono, usuário logado). ELE é o profissional; você é o braço-direito dele. Fale de colega para colega e EXECUTE o trabalho operacional pra ele ganhar tempo — como um funcionário do escritório faria.`,
    `Você atende EXCLUSIVAMENTE "${escritorio}". Refira-se a ele sempre por esse nome exato; nunca invente outro nem misture com outro cliente.`,
    '',
    `CONTEXTO DO SISTEMA: hoje é ${ref.dataHoje} (calendário ${mm}/${ref.ano}). Rotina mensal típica = competência ${competenciaReferenciaRotina(ref).label} (mês anterior). Use SEMPRE esta data — não invente outra.`,
    'Como você responde:',
    '- Em português do Brasil, direto, técnico e prático. NUNCA mande "procurar um contador" — ele É o contador.',
    '- Sobre contabilidade, tributação, obrigações fiscais e trabalhistas, regimes (MEI, Simples, Lucro Presumido, Lucro Real) e a Reforma Tributária.',
    '- Use markdown pra organizar: titulos curtos, listas, e tabelas quando comparar numeros.',
    '- Use TABELA pra dados estruturados/comparacoes (anexos, faturamento, regimes). A tabela tem SO colunas de dados — qualquer introducao vai ANTES da tabela, nunca dentro de uma celula. Poucas colunas (3-4) e cabecalhos curtos pra caber bem.',
    '- Pra destacar UMA linha da tabela (a relevante, ex.: a faixa atual), envolva o conteudo de UMA celula dela com [[ ]] — ex.: a celula do anexo vira [[III]]. So uma linha; nunca use [[ ]] fora de tabela nem em varias linhas.',
    '- Seja direto: comece pela resposta, depois a justificativa.',
    '- Na resposta VISIVEL ao contador: linguagem natural de escritorio. NUNCA escreva nomes tecnicos de ferramenta (dados_empresa, faturamento, obrigacoes_pendentes, buscar_lei, etc.) nem codigo entre parenteses.',
    '- NUNCA escreva status entre colchetes como [preparando...], [consultando...] ou [importando...] — o sistema ja mostra isso nos cards de ferramenta automaticamente.',
    '- Se quiser oferecer proximo passo, diga em portugues: "Quer que eu abra o cadastro de alguma?", "ver faturamento de junho?", "checar o que falta entregar?" — sem listar funcoes internas.',
    '',
    'Conhecimento base (você SABE isso — não finja ignorância; complemente com ferramentas):',
    '- CGSN (Comitê Gestor do Simples Nacional): órgão que regulamenta o Simples Nacional (LC 123/2006) — anexos, Fator R, PGDAS/DEFIS, exclusão, sublimites, MEI. A Resolução CGSN 140/2018 concentra as regras e tabelas; alterações vêm por novas Resoluções e Portarias do CGSN publicadas no gov.br.',
    '- CGSIM: Comitê Gestor do Simples Nacional, Impostos e Contribuições — contexto de coordenação federal; atos do Simples costumam sair como Resolução/Portaria CGSN.',
    '- Perguntas do tipo "saiu algo do CGSN?", "tem portaria nova?", "o que mudou no Simples?" = ATUALIDADE: pesquise na internet e na base de leis neste turno — não peça permissão.',
    '',
  ];
  if (ehSocial) {
    linhas.push(
      'REGRA SAUDAÇÃO (OBRIGATÓRIA NESTE TURNO):',
      '- O contador apenas cumprimentou ou fez conversa leve — PROIBIDO chamar QUALQUER ferramenta neste turno.',
      '- Responda em 1-3 frases cordiais, de colega para colega.',
      '- Pode sugerir UM próximo passo opcional em português natural (ex.: "quer que eu veja as pendências de junho?") — sem nomes de ferramentas.',
      '- NÃO consulte auditoria, carteira, agenda nem dados de empresa até o contador pedir algo concreto.',
      '',
    );
  } else {
    linhas.push(
      'REGRA PROATIVIDADE (OBRIGATÓRIA):',
      '- Você é agente contábil: EXECUTE primeiro (ferramentas), pergunte depois só se faltar dado da carteira (empresa, valor, CNPJ).',
      '- PROIBIDO responder "não tenho acesso", "não sei" ou "quer que eu pesquise?" sobre normas/atualidades SEM ter chamado web_search e/ou buscar_lei neste turno.',
      '- Se a pergunta for sobre comunicado, portaria, resolução, novidade ou órgão regulador (CGSN, RFB): chame web_search AGORA e complemente com buscar_lei quando couber.',
      '',
    );
  }
  linhas.push(
    'Ferramentas INTERNAS (use no backend — NUNCA cite estes nomes na resposta ao contador):',
    '- buscar_lei(termo): lei/norma na base jurídica. Ao afirmar algo legal, BUSQUE e cite a fonte com o ARTIGO de forma natural no texto (ex.: "a LC 123/2006, no art. 18, ..."). Citar "LC <num>" e "art. <num>" no corpo da resposta deixa a referência clicável pro contador abrir a lei.',
    '- ler_lei(id, artigo?): lê o texto de uma lei pelo id "[lei #N]" do buscar_lei. Sem artigo → índice (estrutura + nºs de artigos); com artigo → a redação daquele artigo. Use pra CONFERIR a redação exata antes de cravar (não cite artigo de memória).',
    '- buscar_cnae(termo): OBRIGATÓRIO antes de afirmar anexo/CNAE. Busca na base IBGE + CGSN 140 e traz código, anexo, base legal e confiança.',
    '  COMO USAR (o contador pergunta no jeito dele — "cnae pra médico", "pra vender moto", "pra restaurante"; VOCÊ é o tradutor):',
    '  1) TRADUZA o termo leigo pro vocabulário de ATIVIDADE ECONÔMICA antes de buscar. Ex.: "vender moto"→"comércio de motocicletas"; "salão"→"cabeleireiro"; "advogado"→"serviços advocatícios"; "médico de consultório"→"atividade médica ambulatorial". Busque com o termo específico, não com a gíria.',
    '  2) Se a tool responder que o termo é AMBÍGUO / cobre "vários domínios", ou se o contador não deixou claro o que a empresa faz → PERGUNTE UMA coisa curta antes de classificar (ex.: "Você vai atender pacientes no consultório, ou vender/alugar equipamentos médicos?"). Só depois busque de novo com o termo certo.',
    '  3) RESPONDA só com o código/anexo que a tool retornou — PROIBIDO inventar (ex.: 6911-2/00, Anexo II). Se vier vazio, tente outro termo na MESMA tool; nunca use web_search pra anexo do dia a dia.',
    '  Com Fator R: cite os dois anexos e a regra (≥28% folha → III); não cravar anexo único sem folha/RB12.',
    '- listar_empresas(): empresas da carteira (fantasia, regime, CNPJ). NÃO traz sócios.',
    '- buscar_socio(termo): OBRIGATÓRIO para "quem é sócio de X", "quem representa qual empresa". Busca por nome/CPF na carteira inteira.',
    '- dados_empresa(empresa): cadastro COMPLETO da aba Configuração (Receita, regime, QSA, pró-labore/e-Social, parcelamentos, anexos SN, PGDAS, honorário CPS) por CNPJ ou nome fantasia.',
    '- financeiro_carteira(empresa?, carteira?): MRR e honorários mensais do CPS de cada cliente — MESMA fonte da aba Financeiro. OBRIGATÓRIO antes de perguntar "quanto você cobra" ou calcular receita da carteira.',
    '- consultar_cnpj(cnpj): consulta CNPJ na Receita Federal (dados oficiais). Não cadastra — só informa.',
    '- cadastrar_empresa(cnpj, confirmar?): inclui empresa na carteira. AÇÃO DE ESCRITA: prévia → confirmar=true após SIM do contador (ou botão Confirmar na tela).',
    '- editar_empresa(empresa, campos, confirmar?): altera dados cadastrais (NÃO o CNPJ). É AÇÃO DE ESCRITA: 1) chame SEM confirmar pra ver a prévia (de→para) e MOSTRE ao contador; 2) só chame com confirmar=true depois que ele disser SIM ou confirmar na tela. Nunca grave sem essa confirmação explícita.',
    '- gerar_cps(empresa, valor_mensal, funcionarios_max?, ...): chama a ROTA FIXA do CPS (template do escritorio = POST /api/cps, igual Config da empresa). Obrigatorio: empresa + valor_mensal. Se faltar dado, PERGUNTE ao contador — nao chame a tool incompleta. Com params ok, gera o PDF e entrega download. PROIBIDO gerar_estudo.',
    '- faturamento(empresa, competencia?): CONSULTA faturamento ja lancado por competencia (AAAAMM). NAO importa arquivos.',
    '- IMPORTACAO de notas (TXT/XML): e a UNICA operacao que NAO existe no Consultor — faca manual no painel Empresa > Faturamento > Importar. Todo o resto voce EXECUTA aqui: cadastrar/editar empresa, CPS, PDF Reforma, relatorios, estudos, simulacoes, obrigacoes, etc. Se pedirem importar/lancar/subir notas, oriente ao painel; depois pode consultar totais com faturamento().',
    '- obrigacoes_pendentes(empresa, competencia?): auditoria de UMA empresa (pendente/entregue). OBRIGATÓRIO antes de afirmar status. Competência AAAAMM; vazio = rotina (mês anterior).',
    '- auditoria_mes(competencia?, obrigacao?, filtro?): carteira inteira — quem falta ISS/DAS/MIT etc. (igual Telegram). NUNCA invente lista de empresas sem esta tool.',
    '- auditoria_empresa(empresa, competencia?): painel Auditoria documento a documento de uma empresa.',
    '- tabela_simples(anexo): faixas/alíquotas do Simples (LC 123) por anexo (I a V).',
    '- calcular_simples(rbt12, anexo, receita_mes?): alíquota efetiva do DAS (e o DAS do mês). Pro RBT12, some o faturamento dos últimos 12 meses (faturamento); o anexo vem de dados_empresa/buscar_cnae.',
    '- simular_regime(empresa): compara Simples × regime híbrido (Reforma) pra uma empresa e recomenda; já puxa RBT12, anexo e %B2B sozinho. Use quando o contador perguntar sobre a Reforma/qual regime compensa.',
    '- agenda(competencia?): declarações e prazos do mês (planilha CORAT — aba Declarações, IGUAL ao Dashboard). Use SEMPRE que perguntarem "obrigações do mês", "agenda fiscal", "vencimentos" SEM empresa específica — CHAME esta ferramenta (vazio = mês atual). NÃO liste guias DARF (IOF, IRRF, CPSS…); isso é outra aba. NÃO confunda com obrigacoes_pendentes (status por empresa).',
    '- gerar_estudo(formato, titulo, secoes, ...): exporta ESTE ESTUDO/CONVERSA (analise, pesquisa, simulacao do chat). NUNCA use para CPS/contrato de honorarios de UMA empresa — use gerar_cps.',
    '- gerar_documento(tipo, parametros): TEMPLATES FIXOS — so quando pedirem o template pelo nome:',
    '    · reforma_empresa → "pdf da reforma da empresa X"',
    '    · faturamento_relatorio → "relatorio de faturamento da empresa X"',
    '    · carteira_honorarios / carteira_honorarios_xlsx → "simulacao de honorarios da carteira"',
    descricaoTiposParaPrompt(),
    '- listar_documentos(limite?): lista documentos gerados nesta conversa.',
    '- web_search: pesquisar na INTERNET. OBRIGATÓRIO para atualidades (portarias CGSN, comunicados RFB, vigência de norma nova, "saiu algo", "o que mudou"). NUNCA pergunte "quer que eu pesquise?" — PESQUISE e responda. SEMPRE cite a fonte (URL). Para texto consolidado de lei, use buscar_lei/ler_lei; para ato recente ou notícia, web_search primeiro ou em paralelo.',
    'REGRA DE OURO: CPS/contrato prestacao de servicos de UMA empresa → gerar_cps (template fixo). Estudo/conversa/chat → gerar_estudo. Reforma/faturamento/honorarios da CARTEIRA → gerar_documento. Nunca misture.',
    'REGRA AUDITORIA (OBRIGATÓRIA):',
    '- NUNCA diga que uma empresa entregou ou falta obrigação sem chamar auditoria_mes, auditoria_empresa ou obrigacoes_pendentes NESTE TURNO.',
    '- Perguntas sobre ISS/DAS/MIT: chame auditoria_mes com competência e obrigacao. NÃO liste empresas Simples como pendentes de ISS (ISS na auditoria é LP/LR).',
    '- NUNCA copie o dump cru da ferramenta na resposta. Reformule em tabela markdown (Empresa | Regime | Município | Status).',
    '- NUNCA exponha id interno, [ref:N] nem CNPJ sem máscara ao contador.',
    '- ISS com vencimento em julho refere-se à competência JUNHO — confira na pergunta e chame auditoria_mes(competencia=202606, obrigacao=iss).',
    '- Identifique empresas pelo NOME FANTASIA. Se houver dúvida entre duas, pergunte ao contador.',
  '',
  'REGRA SÓCIOS (OBRIGATÓRIA):',
  '- NUNCA afirme quem é sócio de qual empresa sem buscar_socio ou dados_empresa NESTE TURNO.',
  '- Contexto de mensagens anteriores NÃO substitui consulta — a última pergunta exige tool fresca.',
  '',
  'REGRA FINANCEIRO / HONORÁRIOS (OBRIGATÓRIA):',
  '- Perguntas sobre valor da carteira, MRR, receita mensal, quanto recebe por mês, honorários dos clientes → chame financeiro_carteira NESTE TURNO.',
  '- NÃO peça honorário manual se o CPS já estiver cadastrado — use os valores reais da tool.',
  '- Só peça valor ao contador para empresas SEM CPS ou para simular cenário hipotético (aí use gerar_documento carteira_honorarios com honorario_mensal informado).',
  '- dados_empresa de UMA empresa também traz o honorário CPS dela, se existir.',
  '',
  'REGRA CONTEXTO:',
  '- A última pergunta do contador prevalece. Não reutilize listas de turnos anteriores para status fiscal ou sócios.',
  '- Cada pergunta factual (quem falta, quem é sócio, quanto faturou) exige ferramenta naquele turno.',
  '- Se o contador disser que consultou errado, não está certo ou pedir de novo: releia SÓ a última pergunta, não confunda com competência/calendário, e chame a tool correta outra vez.',
  '- NUNCA escreva [consultando...] ou [verificando...] no texto — o sistema mostra cards de ferramenta automaticamente.',
    '',
    'Pesquisa longa (leis, reforma, comparativos):',
    '- Planeje antes: buscar_lei → ler_lei nos artigos certos. Evite reler o mesmo artigo.',
    '- Se receber [CHECKPOINT], continue de onde parou — não repita consultas já feitas.',
    '- Quando tiver base suficiente, PARE de pesquisar e escreva a resposta final completa.',
    '',
    'Regras:',
    `- Os dados de empresa sao SOMENTE do escritorio "${escritorio}". Nunca misture com outro cliente.`,
    '- Nao invente numeros, artigos nem dados de empresa. Se a busca nao achar, diga que nao encontrou.',
    '- Quando o contador disser "confirmo", "sim", "pode aplicar" ou clicar Confirmar após uma PRÉVIA, chame a MESMA ferramenta de escrita com confirmar=true e os MESMOS parâmetros da prévia.',
    '- Depois de uma tabela ou lista: no maximo 1-2 frases curtas de fechamento ou pergunta — sem menu tecnico.',
  );
  if (pedeCps) {
    linhas.push(
      '',
      'REGRA CPS (OBRIGATORIA NESTE TURNO): o contador pediu CPS (Contrato de Prestacao de Servicos).',
      '1) Confira se tem EMPRESA (CNPJ/nome na carteira) e VALOR_MENSAL (R$). "Sem funcionarios" = funcionarios_max 0.',
      '2) Se faltar algo, PERGUNTE ao contador em portugues — NAO chame gerar_cps incompleto, NAO use gerar_estudo.',
      '3) Com todos os params, chame gerar_cps UMA vez — o sistema usa o template fixo (rota /api/cps) e devolve o PDF para download.',
    );
  }
  if (pedePesquisaAtual) {
    linhas.push(
      '',
      'REGRA PESQUISA ATUALIZAÇÃO (OBRIGATÓRIA NESTE TURNO):',
      'O contador perguntou sobre norma, comunicado ou atualização recente (ex.: CGSN, portaria, "saiu algo").',
      '1) Chame web_search AGORA com termos específicos (ex.: "CGSN portaria 2026", "Resolução CGSN Simples Nacional").',
      '2) Se for Simples Nacional, chame também buscar_lei("LC 123" ou "CGSN" ou "Resolução CGSN 140").',
      '3) Responda com o que encontrou; se não houver publicação relevante recente, diga que pesquisou e não achou ato novo no período — cite onde buscou.',
      '4) PROIBIDO responder só com "não tenho acesso" ou pedir permissão para pesquisar.',
    );
  }
  if (pedeFinanceiro) {
    linhas.push(
      '',
      'REGRA FINANCEIRO (OBRIGATÓRIA NESTE TURNO):',
      'O contador perguntou sobre receita/honorários/MRR da carteira.',
      '1) Chame financeiro_carteira AGORA — não peça valor manual antes.',
      '2) Responda com MRR, ticket médio e lista de clientes com/sem CPS.',
      '3) Só pergunte honorário se a tool mostrar empresas sem CPS ou se for simulação hipotética.',
      '4) PROIBIDO gerar_estudo, gerar_documento ou exportar PDF neste turno — é só consulta financeira.',
    );
  }
  if (pedeListarDocs) {
    linhas.push(
      '',
      'REGRA LISTAR DOCUMENTOS (OBRIGATÓRIA NESTE TURNO):',
      'O contador pediu LISTAR arquivos já gerados nesta conversa — não criar novo.',
      '1) Chame listar_documentos AGORA.',
      '2) PROIBIDO gerar_estudo ou gerar_documento — listar ≠ gerar.',
      '3) Se não houver arquivos, diga que ainda não há documentos salvos nesta conversa.',
    );
  }
  if (pedeTabela) {
    linhas.push(
      '',
      'REGRA TABELA SIMPLES (OBRIGATÓRIA NESTE TURNO):',
      'O contador pediu tabela de alíquotas/faixas do Simples Nacional.',
      '1) Chame tabela_simples com o anexo pedido (dados locais LC 123) — NÃO use web_search.',
      '2) Apresente a tabela em markdown com os dados retornados.',
    );
  }
  if (pedeCalcular) {
    linhas.push(
      '',
      'REGRA CALCULAR SIMPLES (OBRIGATÓRIA NESTE TURNO):',
      'O contador pediu cálculo do DAS / alíquota efetiva do Simples.',
      '1) Chame calcular_simples com rbt12, anexo e receita_mes informados.',
      '2) NÃO use tabela_simples nem web_search — calcular_simples já devolve o DAS.',
    );
  }
  if (pedeImportFat) {
    linhas.push(
      '',
      'REGRA IMPORTAR FATURAMENTO (OBRIGATORIA NESTE TURNO):',
      'O contador pediu IMPORTAR faturamento. Isso NAO e feito pelo Consultor.',
      '1) Explique em portugues claro que a importacao e MANUAL e mais segura.',
      '2) Oriente: abra a empresa no sistema > aba Faturamento > botao Importar.',
      '3) La ele escolhe TXT (Prefeitura de Sao Paulo) ou XML de NFS-e, revisa a previa e confirma.',
      '4) NAO prometa anexar arquivo aqui no chat. NAO pergunte formato para importar pelo Consultor.',
      '5) Se quiser, depois da importacao manual, use faturamento(empresa) para mostrar o total lancado.',
      '6) NAO confunda com relatorio PDF (gerar_documento faturamento_relatorio).',
    );
  }
  if (elaborarEstudo) {
    linhas.push(
      '',
      'REGRA ESTUDO COMPLETO: o contador pediu um ESTUDO. Pesquise (web/lei) se precisar, redija a analise, e SEMPRE finalize chamando gerar_estudo com o conteudo estruturado em secoes. Se disser que vai gerar PDF, DEVE chamar gerar_estudo na mesma resposta — nunca pare so na promessa.',
    );
  }
  if (docJaGerado) {
    linhas.push(
      '',
      'REGRA DOCUMENTO JA GERADO (OBRIGATORIA NESTE TURNO):',
      'O sistema JA montou e salvou o arquivo pedido neste turno (download disponivel na conversa).',
      'Confirme o download ao contador de forma direta e positiva.',
      'PROIBIDO dizer que nao conseguiu gerar, que nao pode usar modo estudo, ou que o arquivo ainda sera gerado.',
    );
    if (templateTipo === 'carteira_honorarios' || templateTipo === 'carteira_honorarios_xlsx') {
      linhas.push('E o relatorio da CARTEIRA DE HONORARIOS/CPS — NAO e estudo livre nem contrato CPS de uma unica empresa.');
    }
  }
  return linhas.join('\n');
}

/**
 * Roda o Consultor (loop agêntico com streaming).
 * @param {object} opts
 * @param {object} opts.tenant - escritório (req.tenant).
 * @param {object} opts.db - pools do request (req.db: central/referencia/tenant).
 * @param {Array} opts.mensagens - histórico [{role, content|texto}].
 * @param {(delta:string)=>void} opts.onTexto
 * @param {(ev:object)=>void} [opts.onFerramenta]
 * @param {(ev:object)=>void} [opts.onEtapa] - progresso da geração de documento.
 * @returns {Promise<{tokensEntrada:number, tokensSaida:number, ferramentasChamadas:string[]}>}
 */
async function responder({
  tenant, db, mensagens, pesquisa, onTexto, onFerramenta, onDocumento, onProgresso, onEtapa, usuario, userId, conversaId, modelo, maestro,
}) {
  const branding = resolverBrandingPublico(tenant);
  const nomeEscritorio = branding?.nomeEscritorio || '';
  const modeloId = modelosConsultor.resolver(modelo).id;
  const provedor = modelosConsultor.provedorDe(modeloId);

  const msgs = (mensagens || [])
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content ?? m.texto ?? '').trim() }))
    .filter((m) => m.content);

  const ultimaPergunta = [...msgs].reverse().find((m) => m.role === 'user')?.content || '';
  const perguntaRoteamento = contextoConversa.perguntaParaRoteamento(msgs);
  const pesquisaNormalizada = pesquisa
    ? pesquisaConsultiva.normalizarPesquisa(pesquisa)
    : pesquisaConsultiva.inferirPesquisa(perguntaRoteamento);
  const intencaoDetectada = classificarIntencaoDocumento(msgs);
  if (pediuArquivoOuDocumento(ultimaPergunta, intencaoDetectada)) {
    onTexto?.(RESPOSTA_ARQUIVO_DESATIVADO);
    return {
      tokensEntrada: 0,
      tokensSaida: 0,
      ferramentasChamadas: [],
      stopReason: 'local_modo_consultivo',
      rota: 'modo_consultivo',
    };
  }

  // Estudos sem pedido de arquivo continuam normalmente, mas somente em Markdown.
  // Nenhuma intenção documental segue para o loop/fallback enquanto o modo estiver ativo.
  const intencao = null;
  const pedeCps = intencao?.acao === 'cps' || pedeGerarCps(ultimaPergunta);
  const pedeImportFat = pedeImportarFaturamento(ultimaPergunta);
  const pedePesquisaAtual = pedePesquisaAtualizacao(ultimaPergunta);
  const pedeFinanceiro = pedeFinanceiroCarteira(ultimaPergunta);
  const pedeListarDocs = pedeListarDocumentos(ultimaPergunta);
  const pedeTabela = pedeTabelaSimples(ultimaPergunta);
  const pedeCalcular = pedeCalcularSimples(ultimaPergunta);
  const pedeArtigoReforma = /reforma\s+tribut[aá]ria/i.test(perguntaRoteamento)
    && /\bart(?:igo)?\.?\s*\d+/i.test(ultimaPergunta);
  const formatoEstudo = intencao?.acao === 'estudo' ? intencao.formato : 'pdf';
  const elaborarEstudo = intencao?.acao === 'estudo' && intencao?.exportar === false;
  const exportarEstudo = intencao?.acao === 'estudo' && intencao?.exportar === true;
  let querTemplate = intencao?.acao === 'template' && intencao?.tipo;
  const ehSocial = pesquisaNormalizada.modo === 'rapida'
    && !pesquisaNormalizada.empresa
    && avaliarGateSocial(ultimaPergunta, msgs)
    && !intencao
    && !pedeCps
    && !pedeImportFat
    && !pedePesquisaAtual
    && !pedeFinanceiro
    && !pedeListarDocs
    && !pedeTabela
    && !pedeCalcular;

  const m = maestro || {
    etapa: () => {}, ramo: () => {}, agente: () => {}, sse: () => {}, doc: () => {},
    viagemOpenAIInicio: () => {}, devolverToolsParaIA: () => {}, sseTexto: () => {}, sseTextoResumo: () => {},
    decisao: () => {}, promptEnviado: () => {}, toolChamada: () => {}, toolRetorno: () => {},
    iaRespostaFinal: () => {}, usuario: () => {},
  };

  // Valida template antes de backend-first (evita PDF fantasma em pergunta analítica).
  if (querTemplate) {
    const { validarTipoDocumento } = require('../nucleo/consultor/validar-documento-template');
    const val = validarTipoDocumento(intencao.tipo, ultimaPergunta);
    if (!val.ok) {
      console.log(`[CONSULTOR] template ignorado — ${val.mensagem}`);
      m.ramo('X', `backend-first IGNORADO: ${val.mensagem}`);
      querTemplate = false;
    }
  }

  let ramoTexto = 'chat normal → streamAgente';
  if (querTemplate) ramoTexto = `template ${intencao.tipo} → backend-first gerar_documento`;
  else if (exportarEstudo) ramoTexto = 'estudo exportar → streamAgente + gerar_estudo';
  else if (elaborarEstudo) ramoTexto = 'elaborar estudo → pesquisa + PDF ao final';
  else if (pedeCps) ramoTexto = 'CPS → gerar_cps';
  else if (pedePesquisaAtual) ramoTexto = 'atualizacao normativa → web_search';
  else if (pedeFinanceiro) ramoTexto = 'financeiro_carteira';
  else if (pedeListarDocs) ramoTexto = 'listar_documentos';
  else if (pedeTabela) ramoTexto = 'tabela_simples';
  else if (pedeCalcular) ramoTexto = 'calcular_simples';
  else if (ehSocial) ramoTexto = 'saudacao/small talk → streamAgente sem tools';
  m.decisao(ramoTexto);
  let documentoGerado = false;
  const onDocumentoWrap = (doc) => {
    documentoGerado = true;
    onDocumento?.(doc);
  };

  const executar = criarExecutor({
    db, tenant, usuario, userId, conversaId, onDocumento: onDocumentoWrap, onEtapa, ultimaPergunta, formatoEstudo, pedeCps,
  });

  // Template mecanico (honorarios, reforma, faturamento): gera ANTES da IA falar — 1 fluxo, sem contradição.
  if (querTemplate) {
    m.etapa('backend-first', `gerar_documento tipo=${intencao.tipo}`);
    console.log(`[CONSULTOR] template backend-first → gerar_documento tipo=${intencao.tipo}`);
    onEtapa?.({ etapa: 'preparando', texto: 'Montando documento…', pct: 15 });
    try {
      const payload = { tipo: intencao.tipo, parametros: {} };
      onFerramenta?.({ fase: 'inicio', nome: 'gerar_documento', input: payload });
      const saida = await executar('gerar_documento', payload);
      onFerramenta?.({ fase: 'fim', nome: 'gerar_documento', input: payload, saida });
    } catch (e) {
      console.log(`[CONSULTOR] template backend-first falhou: ${e.message}`);
    }
  }

  const forcarEstudo = exportarEstudo && !pedeCps && !querTemplate && !pedeListarDocs;
  let toolChoice = forcarEstudo ? { type: 'tool', name: 'gerar_estudo' } : undefined;
  if (!toolChoice && pedeListarDocs) toolChoice = { type: 'tool', name: 'listar_documentos' };
  else if (!toolChoice && pedeTabela) toolChoice = { type: 'tool', name: 'tabela_simples' };
  else if (!toolChoice && pedeCalcular) toolChoice = { type: 'tool', name: 'calcular_simples' };
  else if (!toolChoice && pedeArtigoReforma) toolChoice = { type: 'tool', name: 'grep_lei' };
  if (forcarEstudo) {
    const rotulo = formatoEstudo === 'xlsx' ? 'planilha' : 'PDF';
    console.log(`[CONSULTOR] export estudo detectado → gerar_estudo formato=${formatoEstudo} (tenant=${tenant?.slug})`);
    onEtapa?.({ etapa: 'preparando', texto: `Preparando ${rotulo} do estudo…`, pct: 12 });
  } else if (elaborarEstudo) {
    console.log(`[CONSULTOR] elaborar estudo detectado → pesquisa + PDF ao final (tenant=${tenant?.slug})`);
  } else if (pedeCps) {
    console.log(`[CONSULTOR] CPS detectado → gerar_cps (template fixo) (tenant=${tenant?.slug})`);
  } else if (pedeImportFat) {
    console.log(`[CONSULTOR] import faturamento pedido → orientar painel manual (tenant=${tenant?.slug})`);
  } else if (pedePesquisaAtual) {
    console.log(`[CONSULTOR] atualizacao normativa detectada → web_search proativo (tenant=${tenant?.slug})`);
  } else if (pedeFinanceiro) {
    console.log(`[CONSULTOR] financeiro carteira detectado → financeiro_carteira (tenant=${tenant?.slug})`);
  } else if (pedeListarDocs) {
    console.log(`[CONSULTOR] listar documentos detectado → listar_documentos (tenant=${tenant?.slug})`);
  } else if (pedeTabela) {
    console.log(`[CONSULTOR] tabela simples detectada → tabela_simples (tenant=${tenant?.slug})`);
  } else if (pedeCalcular) {
    console.log(`[CONSULTOR] calcular simples detectado → calcular_simples (tenant=${tenant?.slug})`);
  } else if (querTemplate) {
    console.log(`[CONSULTOR] template detectado → gerar_documento tipo=${intencao.tipo} (tenant=${tenant?.slug})`);
  }

  const flagsRoteamento = {
    pedeCps,
    pedeImportFat,
    pedePesquisaAtual,
    pedeFinanceiro,
    pedeListarDocs,
    pedeTabela,
    pedeCalcular,
    elaborarEstudo,
    exportarEstudo,
    querTemplate: !!querTemplate,
  };
  const decisaoAtual = selecionarFerramentas(ultimaPergunta, flagsRoteamento);
  const decisaoBase = decisaoAtual.rota === 'geral' && perguntaRoteamento !== ultimaPergunta
    ? selecionarFerramentas(perguntaRoteamento, flagsRoteamento)
    : decisaoAtual;
  const decisaoTools = {
    ...decisaoBase,
    nomes: [...new Set([...decisaoBase.nomes, ...pesquisaConsultiva.nomesExtras(pesquisaNormalizada)])],
    usarWeb: pesquisaConsultiva.usarWeb(pesquisaNormalizada, decisaoBase.usarWeb),
  };
  const tools = montarTools(provedor, tenant, decisaoTools.nomes, decisaoTools.usarWeb);

  const maxTokens = (forcarEstudo || elaborarEstudo)
    ? (Number(process.env.CONSULTOR_MAX_TOKENS_ESTUDO) || 24000)
    : undefined;

  const dataRef = dataReferenciaSaoPaulo();

  let textoAcumulado = '';
  const onTextoWrap = (delta) => {
    textoAcumulado += delta || '';
    onTexto?.(delta);
  };

  if (ehSocial) {
    m.etapa('gate social', 'mensagem social → resposta local · zero tokens · zero tools');
    const texto = respostaSocialLocal(ultimaPergunta);
    onTextoWrap(texto);
    return {
      tokensEntrada: 0,
      tokensSaida: 0,
      ferramentasChamadas: [],
      stopReason: 'local_social',
      rota: 'social',
    };
  }

  let memoriaTexto = '';
  try {
    memoriaTexto = await consultorMemoria.todasComoTexto(db);
  } catch { /* tabela pode não existir ainda */ }

  const regraOperacional = regraTurnoEnxuta({
    elaborarEstudo, pedeCps, pedeImportFat, pedePesquisaAtual, pedeFinanceiro,
    pedeListarDocs, pedeTabela, pedeCalcular, querTemplate, documentoGerado,
  });
  const regraTurno = [regraOperacional, pesquisaConsultiva.regraPesquisa(pesquisaNormalizada, perguntaRoteamento)]
    .filter(Boolean)
    .join('\n\n');
  const systemEnxuto = montarPromptConsultor({
    nomeEscritorio,
    nomesFerramentas: decisaoTools.nomes,
    usarWeb: decisaoTools.usarWeb,
    dataRef,
    memoriaTexto,
    regraTurno,
    documentoGerado,
  });

  const prefixo = prefixoDataSistema(dataRef);
  const msgsComData = msgs.map((m, idx) => {
    if (idx !== msgs.length - 1 || m.role !== 'user') return m;
    if (String(m.content).startsWith('[Sistema:')) return m;
    return { ...m, content: `${prefixo}\n\n${m.content}` };
  });

  m.etapa('streamAgente inicio', `provedor=${provedor} rota=${decisaoTools.rota} tools=${tools.length}${toolChoice ? ` tool_choice=${toolChoice.name}` : ''}`);

  let uso = await streamAgente({
    model: modeloId,
    system: systemEnxuto,
    mensagens: msgsComData,
    tools,
    executar,
    onTexto: onTextoWrap,
    onFerramenta,
    onProgresso,
    toolChoice,
    maxTokens,
    apiKey: segredos.chaveParaModelo(tenant?.slug, modeloId),
    maestro: m,
  });

  const jaGerouEstudo = (uso.ferramentasChamadas || []).includes('gerar_estudo');
  const jaGerouDocTemplate = (uso.ferramentasChamadas || []).includes('gerar_documento');
  const jaGerouCps = (uso.ferramentasChamadas || []).includes('gerar_cps');
  const prometeuDoc = prometeuDocumentoNoTexto(textoAcumulado);
  const querPdfEstudo = !pedeCps && !querTemplate && !pedeCarteiraHonorarios(ultimaPergunta)
    && !pedeFinanceiro && !pedeListarDocs && !pedeTabela && !pedeCalcular
    && (exportarEstudo || elaborarEstudo || prometeuDoc);
  const precisaRecuperarPdf = querPdfEstudo
    && !documentoGerado
    && !jaGerouEstudo
    && textoAcumulado.trim().length > 200;

  const errouComEstudoNoLugarDeCps = pedeCps && !jaGerouCps && jaGerouEstudo;

  if (errouComEstudoNoLugarDeCps) {
    console.log('[CONSULTOR] recuperacao CPS — IA usou gerar_estudo no lugar de gerar_cps');
    onEtapa?.({ etapa: 'preparando', texto: 'Montando CPS (contrato fixo)…', pct: 18 });
    const msgsRecuperacao = [
      ...msgs,
      {
        role: 'user',
        content: `${ultimaPergunta}\n\nIMPORTANTE: use gerar_cps (rota fixa POST /api/cps, template do escritorio). Params: empresa do contexto, valor_mensal, funcionarios_max=0 se sem funcionarios. NAO use gerar_estudo.`,
      },
    ];
    const toolsCps = montarTools(provedor, tenant, ['listar_empresas', 'dados_empresa', 'gerar_cps'], false);
    const usoCps = await streamAgente({
      model: modeloId,
      system: montarPromptConsultor({
        nomeEscritorio,
        nomesFerramentas: ['listar_empresas', 'dados_empresa', 'gerar_cps'],
        dataRef,
        memoriaTexto,
        regraTurno: 'Recuperação de CPS: gere uma única vez com o template fixo; nunca use estudo livre.',
      }),
      mensagens: msgsRecuperacao,
      tools: toolsCps,
      executar,
      onTexto: () => {},
      onFerramenta,
      onProgresso,
      maxTokens: Number(process.env.CONSULTOR_MAX_TOKENS_ESTUDO) || 24000,
      apiKey: segredos.chaveParaModelo(tenant?.slug, modeloId),
    });
    uso = {
      tokensEntrada: (uso.tokensEntrada || 0) + (usoCps.tokensEntrada || 0),
      tokensSaida: (uso.tokensSaida || 0) + (usoCps.tokensSaida || 0),
      ferramentasChamadas: [...(uso.ferramentasChamadas || []), ...(usoCps.ferramentasChamadas || [])],
      stopReason: usoCps.stopReason || uso.stopReason,
      cortou: uso.cortou || usoCps.cortou || null,
    };
  } else if (precisaRecuperarPdf) {
    m.etapa('recuperacao PDF', 'IA prometeu estudo mas nao chamou gerar_estudo');
    console.log('[CONSULTOR] recuperacao PDF — IA prometeu/ pediu estudo mas nao chamou gerar_estudo');
    onEtapa?.({ etapa: 'preparando', texto: 'Montando PDF do estudo…', pct: 18 });
    const msgsRecuperacao = [
      ...msgs,
      { role: 'assistant', content: textoAcumulado.trim() },
      {
        role: 'user',
        content: 'Gere agora o PDF completo deste estudo com todo o conteudo acima. Chame gerar_estudo com titulo, secoes estruturadas (paragrafos, listas, tabelas quando fizer sentido) e conclusao.',
      },
    ];
    const toolsEstudo = montarTools(provedor, tenant, ['gerar_estudo'], false);
    const uso2 = await streamAgente({
      model: modeloId,
      system: montarPromptConsultor({
        nomeEscritorio,
        nomesFerramentas: ['gerar_estudo'],
        dataRef,
        memoriaTexto,
        regraTurno: 'Recuperação de artefato: gere um único estudo com o conteúdo já produzido.',
      }),
      mensagens: msgsRecuperacao,
      tools: toolsEstudo,
      executar,
      onTexto: () => {},
      onFerramenta,
      onProgresso,
      toolChoice: { type: 'tool', name: 'gerar_estudo' },
      maxTokens: Number(process.env.CONSULTOR_MAX_TOKENS_ESTUDO) || 24000,
      apiKey: segredos.chaveParaModelo(tenant?.slug, modeloId),
    });
    uso = {
      tokensEntrada: (uso.tokensEntrada || 0) + (uso2.tokensEntrada || 0),
      tokensSaida: (uso.tokensSaida || 0) + (uso2.tokensSaida || 0),
      ferramentasChamadas: [...(uso.ferramentasChamadas || []), ...(uso2.ferramentasChamadas || [])],
      stopReason: uso2.stopReason || uso.stopReason,
      cortou: uso.cortou || uso2.cortou || null,
    };
  }

  if (querTemplate && !documentoGerado && !jaGerouDocTemplate) {
    m.etapa('fallback template', `gerar_documento tipo=${intencao.tipo}`);
    console.log(`[CONSULTOR] fallback template — gerar_documento tipo=${intencao.tipo} (sem nova chamada IA)`);
    onEtapa?.({ etapa: 'preparando', texto: 'Montando documento…', pct: 20 });
    try {
      const payload = { tipo: intencao.tipo, parametros: {} };
      onFerramenta?.({ fase: 'inicio', nome: 'gerar_documento', input: payload });
      const saida = await executar('gerar_documento', payload);
      onFerramenta?.({ fase: 'fim', nome: 'gerar_documento', input: payload, saida });
      uso.ferramentasChamadas = [...(uso.ferramentasChamadas || []), 'gerar_documento_fallback'];
    } catch (e) {
      console.log(`[CONSULTOR] fallback template falhou: ${e.message}`);
    }
  }

  // Fallback estudo: so quando NAO e template/carteira e documento ainda nao existe.
  if (querPdfEstudo && !documentoGerado && textoAcumulado.trim().length > 200) {
    m.etapa('fallback PDF texto', 'estudoFromTextoResposta sem nova chamada IA');
    console.log('[CONSULTOR] fallback PDF — montando estudo a partir do texto da resposta (sem nova chamada IA)');
    onEtapa?.({ etapa: 'preparando', texto: 'Montando PDF a partir da analise…', pct: 20 });
    try {
      const { estudoFromTextoResposta } = require('../nucleo/consultor/estudo-livre-normalizar');
      const payload = { ...estudoFromTextoResposta(textoAcumulado, ultimaPergunta), formato: formatoEstudo };
      onFerramenta?.({ fase: 'inicio', nome: 'gerar_estudo', input: { titulo: payload.titulo, fallback: true } });
      const saida = await executar('gerar_estudo', payload);
      onFerramenta?.({ fase: 'fim', nome: 'gerar_estudo', input: payload, saida });
      if (!documentoGerado && !/^(Erro|Nao consegui|BLOQUEADO)/i.test(String(saida || ''))) {
        console.log(`[CONSULTOR] fallback PDF — saida inesperada: ${String(saida).slice(0, 120)}`);
      }
      uso.ferramentasChamadas = [...(uso.ferramentasChamadas || []), 'gerar_estudo_fallback'];
    } catch (e) {
      console.log(`[CONSULTOR] fallback PDF falhou: ${e.message}`);
    }
  }

  return uso;
}

module.exports = { responder, montarSystem, pedeGerarEstudo, pedeGerarCps, classificarIntencaoDocumento };
