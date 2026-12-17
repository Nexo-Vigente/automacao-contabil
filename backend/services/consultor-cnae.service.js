/**
 * Consulta CNAE para o Consultor IA: busca no catálogo do IBGE + sinônimos de profissão.
 *
 * NÃO classifica Simples Nacional. Não devolve permitido/impedido, anexo nem Fator R:
 * a base curada que fazia isso errava as duas pontas e a IA repetia o erro com segurança.
 * A ferramenta acha o CNAE; o enquadramento é do contador. Ver docs/modulos/cnae.md.
 */
const cnaeService = require('./cnae.service');

/** Profissões comuns — gatilho coloquial → termos IBGE + CNAEs prioritários. */
const PROFISSOES = [
  {
    rotulo: 'Advocacia',
    gatilhos: ['advogado', 'advogados', 'advocacia', 'juridic', 'escritorio advoc'],
    termos_ibge: ['advocat', 'serviços advocatícios'],
    codigos_prioritarios: ['6911701', '6911702'],
  },
  {
    rotulo: 'Medicina',
    gatilhos: ['medico', 'médico', 'medicos', 'médicos', 'medicina', 'clinica medic', 'consultorio medic'],
    termos_ibge: ['atividade médica', 'médica ambulatorial'],
    codigos_prioritarios: ['8630503', '8630502', '8630501'],
  },
  {
    rotulo: 'Odontologia',
    gatilhos: ['dentista', 'odontolog', 'odontoiatr'],
    termos_ibge: ['odontológ', 'odontologia'],
    codigos_prioritarios: ['8630504'],
  },
  {
    rotulo: 'Contabilidade',
    gatilhos: ['contador', 'contabil', 'contábil', 'contabilidade', 'escritorio contab'],
    termos_ibge: ['contabil', 'contábeis'],
    codigos_prioritarios: ['6920601', '6920602'],
  },
  {
    rotulo: 'Engenharia',
    gatilhos: ['engenheiro', 'engenharia'],
    termos_ibge: ['engenharia'],
    codigos_prioritarios: ['7112000', '7119701'],
  },
  {
    rotulo: 'Corretagem de imóveis',
    gatilhos: ['corretor', 'corretagem', 'imobiliar'],
    termos_ibge: ['corretagem', 'corretores'],
    codigos_prioritarios: ['6821801', '6821802', '6810201'],
  },
  {
    rotulo: 'Arquitetura',
    gatilhos: ['arquitet'],
    termos_ibge: ['arquitet'],
    codigos_prioritarios: ['7111100', '7119702'],
  },
  {
    rotulo: 'Psicologia',
    gatilhos: ['psicolog'],
    termos_ibge: ['psicolog'],
    codigos_prioritarios: ['8650003'],
  },
  {
    rotulo: 'Nutrição',
    gatilhos: ['nutricion', 'nutrólog'],
    termos_ibge: ['nutri'],
    codigos_prioritarios: ['8650002'],
  },
  {
    rotulo: 'Fisioterapia',
    gatilhos: ['fisioterap'],
    termos_ibge: ['fisioterap'],
    codigos_prioritarios: ['8650004'],
  },
  {
    rotulo: 'Desenvolvimento de software',
    gatilhos: ['programador', 'software', 'desenvolvimento de programas', 'ti', 'tecnologia da informacao'],
    termos_ibge: ['desenvolvimento de programas', 'desenvolvimento e licenciamento'],
    codigos_prioritarios: ['6201501', '6201502', '6202300'],
  },
];

function normalizarCodigo(valor) {
  return String(valor || '').replace(/\D/g, '').trim();
}

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function extrairPalavrasChave(termo) {
  return normalizarTexto(termo)
    .replace(/\b(cnaes?|para|pra|de|do|da|dos|das|qual|quais|o|a|os|as|no|na|nos|nas|um|uma|em|com|e|simples|nacional|anexo|atividade|atividades|servico|servicos|empresa|negocio|ramo)\b/g, ' ')
    // verbos/genéricos que viram ruído e escondem o substantivo da atividade
    .replace(/\b(vender|venda|vendas|vendo|comprar|compra|revender|revenda|fazer|faz|faco|presta|prestar|prestacao|trabalhar|trabalho|montar|abrir|ter|tenho|quero|gostaria|loja)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectarProfissao(termo) {
  const norm = extrairPalavrasChave(termo);
  if (!norm) return null;
  for (const prof of PROFISSOES) {
    for (const g of prof.gatilhos) {
      const gn = normalizarTexto(g);
      if (!gn) continue;
      if (norm.includes(gn) || gn.includes(norm)) return prof;
      for (const palavra of norm.split(' ')) {
        if (palavra.length >= 4 && (gn.includes(palavra) || palavra.includes(gn))) return prof;
      }
    }
  }
  return null;
}

function fmtCnae(codigo) {
  const s = normalizarCodigo(codigo);
  return s.length === 7 ? `${s.slice(0, 4)}-${s.slice(4, 5)}/${s.slice(5, 7)}` : String(codigo || '');
}

function fmtHierarquia(item) {
  if (!item?.secao) return null;
  const sec = item.secao;
  const div = item.divisao?.codigo || '?';
  const cls = item.classe?.codigo || '?';
  return `Seção ${sec.codigo} — ${sec.descricao} › Div. ${div} › Classe ${cls}`;
}

/**
 * Monta o texto de um CNAE para a IA — SOMENTE dados do IBGE.
 * Nada de permitido/impedido nem anexo. A base curada errava as duas coisas, e a IA
 * repetia o erro com segurança. Enquanto não houver fonte confiável, a ferramenta localiza
 * o CNAE e para por aí.
 */
async function processarCnae({ codigo, descricaoIbge }) {
  const ibgeItem = await cnaeService.buscarPorCodigo(codigo);
  if (!ibgeItem) return null;

  const descricao = ibgeItem.subclasse?.descricao || descricaoIbge || '—';
  const partes = [`${fmtCnae(codigo)} — ${descricao}`];
  const hier = fmtHierarquia(ibgeItem);
  if (hier) partes.push(`IBGE: ${hier}`);

  return { texto: partes.join('\n'), confianca: 'alta', codigo: normalizarCodigo(codigo) };
}

/**
 * Coleta candidatos por múltiplas estratégias (catálogo IBGE, sinônimos de profissão, observações).
 */
async function coletarCandidatos(termo, max) {
  const mapa = new Map();

  const registrar = (codigo, descricao, prioridade) => {
    const c = normalizarCodigo(codigo);
    if (!c) return;
    const prev = mapa.get(c);
    if (!prev || prioridade < prev.prioridade) {
      mapa.set(c, { codigo: c, descricao: descricao || prev?.descricao || null, prioridade });
    }
  };

  const profissao = detectarProfissao(termo);
  const digits = String(termo || '').replace(/\D/g, '');

  if (digits.length === 7) {
    registrar(digits, null, 0);
    return [...mapa.values()].sort((a, b) => a.prioridade - b.prioridade);
  }

  if (profissao) {
    profissao.codigos_prioritarios.forEach((cod, idx) => registrar(cod, null, idx));
    return [...mapa.values()]
      .sort((a, b) => a.prioridade - b.prioridade || a.codigo.localeCompare(b.codigo))
      .slice(0, max);
  }

  // Preserva a RELEVÂNCIA do pesquisar (não achatar em prioridade fixa nem fatiar em prefixos,
  // que gerava lixo tipo "restau"→transporte). Ordem de especificidade: termo inteiro > frase
  // limpa > palavra-chave individual (pega o substantivo da atividade, ex.: "motocicletas").
  const chave = extrairPalavrasChave(termo);
  const termoTrim = termo.trim();
  const termosBusca = [];
  if (termoTrim) termosBusca.push(termoTrim);
  if (chave && chave !== termoTrim) termosBusca.push(chave);
  for (const w of chave.split(' ')) {
    if (w.length >= 5 && !termosBusca.includes(w)) termosBusca.push(w);
  }

  let ordem = 0;
  for (const t of termosBusca) {
    if (!t || t.length < 3) continue;
    const lista = await cnaeService.pesquisar(t, max);
    lista.forEach((item, i) => registrar(item.subclasse.codigo, item.subclasse.descricao, 20 + ordem * 50 + i));
    ordem += 1;
  }

  if (digits.length >= 4 && digits.length < 7) {
    const lista = await cnaeService.pesquisar(termo, max);
    for (const item of lista) registrar(item.subclasse.codigo, item.subclasse.descricao, 15);
  }

  return [...mapa.values()]
    .sort((a, b) => a.prioridade - b.prioridade || a.codigo.localeCompare(b.codigo))
    .slice(0, max);
}

/**
 * Consulta CNAE por código ou descrição — retorno textual para o Consultor.
 */
async function consultar(termo, limit = 8) {
  const limpo = String(termo || '').trim();
  if (!limpo) return 'Informe um código ou descrição de atividade.';

  const max = Math.min(Math.max(1, limit), 12);
  const profissao = detectarProfissao(limpo);
  const digits = limpo.replace(/\D/g, '');
  const candidatos = await coletarCandidatos(limpo, max);

  // AMBIGUIDADE: termo livre (não é código nem profissão conhecida) cujos candidatos caem em
  // DIVISÕES IBGE diferentes (ex.: "médico" → saúde 86 + comércio 46 + aluguel 77). Em vez de
  // despejar tudo, sinaliza as áreas e manda o Consultor PERGUNTAR qual é a atividade real.
  if (!profissao && digits.length !== 7 && candidatos.length >= 2) {
    // "forte" = a descrição do candidato contém uma palavra-chave da pergunta (match real,
    // não ruído de observação). Se o 1º já é forte, temos um vencedor claro → não sinalizar
    // ambíguo. Só sinaliza quando nem o topo é forte E os candidatos cobrem divisões diferentes.
    const palavrasChave = extrairPalavrasChave(limpo).split(' ').filter((w) => w.length >= 4);
    const ehForte = (c) => {
      const d = normalizarTexto(c.descricao || '');
      return palavrasChave.some((w) => d.includes(w));
    };
    const porDivisao = new Map();
    for (const c of candidatos) {
      const div = String(c.codigo).slice(0, 2);
      if (!porDivisao.has(div)) porDivisao.set(div, c);
    }
    if (!ehForte(candidatos[0]) && porDivisao.size >= 2) {
      const areas = [...porDivisao.values()].slice(0, 4).map((c) => {
        const d = String(c.descricao || '').trim();
        return `  • ${fmtCnae(c.codigo)} — ${d.length > 74 ? `${d.slice(0, 71)}…` : d}`;
      });
      return [
        `── CNAE "${limpo}": vários domínios econômicos ──`,
        'Os CNAEs encontrados são de ÁREAS diferentes (abaixo). Se o contador não deixou claro',
        'o que a empresa faz, PERGUNTE antes de classificar (ex.: "vai prestar serviço/atender,',
        'vender, fabricar ou alugar?") e depois busque de novo com o termo específico:',
        ...areas,
        'Confiança: precisa de esclarecimento — pergunte antes de seguir.',
      ].join('\n');
    }
  }

  const resultados = [];

  for (const cand of candidatos) {
    const bloco = await processarCnae({ codigo: cand.codigo, descricaoIbge: cand.descricao });
    if (bloco) resultados.push(bloco);
  }

  if (resultados.length === 0) {
    return [
      `Nenhum CNAE encontrado para "${limpo}".`,
      'Confiança: BAIXA — não invente código.',
      'Tente o código de 7 dígitos ou termo técnico (ex.: "serviços advocatícios", "atividade médica").',
    ].join('\n');
  }

  const linhasCab = [
    '── CNAE (catálogo CNAE 2.0 — IBGE) ──',
  ];
  if (profissao) {
    linhasCab.push(`Atividade identificada: ${profissao.rotulo} — CNAEs principais abaixo.`);
  }
  linhasCab.push(
    'Cada item traz código, descrição e hierarquia do IBGE.',
    'Esta ferramenta NÃO informa anexo do Simples nem se a atividade é permitida — não afirme',
    'nenhum dos dois a partir daqui; oriente o contador a conferir na legislação.',
    '',
  );

  return linhasCab.join('\n') + resultados.map((r) => r.texto).join('\n\n');
}

module.exports = {
  consultar,
  fmtCnae,
  processarCnae,
  detectarProfissao,
  coletarCandidatos,
};
