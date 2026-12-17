/**
 * "Como chegamos até aqui" — relato do trabalho, por artigo.
 *
 * Texto fixo por sessão (nenhuma variação por CNAE): conta o que a lei diz,
 * onde ela para, e o passo a passo que a gente percorreu para chegar nos
 * vereditos. O veredito do CNAE vem logo abaixo, na tese.
 *
 * 4 formatos cobrem as 21 sessões do catálogo:
 *   A      profissão regulamentada (127)
 *   B_NBS  desconto num anexo de serviços (129, 130)
 *   B_NCM  desconto num anexo de produtos (125, 133, 135, 137, 138, 147, 148)
 *   C      regime de operação (157, 158, 181, 234, 244, 252, 273, 277, 284, 288)
 *   D      sem redutor setorial — alíquota cheia (14, 16, 18)
 */
'use strict';

const FORMATOS = {
  A: {
    id: 'A',
    leiDiz: `O art. 127 dá 30% de desconto no IBS e na CBS para os serviços de algumas profissões. Ele lista essas profissões uma por uma — são 18. E impõe uma condição: o trabalho precisa ser intelectual e de natureza científica, literária ou artística, e a profissão precisa ser fiscalizada por um conselho.`,
    leiPara: `A lei não explica o que é "trabalho intelectual". Não explica o que é "natureza científica". E não diz o que fica de fora de cada profissão — não existe no artigo nenhuma lista do que não vale. Ela também não cita CNAE em momento nenhum: a lei fala em profissão, e a sua empresa é cadastrada em CNAE. Essa ligação ninguém fez. Nem a lei, nem a Receita.`,
    passos: [
      {
        titulo: 'Baixamos a lei de cada uma das 18 profissões.',
        texto: 'Cada profissão tem a sua própria lei — a que criou a profissão e diz o que aquele profissional pode fazer. Lemos uma por uma, e anotamos o que cada lei descreve como o ofício daquele profissional.',
      },
      {
        titulo: 'Fomos nos conselhos.',
        texto: 'Cada profissão tem o seu. Pegamos as listas de atividades que cada conselho registra e fiscaliza e trouxemos todas para dentro do estudo. Nessa altura tínhamos uma lista grande de atividades candidatas — muito maior do que sobraria no final.',
      },
      {
        titulo: 'Aplicamos o filtro da lei, atividade por atividade.',
        texto: 'Duas perguntas, e as duas precisavam ser sim: esse trabalho é intelectual? Ele é de natureza científica, literária ou artística? Se a resposta era não em uma só, a atividade saía ali mesmo. Foi aqui que a maior parte caiu — atividade que está na lista do conselho, mas cujo serviço, na prática, é operacional e não intelectual.',
      },
      {
        titulo: 'Por último, fomos no CONCLA.',
        texto: 'É onde está o nome oficial de cada CNAE com a descrição do que aquela atividade faz. Lemos a descrição de cada CNAE que tinha sobrado e comparamos com o ofício que a lei da profissão descreve. Quando as duas diziam a mesma coisa, o CNAE entrou. Quando a descrição do CNAE era larga demais para afirmar isso com segurança, ele não entrou como sim — ficou como dúvida.',
      },
    ],
    resultado: [
      { rotulo: 'Entra', texto: 'passou por todas as etapas.' },
      { rotulo: 'Dúvida', texto: 'passou no começo, mas o CNAE é largo e cabe nele tanto serviço com desconto quanto serviço sem — nesses casos simulamos dos dois jeitos e a decisão fica com você.' },
      { rotulo: 'Fora', texto: 'parou em alguma etapa, e a tese logo abaixo diz em qual.' },
    ],
    limite: `O CNAE sozinho nunca dá o desconto. A lei ainda exige coisas sobre a empresa: quem são os sócios, se eles têm a habilitação, se quem presta o serviço é o próprio sócio. Isso está no contrato social e no registro do conselho — papéis que nenhum sistema lê. É a lista no fim desta folha, para você conferir.`,
  },

  B_NBS: {
    id: 'B',
    leiDiz: `Aqui a lei ajudou mais do que no art. 127. Ela mesma manda para um anexo, e é esse anexo que traz a lista fechada dos serviços com desconto. Cada item da lista vem com um código NBS, que é o código do serviço.`,
    leiPara: `O problema mudou de lugar, mas não sumiu. A lista está em NBS — e NBS não existe no cadastro da empresa. NBS aparece na nota fiscal, não no cartão CNPJ. A lei em momento nenhum diz qual CNAE corresponde a qual item do anexo. Então dava para saber exatamente quais serviços têm desconto, e não dava para saber quais empresas os prestam. Faltava a ponte.`,
    passos: [
      {
        titulo: 'Copiamos o anexo inteiro, item por item.',
        texto: 'Não pegamos o resumo nem o título do anexo — transcrevemos cada item com o seu código NBS. Cada um descreve um serviço diferente, e o desconto vale para aquele serviço, não para a área toda.',
      },
      {
        titulo: 'Construímos a ponte que a lei não fez.',
        texto: 'Foram três tabelas encaixadas. Começamos pela lista de serviços da LC 116, que é a linguagem que o contador já usa no dia a dia. Cruzamos essa lista com a tabela oficial que liga NBS a código de serviço. E aí ligamos cada código de serviço aos CNAEs que o prestam. O resultado é uma tabela nossa, que vai do CNAE até o item do anexo. Ela não existia pronta em lugar nenhum.',
      },
      {
        titulo: 'Tratamos essa ponte como suspeita, não como prova.',
        texto: 'A ponte diz "esse CNAE talvez chegue nesse item". Só isso. Quando a ponte era a única coisa que tínhamos, o CNAE não entrou como sim — ficou como dúvida. Aceitar a ponte sozinha teria inflado a lista de quem tem desconto, e é exatamente o erro que a gente quis evitar.',
      },
      {
        titulo: 'Conferimos pelo outro lado, no CONCLA.',
        texto: 'Lemos a descrição oficial de cada CNAE candidato e comparamos com o texto do item do anexo. Quando os dois descreviam o mesmo serviço, sem forçar, o CNAE entrou. Foram duas confirmações independentes chegando na mesma resposta.',
      },
      {
        titulo: 'Fomos atrás das fronteiras.',
        texto: 'Nem tudo que parece do mesmo assunto está no anexo. Tem atividade que a própria lei mandou para outro artigo, com percentual diferente — e isso é decisão dela, não nossa. Fomos artigo por artigo separando o que era daqui e o que era de outro lugar. Também aplicamos as exclusões que o próprio artigo traz, como parcelas de receita que ficam fora da base mesmo em empresa que tem direito ao desconto.',
      },
    ],
    resultado: [
      { rotulo: 'Entra', texto: 'a descrição do CNAE e o item do anexo dizem a mesma coisa, e sabemos qual NBS corresponde.' },
      { rotulo: 'Dúvida', texto: 'existe caminho até o anexo, mas só pela ponte, sem confirmação do outro lado.' },
      { rotulo: 'Fora', texto: 'a atividade é de outro artigo ou não tem item correspondente.' },
    ],
    limite: `Neste grupo o desconto se prova na nota, não no cadastro. A NFS-e precisa sair com a NBS ou com a descrição do item do anexo. Empresa certa emitindo nota genérica é desconto sem documento que o sustente — e essa parte quem controla é você, na hora de configurar a emissão.`,
  },

  B_NCM: {
    id: 'B',
    leiDiz: `Aqui a lei ajudou mais do que no art. 127. Ela mesma manda para um anexo, e é esse anexo que traz a lista fechada dos produtos com desconto. Cada item da lista vem com um código NCM, que é o código do produto.`,
    leiPara: `O problema mudou de lugar, mas não sumiu. A lista está em NCM — e NCM não existe no cadastro da empresa. NCM aparece na nota de mercadoria, item a item, não no cartão CNPJ. A lei em momento nenhum diz qual CNAE corresponde a qual item do anexo. Então dava para saber exatamente quais produtos têm desconto, e não dava para saber quais empresas os vendem. Faltava a ponte.`,
    passos: [
      {
        titulo: 'Copiamos o anexo inteiro, item por item.',
        texto: 'Não pegamos o resumo nem o título do anexo — transcrevemos cada linha com o seu código NCM e a descrição oficial. O desconto vale para o produto descrito ali, não para a categoria toda: dentro da mesma família de mercadoria existe item que entra e item que não entra.',
      },
      {
        titulo: 'Construímos a ponte que a lei não fez.',
        texto: 'Partimos da tabela oficial de NCM e a cruzamos com a tabela do IBGE que liga produto a atividade econômica. Assim chegamos, para cada item do anexo, nos CNAEs que fabricam ou vendem aquele produto. Essa ligação não existia pronta em lugar nenhum — foi montada e conferida por nós.',
      },
      {
        titulo: 'Tratamos essa ponte como suspeita, não como prova.',
        texto: 'A ponte diz "esse CNAE talvez venda esse produto". Só isso. Comércio e indústria de linha larga vendem itens com desconto e itens sem, no mesmo CNAE. Quando a ponte era a única coisa que tínhamos, o CNAE não entrou como sim — ficou como dúvida.',
      },
      {
        titulo: 'Conferimos pelo outro lado, no CONCLA.',
        texto: 'Lemos a descrição oficial de cada CNAE candidato e comparamos com o produto descrito no anexo. Quando os dois falavam da mesma mercadoria, sem forçar, o CNAE entrou. Foram duas confirmações independentes chegando na mesma resposta.',
      },
      {
        titulo: 'Fomos atrás das fronteiras.',
        texto: 'Nem tudo que parece do mesmo assunto está no anexo. Tem produto que a própria lei mandou para outro artigo, com percentual diferente ou com alíquota zero — e isso é decisão dela, não nossa. Fomos anexo por anexo separando o que era daqui e o que era de outro lugar.',
      },
    ],
    resultado: [
      { rotulo: 'Entra', texto: 'a descrição do CNAE e o item do anexo falam do mesmo produto, e sabemos qual NCM corresponde.' },
      { rotulo: 'Dúvida', texto: 'o CNAE alcança o produto do anexo, mas também alcança outros que ficam de fora.' },
      { rotulo: 'Fora', texto: 'o produto é de outro artigo ou não tem item correspondente.' },
    ],
    limite: `Neste grupo o desconto se prova item a item na nota, não no cadastro. Quem decide é a NCM que sai em cada linha da mercadoria. Empresa certa com NCM errada na nota é desconto sem documento que o sustente — e essa parte depende do cadastro de produtos, que está com você.`,
  },

  C: {
    id: 'C',
    leiDiz: `Nestes capítulos a lei não pergunta quem é a empresa. Pergunta o que ela fez. O artigo de abertura lista as operações que entram no regime — vender, alugar, intermediar, construir, hospedar — e o desconto vale para a operação, não para o CNPJ.`,
    leiPara: `Três problemas de uma vez. Primeiro: o percentual não está no mesmo artigo que lista as operações; está num artigo mais adiante, e não é um percentual só — tem o geral e tem o específico de algumas operações. Segundo: a lei descreve as operações em linguagem de contrato, e não cita CNAE nenhuma vez. Terceiro: as exclusões não estão reunidas num lugar. Estão espalhadas por parágrafos do próprio artigo, por artigos que mandam o caso para outro regime, e pelo artigo que define quem é contribuinte daquele capítulo.`,
    passos: [
      {
        titulo: 'Separamos as operações uma por uma.',
        texto: 'Lemos os incisos e montamos um bloco para cada operação, isolado dos outros. Isso foi decisão consciente: se a gente misturasse locação com venda no mesmo bloco, o percentual sairia errado sem ninguém perceber, porque as duas estão no mesmo artigo.',
      },
      {
        titulo: 'Fomos caçar o percentual no artigo certo.',
        texto: 'Foi aí que apareceu a armadilha deste capítulo: o percentual geral vale para as operações do capítulo, mas uma delas tem parágrafo próprio, com desconto maior. Quem lê só o artigo das operações e aplica o percentual geral erra. Anotamos, para cada bloco, qual artigo e qual parágrafo dá o número.',
      },
      {
        titulo: 'Fizemos o caminho ao contrário.',
        texto: 'Como a lei não cita CNAE, não dava para partir do cadastro. Partimos da operação descrita na lei e fomos procurar no CONCLA quais atividades nomeiam aquilo. Lemos divisão por divisão, atividade por atividade, e fomos anotando quais descrevem a operação de cada bloco.',
      },
      {
        titulo: 'Marcamos os CNAEs que servem para mais de uma operação.',
        texto: 'Muita empresa tem um CNAE que cabe em dois blocos do mesmo capítulo. Ela pode alugar num mês e vender no outro, com o mesmo código no cartão. Esses não entraram como sim em bloco nenhum — ficaram como dúvida, porque o cadastro não conta o que foi feito no período.',
      },
      {
        titulo: 'Voltamos na lei para recolher as exclusões.',
        texto: 'Uma a uma, de onde elas estavam. Tem parágrafo que tira operações do regime. Tem artigo que manda o caso para outro regime por causa do prazo. Tem artigo que define quem é contribuinte, e empresa fora dessa definição não usa o capítulo mesmo praticando a operação. Num dos regimes a lei chega a excluir uma atividade citando o número do CNAE dentro do próprio texto legal — é o único lugar em que isso acontece, e claro que respeitamos.',
      },
      {
        titulo: 'Separamos dois tipos de desconto que costumam ser confundidos.',
        texto: 'Alguns artigos reduzem a alíquota. Outros reduzem a base de cálculo. São camadas diferentes: não se somam nem se substituem. Deixamos cada uma no seu lugar para não gerar conta dobrada na simulação.',
      },
    ],
    resultado: [
      { rotulo: 'Entra', texto: 'o CNAE nomeia a operação do bloco e sabemos de qual artigo sai o percentual.' },
      { rotulo: 'Dúvida', texto: 'o CNAE cabe em mais de uma operação, ou fica na fronteira com outro regime.' },
      { rotulo: 'Fora', texto: 'é operação de outro capítulo.' },
    ],
    limite: `Este é o grupo em que o cadastro menos decide. O resultado abaixo vale para a operação, não para a empresa. Se no período houve mais de uma operação do capítulo, são fatias separadas com percentuais separados — e quem prova isso é o contrato e a nota, que estão com você.`,
  },

  D: {
    id: 'D',
    leiDiz: `O art. 16 é a regra geral do sistema inteiro: a alíquota é a mesma para todas as operações, salvo as hipóteses previstas na própria lei. Ou seja — alíquota cheia é o normal, desconto é exceção, e exceção só vale se estiver escrita.`,
    leiPara: `Em nenhum lugar da LC 214 está escrito que determinada atividade não tem desconto. A lei só diz quem tem. Isso cria um risco de leitura que ela não resolve: quando alguém diz "não achei desconto para essa atividade", isso pode significar duas coisas bem diferentes — que realmente não existe, ou que a busca foi mal feita. O texto da lei não distingue as duas.`,
    passos: [
      {
        titulo: 'Assumimos que ausência precisa ser provada.',
        texto: 'Essa foi a decisão que orientou o resto. Não bastava não ter encontrado; a gente tinha que poder mostrar onde procurou. Um veredito de alíquota cheia sem varredura documentada não vale nada numa discussão com o fisco.',
      },
      {
        titulo: 'Listamos todos os regimes que dão desconto na lei.',
        texto: 'Profissões regulamentadas, educação, saúde, alimentação, imóveis, bares e restaurantes, hotelaria e os demais regimes específicos. Fizemos a lista completa primeiro, para saber por onde o CNAE teria que passar.',
      },
      {
        titulo: 'Passamos o CNAE por cada um deles.',
        texto: 'Um por um, verificando se ele aparece na lista de profissões, em item de anexo, em descrição de operação ou em regime específico. Não paramos no primeiro "não": fomos até o fim da lista.',
      },
      {
        titulo: 'Testamos também as portas laterais.',
        texto: 'Não bastava o CNAE não estar na lista principal de cada regime. Conferimos se ele entraria por outro caminho — pela ponte do código de serviço, por uma NBS de anexo, ou pela descrição de uma operação. Só depois de fechar todas as portas é que a ausência virou conclusão.',
      },
      {
        titulo: 'Aplicamos o art. 16.',
        texto: 'Sem hipótese prevista, vale a regra geral. E fizemos questão de escrever isso como resposta afirmativa, não como "não encontramos nada". São coisas diferentes: a primeira é uma posição técnica sustentável, a segunda é uma busca inconclusiva.',
      },
      {
        titulo: 'Separamos a camada do produto.',
        texto: 'Se a empresa vende mercadoria com desconto por NCM, ou emite nota com serviço beneficiado, isso continua valendo — é outra camada de apuração. Só não transforma a atividade em atividade com desconto setorial. Mantivemos as duas separadas para ninguém contar o mesmo benefício duas vezes.',
      },
    ],
    resultado: [
      { rotulo: null, texto: 'Aqui só existe um resultado, e ele é positivo: alíquota cheia nesta fatia, com base no art. 16. Não é um "não achamos".' },
    ],
    limite: `Se você entender que o caso se encaixa em algum regime com desconto, o pedido é direto: simule com e sem, e revise o CNAE ou o fato que gerou a nota. O mapa continua sendo a referência do que foi analisado e por quê.`,
  },
};

/** Sessão do catálogo → formato do relato. */
const SESSAO_FORMATO = {
  127: 'A',
  129: 'B_NBS',
  130: 'B_NBS',
  125: 'B_NCM',
  133: 'B_NCM',
  135: 'B_NCM',
  137: 'B_NCM',
  138: 'B_NCM',
  147: 'B_NCM',
  148: 'B_NCM',
  157: 'C',
  158: 'C',
  181: 'C',
  234: 'C',
  244: 'C',
  252: 'C',
  273: 'C',
  277: 'C',
  284: 'C',
  288: 'C',
  14: 'D',
  16: 'D',
  18: 'D',
};

/**
 * Uma ou duas frases próprias do artigo, quando o formato genérico não basta.
 * Entram depois dos passos, como "particularidades deste artigo".
 */
const PARTICULARIDADES = {
  129: [
    'O anexo da educação separa as etapas de ensino uma a uma. Existe nele um item genérico de instrução e treinamento, largo demais para provar o desconto sozinho: CNAE que só chega por ele ficou como dúvida.',
  ],
  130: [
    'O anexo da saúde tem 30 itens, e transcrevemos os 30. Um deles fecha a lista como resíduo do que não se classificou nos anteriores — não pode ser lido isoladamente.',
    'O próprio artigo tira da base o valor glosado pelo plano de saúde: procedimento cobrado e não pago não entra na conta, mesmo em empresa com direito ao desconto.',
    'Profissões de saúde regulamentadas por conselho podem cair no art. 127 em vez deste artigo. Separamos as duas listas para o mesmo CNAE não aparecer com dois descontos.',
  ],
  252: [
    'Neste capítulo o percentual da locação vem de parágrafo próprio e é maior que o das demais operações. Foi o ponto que mais exigiu conferência bloco a bloco.',
    'Locação residencial de prazo curto é mandada por artigo específico para o regime de hotelaria. Marcamos isso como sinalização de operação — não muda o CNAE de mapa.',
  ],
  273: [
    'Este é o artigo em que a lei traz exclusão nominal: um parágrafo cita o número do CNAE que fica fora do regime, além de excluir produto revendido sem preparo no estabelecimento e bebida alcoólica ainda que preparada ali.',
    'O regime exige preparo no próprio estabelecimento. Quem só revende o que comprou pronto não está aqui, mesmo com CNAE de alimentação.',
  ],
  277: [
    'Além das atividades de hospedagem, este regime recebe a locação residencial de prazo curto vinda do capítulo de imóveis. Conferimos as duas portas de entrada.',
  ],
  288: [
    'Na intermediação, a lei trabalha com base de cálculo especial — só a parcela da agência. É redutor de base, camada diferente do percentual de alíquota, e mantivemos as duas separadas.',
  ],
};

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

/**
 * Relato do artigo, ou null se a sessão não tiver formato mapeado.
 * @param {string|number} artigoNum
 */
function comoChegamos(artigoNum) {
  const n = onlyDigits(artigoNum);
  if (!n) return null;
  const chave = SESSAO_FORMATO[n];
  const base = chave ? FORMATOS[chave] : null;
  if (!base) return null;
  return {
    ...base,
    artigo: n,
    particularidades: PARTICULARIDADES[n] || [],
  };
}

module.exports = {
  comoChegamos,
  FORMATOS,
  SESSAO_FORMATO,
  PARTICULARIDADES,
};
