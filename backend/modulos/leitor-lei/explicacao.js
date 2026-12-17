/**
 * Leitor de Lei — a coluna da direita: tradução, exemplo prático e palavras difíceis.
 *
 * Mesma tese do PDF de estudo (Art NNN): à esquerda a lei como ela é, à direita o que
 * ela quer dizer — **item a item**, com a palavra difícil explicada ali na hora.
 *
 * Fluxo: pede a ficha → se já existe em `data/leitor_lei/<slug>/art-NNN.json`, devolve
 * na hora (custo zero); se não existe, a IA gera UMA vez e o resultado fica salvo em
 * arquivo — dá pra editar à mão depois, é só um JSON.
 */
'use strict';

const fs = require('fs');
const path = require('path');

// Import do MÓDULO, não da função: `cliente-ia-interno` participa de um ciclo
// (cliente-ia ↔ cliente-openai) e no momento do require a função ainda não existe —
// desestruturar aqui deixaria `completarTexto` undefined em runtime.
const clienteIa = require('../../nucleo/ia/cliente-ia-interno');
const { artigoParaTexto } = require('./parser-lei');

const DIR_CACHE = path.join(__dirname, '../../data/leitor_lei');

/**
 * Modelo do leitor: **OpenAI** (decisão registrada — a conta da Anthropic está sem crédito).
 * Qualidade > volume: tradução rasa não serve, então gpt-5.4 (sucessor do gpt-5, aposentado em 11/12/2026) e não o nano.
 */
const MODELO = process.env.LEITOR_LEI_MODELO || 'gpt-5.4';
/**
 * Reserva no outro provedor quando o principal recusa por CONTA (crédito/chave/modelo).
 * Desligada por padrão: hoje o leitor é só OpenAI. Pra religar quando a Anthropic tiver
 * saldo: LEITOR_LEI_MODELO_RESERVA=claude-sonnet-4-6.
 */
const MODELO_RESERVA = process.env.LEITOR_LEI_MODELO_RESERVA || 'off';

/**
 * Teto de saída. Nos modelos de raciocínio da OpenAI (gpt-5, o1…) esse teto inclui os
 * tokens de raciocínio — com pouco espaço a resposta volta VAZIA em vez de truncada.
 */
const ehRaciocinio = (m) => /^(gpt-5|o1|o3|o4)/i.test(String(m || ''));
const MAX_TOKENS = Number(process.env.LEITOR_LEI_MAX_TOKENS) || 0;
const tetoDe = (modelo) => MAX_TOKENS || (ehRaciocinio(modelo) ? 12000 : 4000);

const VERSAO_FICHA = 1;

/* ─────────────────────────── cache em arquivo ─────────────────────────── */

/** "12" → "art-012.json" · "323-A" → "art-323-A.json" (ordena sozinho na pasta). */
function nomeArquivo(numero) {
  const m = /^(\d+)(?:-([A-Z]))?$/.exec(String(numero).trim().toUpperCase());
  if (!m) return `art-${String(numero).replace(/[^\w-]/g, '')}.json`;
  return `art-${m[1].padStart(3, '0')}${m[2] ? `-${m[2]}` : ''}.json`;
}

function caminhoFicha(slug, numero) {
  return path.join(DIR_CACHE, slug, nomeArquivo(numero));
}

/** Ficha salva, ou null. */
function lerFicha(slug, numero) {
  try {
    const bruto = fs.readFileSync(caminhoFicha(slug, numero), 'utf8');
    const ficha = JSON.parse(bruto);
    return { ...ficha, origem: 'cache' };
  } catch (_) {
    return null;
  }
}

function salvarFicha(slug, numero, ficha) {
  const destino = caminhoFicha(slug, numero);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, `${JSON.stringify(ficha, null, 2)}\n`, 'utf8');
  return destino;
}

/** Números de artigo que já têm ficha (pro índice marcar o que está pronto). */
function fichasDaLei(slug) {
  try {
    return fs
      .readdirSync(path.join(DIR_CACHE, slug))
      .filter((f) => /^art-.+\.json$/.test(f))
      .map((f) => f.replace(/^art-0*/, '').replace(/\.json$/, ''));
  } catch (_) {
    return [];
  }
}

/* ─────────────────────────── prompt ─────────────────────────── */

const SISTEMA = `Você traduz lei brasileira para quem precisa APLICAR a lei no dia a dia de um escritório de contabilidade.

Regras que não se quebram:

1. ITEM A ITEM. Cada inciso, cada parágrafo (§) e cada alínea do artigo vira UM ponto separado. É proibido agrupar ("III e IV:", "§§ 1º a 10:", "incisos V a VII:"). Se o artigo tem 9 parágrafos, saem 9 pontos.
2. PALAVRA DIFÍCIL EXPLICADA NA HORA. Todo termo técnico ganha a explicação entre parênteses ali na sequência do texto — ex.: "cessão temporária (passar o uso do bem por um tempo, sem vender)", "arbitrar (a fiscalização estima o valor)". Nunca mande o leitor procurar embaixo.
3. FIEL AO TEXTO. Não invente regra, prazo, alíquota ou exceção que não esteja no artigo. Se o artigo remete a outro artigo, diga isso — não chute o conteúdo do outro.
4. Nunca escreva "para leigos", "para contadores", "de forma didática" ou qualquer meta-comentário sobre o próprio texto.
5. Português do Brasil, frase curta, voz ativa.

Responda SOMENTE com um objeto JSON válido, sem crases e sem texto fora dele, neste formato:

{
  "tema": "3 a 6 palavras que nomeiam o assunto do artigo",
  "resumo": "1 ou 2 frases: o que este artigo resolve",
  "pontos": [
    { "marcador": "Caput", "texto": "o que o caput manda" },
    { "marcador": "§ 1º", "texto": "..." },
    { "marcador": "I", "texto": "..." }
  ],
  "naPratica": "o efeito concreto no dia a dia de quem aplica",
  "exemplo": "um caso concreto com nomes e números (padaria, transportadora, prestador de serviço) mostrando o artigo funcionando",
  "palavras": [ { "termo": "termo técnico do artigo", "definicao": "explicação em linguagem do dia a dia" } ],
  "referencias": [ { "norma": "Art. 5º, IV da LC 214/2025", "explicacao": "o que é, em 1 linha, e por que este artigo cita" } ]
}

"palavras" e "referencias" podem vir vazios se o artigo não tiver termo técnico nem citar outra norma. "pontos" nunca vem vazio.`;

function montarPrompt({ lei, artigo }) {
  const caminho = (artigo.caminho || []).map((c) => `${c.rotulo} — ${c.titulo}`).join(' · ');
  return [
    `LEI: ${lei.titulo}${lei.nome ? ` — ${lei.nome}` : ''}`,
    caminho ? `POSIÇÃO NA LEI: ${caminho}` : '',
    '',
    'TEXTO OFICIAL DO ARTIGO:',
    artigoParaTexto(artigo),
    '',
    `Traduza o ${artigo.rotulo} seguindo as regras. Um ponto para cada inciso, parágrafo e alínea acima.`,
  ]
    .filter(Boolean)
    .join('\n');
}

/* ─────────────────────────── normalização da saída ─────────────────────────── */

function extrairJson(texto, modelo) {
  const bruto = String(texto || '').trim();
  if (!bruto) {
    // Modelo de raciocínio que gastou todo o teto pensando devolve conteúdo VAZIO.
    throw new Error(
      `O modelo ${modelo || ''} devolveu resposta vazia — provavelmente o teto de saída acabou no raciocínio. Suba LEITOR_LEI_MAX_TOKENS.`
    );
  }
  const semCerca = bruto.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const ini = semCerca.indexOf('{');
  const fim = semCerca.lastIndexOf('}');
  if (ini < 0 || fim <= ini) throw new Error('A IA não devolveu JSON.');
  return JSON.parse(semCerca.slice(ini, fim + 1));
}

function texto(v) {
  return typeof v === 'string' ? v.trim() : '';
}

function normalizar(bruta) {
  const pontos = Array.isArray(bruta.pontos)
    ? bruta.pontos
        .map((p) => ({ marcador: texto(p && p.marcador), texto: texto(p && p.texto) }))
        .filter((p) => p.texto)
    : [];
  if (!pontos.length) throw new Error('A IA não devolveu os pontos do artigo.');

  return {
    tema: texto(bruta.tema),
    resumo: texto(bruta.resumo),
    pontos,
    naPratica: texto(bruta.naPratica || bruta.na_pratica),
    exemplo: texto(bruta.exemplo),
    palavras: Array.isArray(bruta.palavras)
      ? bruta.palavras
          .map((p) => ({ termo: texto(p && p.termo), definicao: texto(p && p.definicao) }))
          .filter((p) => p.termo && p.definicao)
      : [],
    referencias: Array.isArray(bruta.referencias)
      ? bruta.referencias
          .map((r) => ({ norma: texto(r && r.norma), explicacao: texto(r && r.explicacao) }))
          .filter((r) => r.norma)
      : [],
  };
}

/* ─────────────────────────── erro do provedor ─────────────────────────── */

/**
 * O SDK devolve `400 {"type":"error","error":{...}}` numa string só. Aqui isso vira
 * mensagem em português — despejar JSON cru na tela não ajuda ninguém.
 */
function interpretarErroIa(erro, modelo) {
  const bruto = String((erro && erro.message) || erro || '');
  const provedor = /^gpt|^o\d/i.test(modelo) ? 'OpenAI' : 'Anthropic';

  let dentro = '';
  const abre = bruto.indexOf('{');
  if (abre >= 0) {
    try {
      const json = JSON.parse(bruto.slice(abre));
      dentro = (json.error && (json.error.message || json.error.error?.message)) || '';
    } catch (_) {
      /* não era JSON — segue com a string crua */
    }
  }
  const texto = `${dentro || bruto}`.toLowerCase();
  const status = Number(erro && erro.status) || Number((bruto.match(/^(\d{3})\b/) || [])[1]) || 0;

  if (/credit balance|insufficient[_ ]quota|billing|quota/.test(texto)) {
    return {
      codigo: 'SEM_CREDITO',
      recuperavel: true,
      mensagem: `A conta da ${provedor} está sem créditos. Recarregue em Plans & Billing — ou aponte o leitor para o outro provedor com LEITOR_LEI_MODELO.`,
    };
  }
  if (status === 401 || status === 403 || /api key|unauthorized|authentication/.test(texto)) {
    return {
      codigo: 'CHAVE',
      recuperavel: true,
      mensagem: `A chave da ${provedor} foi recusada. Confira ANTHROPIC_API_KEY / OPENAI_API_KEY no .env ou no SECRETS_FILE.`,
    };
  }
  if (/model|not_found/.test(texto) && status === 404) {
    return {
      codigo: 'MODELO',
      recuperavel: true,
      mensagem: `O modelo "${modelo}" não existe nessa conta da ${provedor}. Troque em LEITOR_LEI_MODELO.`,
    };
  }
  if (status === 429 || /rate limit/.test(texto)) {
    return {
      codigo: 'LIMITE',
      recuperavel: false,
      mensagem: `Limite de requisições da ${provedor} atingido. Tente de novo em alguns instantes.`,
    };
  }
  if (status === 529 || status >= 500 || /overloaded/.test(texto)) {
    return {
      codigo: 'SOBRECARGA',
      recuperavel: false,
      mensagem: `A ${provedor} está fora do ar ou sobrecarregada agora. Tente de novo em alguns minutos.`,
    };
  }
  if (/chave anthropic ausente|chave openai ausente/i.test(bruto)) {
    return {
      codigo: 'CHAVE',
      recuperavel: true,
      mensagem: `Não há chave da ${provedor} configurada neste ambiente.`,
    };
  }
  return {
    codigo: 'FALHA',
    recuperavel: false,
    mensagem: `A ${provedor} não conseguiu responder agora.`,
    detalhe: (dentro || bruto).slice(0, 240),
  };
}

/* ─────────────────────────── geração ─────────────────────────── */

/** Uma tentativa num modelo. Erro do provedor sobe já interpretado. */
async function tentarModelo({ lei, artigo, modelo }) {
  let resposta;
  try {
    resposta = await clienteIa.completarTexto({
      system: SISTEMA,
      mensagens: [{ role: 'user', content: montarPrompt({ lei, artigo }) }],
      maxTokens: tetoDe(modelo),
      model: modelo,
    });
  } catch (erro) {
    const info = interpretarErroIa(erro, modelo);
    const e = new Error(info.mensagem);
    Object.assign(e, info, { modelo });
    throw e;
  }

  const ficha = normalizar(extrairJson(resposta.texto, modelo));
  ficha.artigo = artigo.numero;
  ficha.rotulo = artigo.rotulo;
  ficha.gerado = {
    em: new Date().toISOString(),
    modelo,
    versao: VERSAO_FICHA,
    tokensEntrada: resposta.tokensEntrada || 0,
    tokensSaida: resposta.tokensSaida || 0,
  };
  return ficha;
}

/**
 * Gera a ficha do artigo na IA e salva em arquivo.
 *
 * Se o provedor principal recusar por CONTA (sem crédito, chave ruim, modelo inexistente)
 * — não por sobrecarga ou limite —, tenta o modelo reserva do outro provedor. O modelo
 * que de fato escreveu fica carimbado em `gerado.modelo` e aparece na tela.
 *
 * @returns {Promise<object>} ficha normalizada (com `gerado`)
 */
async function gerarFicha({ lei, artigo }) {
  let ficha;
  try {
    ficha = await tentarModelo({ lei, artigo, modelo: MODELO });
  } catch (erro) {
    const podeTrocar =
      erro.recuperavel && MODELO_RESERVA && MODELO_RESERVA !== 'off' && MODELO_RESERVA !== MODELO;
    if (!podeTrocar) throw erro;

    console.warn(
      `⚠️ [leitor-lei] ${MODELO} recusou (${erro.codigo}); tentando ${MODELO_RESERVA}.`
    );
    try {
      ficha = await tentarModelo({ lei, artigo, modelo: MODELO_RESERVA });
      ficha.gerado.reserva = { modelo: MODELO, motivo: erro.codigo };
    } catch (erroReserva) {
      const e = new Error(`${erro.mensagem} A reserva (${MODELO_RESERVA}) também falhou: ${erroReserva.mensagem}`);
      Object.assign(e, { codigo: erro.codigo, recuperavel: false });
      throw e;
    }
  }

  salvarFicha(lei.slug, artigo.numero, ficha);
  return { ...ficha, origem: 'ia' };
}

module.exports = {
  lerFicha,
  salvarFicha,
  fichasDaLei,
  gerarFicha,
  caminhoFicha,
  interpretarErroIa,
  MODELO,
  MODELO_RESERVA,
  DIR_CACHE,
};
