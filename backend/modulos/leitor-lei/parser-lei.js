/**
 * Leitor de Lei — parser do texto legal cru (.txt do Planalto) → estrutura de leitura.
 *
 * O .txt oficial vem quebrado por linha do HTML (frase cortada no meio, "Art." numa
 * linha e "4º O IBS..." na outra). Aqui isso vira:
 *
 *   { meta, sumario: [nós LIVRO/TÍTULO/CAPÍTULO/SEÇÃO/SUBSEÇÃO], artigos: [ { blocos } ] }
 *
 * Cada artigo é uma lista de BLOCOS tipados (caput, paragrafo, inciso, alinea, item),
 * um por linha na tela — é o que dá a leitura "de livro" do PDF do estudo.
 *
 * Sem dependência externa e sem I/O de rede: só fs + regex.
 */
'use strict';

const fs = require('fs');

/* ─────────────────────────── marcadores ─────────────────────────── */

/**
 * LIVRO I · TÍTULO II · CAPÍTULO III · Seção IV · Subseção V.
 * Aceita título na linha seguinte (Planalto) OU na mesma linha após traço
 * (`Seção I - Dos Bares…` — formato CGIBS/Decreto). Exige número romano/ÚNICO
 * logo após o tipo — "Seção, as operações…" (continuação de frase) NÃO casa.
 */
const RE_HEADING =
  /^(LIVRO|TÍTULO|CAPÍTULO|SEÇÃO|SUBSEÇÃO|Livro|Título|Capítulo|Seção|Subseção)\s+([IVXLCDM]{1,7}|ÚNICO|ÚNICA|Único|Única)(?:\s*[-–—]\s*(.*))?$/;

/** "Art. 4º", "Art. 26.", "Art. 3o-A." e "Art. 1.044.". */
const RE_ART_INICIO = /^Art\.?\s*((?:\d{1,3}(?:\.\d{3})+)|\d+)\s*[ºo°]?\s*(-\s*[A-Z])?\.?\s*(.*)$/;
const RE_ART_TEM_NUM = /^Art\.?\s*\d/;
/** Linha que só tem o marcador do artigo (índice do Planalto) — não é artigo. */
const RE_ART_VAZIO = /^Art\.\s*\d+\s*[ºo°]?(\s*-\s*[A-Z])?\.?$/;

/** "§ 1º", "§ 1º-A", "Parágrafo único". */
const RE_PARAGRAFO = /^(§\s*\d+\s*[ºo°]?(?:\s*-\s*[A-Z])?\.?|Par[áa]grafo\s+[úu]nico\.?)\s*(.*)$/;

/** "I -", "XIV –", "II." (inciso romano). */
const RE_INCISO = /^([IVXLCDM]{1,7})\s*[-–—.]\s*(.*)$/;

/** "a)", "b-1)" (alínea). */
const RE_ALINEA = /^([a-z](?:-\d)?)\)\s*(.*)$/;

/** "1.", "2." (item de alínea). */
const RE_ITEM = /^(\d{1,2})\.\s+(\S.*)$/;

/** Notas do Planalto: "(Incluído pela Lei ...)", "(Vide ...)", "(Redação dada ...)". */
const RE_NOTA_LINHA = /^\((Inclu[íi]d[oa]|Redação\s+dada|Vide|Revogad[oa]|Produção\s+de\s+efeitos?|Vigência)[^)]*\)?\.?$/i;
const RE_NOTA_FIM = /\s*\((?:Inclu[íi]d[oa]|Redação\s+dada|Vide|Revogad[oa]|Produção\s+de\s+efeitos?|Vigência)[^()]*\)\s*$/i;

/** Cauda de metadado do Planalto grudada no texto ("… Produção de efeitos"). */
const RE_META_CAUDA = /\s*\(?\s*(Produção\s+de\s+efeitos?|Vigência|Regulamento|Texto\s+compilado|Mensagem\s+de\s+veto)\s*\)?\s*$/i;

/** Linha de pontilhado do Planalto = trecho omitido. */
const RE_OMISSAO = /^[.\s·—–-]{10,}$/;

/** Lixo de cabeçalho da página do Planalto. */
const RE_LIXO = /^(Presid[êe]ncia|da Rep[úu]blica|Casa Civil|Secretaria Especial[^]*|Subchefia[^]*|Mensagem de veto|Vig[êe]ncia|Texto compilado|Produção de efeitos|Este texto n[ãa]o substitui[^]*|\*+)$/i;

/** Fecho da lei (assinaturas) — daqui pra frente não há mais artigo válido. */
const RE_FECHO = /^Bras[íi]lia,\s+\d/;

const TIPO_ORDEM = { LIVRO: 1, TÍTULO: 2, CAPÍTULO: 3, SEÇÃO: 4, SUBSEÇÃO: 5 };

/* ─────────────────────────── helpers ─────────────────────────── */

/** Aspas/travessões que o Planalto exporta em CP-1252 e chegam como controle C1. */
const CP1252 = {
  '\u0091': '\u2018', '\u0092': '\u2019', '\u0093': '\u201c', '\u0094': '\u201d',
  '\u0085': '\u2026', '\u0096': '\u2013', '\u0097': '\u2014', '\u0095': '\u2022',
};

function limpar(s) {
  return String(s || '')
    .replace(/ /g, ' ')
    .replace(/[\u0085\u0091-\u0097]/g, (c) => CP1252[c] || '')
    // resto do bloco C1 + controles ASCII = lixo de conversão, some
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\u009F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizarTipo(t) {
  const up = String(t || '').toUpperCase();
  return TIPO_ORDEM[up] ? up : up;
}

/**
 * Linha curta que parece TÍTULO de bloco ("Adicional do Imposto de Renda") e não
 * continuação de frase cortada — continuação quase sempre termina em conectivo.
 */
function pareceTitulo(t) {
  const s = String(t || '').trim();
  if (!s || s.length > 80) return false;
  if (/[,;:(\[\u201c"]$/.test(s)) return false;
  // "Art. 2º Para fins deste Regulamento, consideram-se: (" não é título: é artigo aberto
  if (RE_ART_TEM_NUM.test(s) || RE_PARAGRAFO.test(s)) return false;
  return !/\b(?:de|da|do|das|dos|e|ou|a|o|as|os|no|na|nos|nas|em|para|por|pelo|pela|com|que|se|ao|aos|à|às|um|uma|seu|sua|nesta|desta|deste|neste|sobre|entre)$/i.test(s);
}

/** Tira as caudas de metadado do Planalto ("… Produção de efeitos Produção de efeitos"). */
function semCauda(texto) {
  let t = limpar(texto);
  while (RE_META_CAUDA.test(t)) t = limpar(t.replace(RE_META_CAUDA, ''));
  return t;
}

/** Termina em pontuação de fim? Se não, a próxima linha é continuação (mesmo após linha vazia). */
function fechado(texto) {
  return /[.;:!?][\u201d\u2019"')\]]?$/.test(String(texto || '').trim());
}

/** Rótulo curto do artigo ("Art. 4º"). */
function rotuloArtigo(numero) {
  const n = Number(String(numero).replace(/\D/g, ''));
  const exibido = String(numero).replace(/^(\d{4,})(.*)$/, (_, algarismos, sufixo) =>
    `${algarismos.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${sufixo}`
  );
  return `Art. ${exibido}${n && n <= 9 ? 'º' : ''}`;
}

/** Separa a nota do Planalto grudada no fim do texto. */
function destacarNota(texto) {
  let t = texto;
  const notas = [];
  let m;
  while ((m = RE_NOTA_FIM.exec(t))) {
    notas.unshift(limpar(m[0]).replace(/^\(|\)$/g, ''));
    t = t.slice(0, m.index);
  }
  return {
    texto: limpar(t).replace(
      /RBT12\s*x\s*Aliq\s*-\s*PD,\s*em que:\s*RBT12/i,
      '(RBT12 x Aliq - PD) / RBT12, em que:'
    ),
    notas,
  };
}

/* ─────────────────────────── passo 1: linhas ─────────────────────────── */

/**
 * Junta as linhas quebradas do Planalto em "linhas lógicas" — cada uma começando
 * num marcador (Art./§/inciso/alínea) ou num heading.
 */
function linhasLogicas(texto, { artigoSemFecho = false } = {}) {
  const brutas = String(texto || '')
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => limpar(l));

  const out = [];
  let atual = null;
  let vazioPendente = false;
  /** dentro de uma nota quebrada em linhas, logo depois de um cabeçalho */
  let notaDeHeading = false;

  const empurrar = () => {
    let bruto = atual && atual.texto;
    // A junção de linhas pode produzir "(Produção de efeito) § 24..." mesmo
    // quando nota e dispositivo vieram separados no HTML. Normaliza também aqui,
    // depois que a linha lógica inteira já foi montada.
    const metaAntes = /^\((Produção\s+de\s+efeitos?|Vigência)\)\s+(.+)$/i.exec(bruto || '');
    if (metaAntes) bruto = `${metaAntes[2]} (${metaAntes[1]})`;
    const texto = semCauda(bruto);
    if (texto) out.push({ ...atual, texto });
    atual = null;
  };

  for (let i = 0; i < brutas.length; i++) {
    const bruta = brutas[i];
    const t = bruta.trim();

    if (!t) {
      vazioPendente = true;
      continue;
    }
    if (RE_LIXO.test(t)) {
      vazioPendente = true;
      continue;
    }

    // Nota do Planalto ENTRE o marcador e o título do bloco — o texto compilado faz
    // isso ("LIVRO III / (Incluído pela LC 227, / de 2026) / DAS DEMAIS DISPOSIÇÕES").
    // A nota vem quebrada em 2 linhas, então pula até fechar o parêntese; é isso que
    // mantém o título grudado no heading (senão o bloco vira um heading sem título).
    if (notaDeHeading) {
      if (t.includes(')')) notaDeHeading = false;
      continue;
    }
    if (atual && atual.heading && /^\(/.test(t)) {
      notaDeHeading = !t.includes(')');
      continue;
    }

    // Só abre artigo depois de um bloco fechado (ou logo após heading/nota). Sem isso,
    // uma citação quebrada no meio da frase ("…nos termos do\nart. 966 do Código Civil")
    // viraria "Art. 966" e bagunçaria a numeração da lei inteira.
    const textoAtual = atual ? semCauda(atual.texto) : '';
    const soMarcadorArt = atual && RE_ART_VAZIO.test(textoAtual);
    const podeAbrirArtigo =
      !atual ||
      !!atual.heading ||
      fechado(textoAtual) ||
      soMarcadorArt ||
      // nota do Planalto fecha o bloco tanto quanto um ponto final
      /\)\.?$/.test(textoAtual) ||
      RE_NOTA_LINHA.test(textoAtual) ||
      pareceTitulo(textoAtual);

    // "Art." sozinho: o número está na linha seguinte — cola antes de classificar.
    let linha = t;
    // Em alguns textos compilados a nota de produção de efeitos vem antes do
    // dispositivo na mesma linha. Move a nota para o fim para o marcador voltar a
    // ser reconhecido e continuar visível no bloco.
    const metaAntesDoDispositivo = /^\((Produção\s+de\s+efeitos?|Vigência)\)\s+(.+)$/i.exec(linha);
    if (metaAntesDoDispositivo) {
      linha = `${metaAntesDoDispositivo[2]} (${metaAntesDoDispositivo[1]})`;
    }
    if (/^Art\.$/.test(linha) && podeAbrirArtigo && brutas[i + 1] !== undefined) {
      let j = i + 1;
      while (j < brutas.length && !brutas[j].trim()) j++;
      if (j < brutas.length && /^\d/.test(brutas[j].trim())) {
        linha = `Art. ${brutas[j].trim()}`;
        i = j;
      }
    }
    // O HTML do Planalto também separa o sinal do parágrafo do número
    // ("\u00a7" / "1º-A. Texto"). Recompõe antes de decidir se é um novo bloco.
    if (/^§$/.test(linha)) {
      let j = i + 1;
      while (j < brutas.length && !brutas[j].trim()) j++;
      if (j < brutas.length && /^\d/.test(brutas[j].trim())) {
        linha = `§ ${brutas[j].trim()}`
          .replace(/^(\§\s*\d+\s*[ºo°]?)\s+([A-Z])\./, '$1-$2.');
        i = j;
      }
    }
    // Inciso quebrado em duas linhas ("I" / "- texto"). Sem a recomposição,
    // ele fica colado à nota do dispositivo anterior e perde tipo/marcador.
    if (/^[IVXLCDM]{1,7}$/.test(linha)) {
      let j = i + 1;
      while (j < brutas.length && !brutas[j].trim()) j++;
      if (j < brutas.length && /^[-–—]/.test(brutas[j].trim())) {
        linha = `${linha} ${brutas[j].trim()}`;
        i = j;
      }
    }
    // "CAPÍTULO" numa linha e "II" na outra (quebra do HTML do Planalto).
    if (/^(LIVRO|TÍTULO|CAPÍTULO|SEÇÃO|SUBSEÇÃO|Livro|Título|Capítulo|Seção|Subseção)$/.test(linha)) {
      let j = i + 1;
      while (j < brutas.length && !brutas[j].trim()) j++;
      if (j < brutas.length && /^([IVXLCDM]{1,7}|[ÚU]NICO|[ÚU]nico|[ÚU]nica)\s*[-–—]?\s*$/.test(brutas[j].trim())) {
        linha = `${linha} ${brutas[j].trim()}`;
        i = j;
      }
    }
    // "Parágrafo" / "único." quebrados em duas linhas.
    if (/^Par[áa]grafo$/i.test(linha) && /^[úu]nico/i.test((brutas[i + 1] || '').trim())) {
      linha = `Parágrafo ${brutas[i + 1].trim()}`;
      i += 1;
    }
    // Marcador solto ("I -", "a)", "§ 2º") com o texto na linha seguinte.
    if (/^(?:[IVXLCDM]{1,7}\s*[-–—]|[a-z]\)|§\s*\d+\s*[ºo°]?)$/.test(linha)) {
      let j = i + 1;
      while (j < brutas.length && !brutas[j].trim()) j++;
      if (j < brutas.length) {
        linha = `${linha} ${brutas[j].trim()}`;
        i = j;
      }
    }

    const heading = RE_HEADING.exec(linha);
    const marcadorDeBloco =
      RE_PARAGRAFO.test(linha) ||
      RE_INCISO.test(linha) ||
      RE_ALINEA.test(linha) ||
      RE_ITEM.test(linha);
    const ehMarcador =
      !!heading ||
      (RE_ART_TEM_NUM.test(linha) && (podeAbrirArtigo || artigoSemFecho)) ||
      // Um marcador no meio de frase aberta é remissão ("de que trata o\n§ 3º"),
      // não o começo de um novo parágrafo. Parágrafo/inciso/alínea/item só
      // abre depois de o bloco anterior estar semanticamente fechado.
      (marcadorDeBloco && podeAbrirArtigo) ||
      RE_NOTA_LINHA.test(linha) ||
      RE_OMISSAO.test(linha) ||
      RE_FECHO.test(linha);

    // Continuação: linha sem marcador cujo bloco anterior ficou aberto (sem pontuação
    // final). Vale mesmo depois de linha em branco — o .txt corta frase no meio.
    if (!ehMarcador && atual && (!vazioPendente || !fechado(atual.texto))) {
      atual.texto += ` ${linha}`;
      vazioPendente = false;
      continue;
    }

    empurrar();
    const tituloMesmaLinha = heading ? limpar(heading[3] || '') : '';
    const prefixoHeading = heading
      ? limpar(`${heading[1]} ${heading[2]}${tituloMesmaLinha ? ' -' : ''}`)
      : '';
    atual = {
      texto: linha,
      linha: i + 1,
      // heading: título pode vir na mesma linha (grupo 3) ou grudar por continuação
      heading: heading
        ? {
            tipo: heading[1],
            numero: heading[2],
            prefixo: prefixoHeading,
            tituloMesmaLinha,
          }
        : null,
    };
    vazioPendente = false;
  }
  empurrar();
  return out;
}

/* ─────────────────────────── passo 2: blocos ─────────────────────────── */

function classificar(linha) {
  const t = linha.texto;

  if (RE_OMISSAO.test(t)) return { tipo: 'omissao', marcador: '', texto: '' };
  if (RE_NOTA_LINHA.test(t)) return { tipo: 'nota', marcador: '', texto: limpar(t.replace(/^\(|\)\.?$/g, '')) };

  let m = RE_PARAGRAFO.exec(t);
  if (m) {
    const marcador = limpar(m[1]).replace(/\.$/, '');
    return { tipo: 'paragrafo', marcador, texto: limpar(m[2]) };
  }

  m = RE_INCISO.exec(t);
  if (m) return { tipo: 'inciso', marcador: `${m[1]} -`, texto: limpar(m[2]) };

  m = RE_ALINEA.exec(t);
  if (m) return { tipo: 'alinea', marcador: `${m[1]})`, texto: limpar(m[2]) };

  m = RE_ITEM.exec(t);
  if (m) return { tipo: 'item', marcador: `${m[1]}.`, texto: limpar(m[2]) };

  return { tipo: 'texto', marcador: '', texto: limpar(t) };
}

/* ─────────────────────────── passo 3: documento ─────────────────────────── */

/**
 * @param {string} texto  conteúdo do .txt
 * @returns {{ abertura: string[], sumario: object[], artigos: object[] }}
 */
function parseLei(texto, opcoes = {}) {
  const linhas = linhasLogicas(texto, opcoes);

  const sumario = [];
  const artigos = [];
  const vistos = new Set();
  const abertura = [];

  /** pilha de contexto estrutural corrente */
  let contexto = [];
  /** filhos já criados por pai — usado para não duplicar cabeçalho republicado */
  const filhosPorPai = new Map();
  let artigo = null;
  let fechouLei = false;
  let seqNo = 0;
  let maiorArtigo = 0;

  const fecharArtigo = () => {
    if (artigo && artigo.blocos.length && !artigos.includes(artigo)) artigos.push(artigo);
    artigo = null;
  };

  for (const linha of linhas) {
    const t = linha.texto;

    if (RE_FECHO.test(t)) {
      fecharArtigo();
      fechouLei = true;
      continue;
    }

    // ── heading estrutural ──
    if (linha.heading && !fechouLei) {
      fecharArtigo();
      const tipo = normalizarTipo(linha.heading.tipo);
      const nivel = TIPO_ORDEM[tipo] || 9;
      // título na mesma linha (CGIBS/Decreto) ou grudado por continuação (Planalto)
      const titulo = linha.heading.tituloMesmaLinha
        ? linha.heading.tituloMesmaLinha
        : limpar(t.slice(linha.heading.prefixo.length));
      contexto = contexto.filter((c) => c.nivel < nivel);
      const paiId = contexto.length ? contexto[contexto.length - 1].id : '';

      // O texto compilado REPUBLICA cabeçalhos alterados por outra lei ("LIVRO III"
      // aparece 2× na LC 214). Mesmo tipo + número + título sob o mesmo pai = o mesmo
      // bloco: reaproveita o nó em vez de duplicar o sumário. Rótulo repetido com
      // título DIFERENTE (Código Civil: "LIVRO I" na Parte Geral e na Especial)
      // continua sendo bloco separado.
      const irmaos = filhosPorPai.get(paiId) || [];
      const existente = irmaos.find(
        (n) => n.tipo === tipo && n.numero === linha.heading.numero && n.titulo === titulo
      );
      if (existente) {
        contexto.push(existente);
        continue;
      }

      const no = {
        id: `n${sumario.length + 1}`,
        tipo,
        numero: linha.heading.numero,
        titulo,
        nivel,
        rotulo: `${tipo === 'SEÇÃO' ? 'Seção' : tipo === 'SUBSEÇÃO' ? 'Subseção' : tipo} ${linha.heading.numero}`,
        artigos: [],
      };
      no.caminho = [...contexto.map((c) => c.id), no.id];
      irmaos.push(no);
      filhosPorPai.set(paiId, irmaos);
      contexto.push(no);
      sumario.push(no);
      continue;
    }

    // ── início de artigo ──
    if (RE_ART_TEM_NUM.test(t) && !fechouLei &&
        (!opcoes.artigosProprios || opcoes.artigosProprios.includes(
          t.match(RE_ART_INICIO)?.slice(1, 3).join('').replace(/[.\s]/g, '')
        ))) {
      const m = RE_ART_INICIO.exec(t);
      if (!m) continue;
      const numeroBase = m[1].replace(/\./g, '');
      const sufixo = m[2] ? m[2].replace(/\s+/g, '') : '';
      const numero = `${numeroBase}${sufixo}`;
      const caput = limpar(m[3]);

      fecharArtigo();

      // O texto consolidado do Planalto mantém redações históricas consecutivas
      // com o mesmo marcador (Art. 18 antigo, intermediário e vigente, por exemplo).
      // Nesse caso a última ocorrência consecutiva é a redação consolidada que o
      // leitor deve exibir. Uma repetição depois de a numeração avançar continua sendo
      // transcrição de artigo de OUTRA lei e permanece fora do índice.
      const base = parseInt(numeroBase, 10);
      const { texto: txtCaput, notas: notasCaput } = destacarNota(caput);
      if (vistos.has(numero) || (Number.isFinite(base) && base < maiorArtigo)) {
        // "Art. 8o" veio antes vazio (linha de índice do Planalto) e agora veio com
        // texto: preenche aquele em vez de perder o artigo.
        const anterior = artigos.find((a) => a.numero === numero);
        const vazio = anterior && anterior.blocos.length === 1 && !anterior.blocos[0].texto;
        if (vazio && txtCaput) {
          anterior.blocos[0] = { tipo: 'caput', marcador: '', texto: txtCaput, notas: notasCaput };
          artigo = anterior;
        } else if (
          anterior &&
          artigos[artigos.length - 1] === anterior &&
          Number.isFinite(base) &&
          base === maiorArtigo
        ) {
          // Nova redação do mesmo artigo ainda dentro da sequência consolidada.
          // Substitui também os parágrafos da versão anterior: os blocos seguintes
          // pertencem à redação que acabou de começar.
          artigo = {
            ...anterior,
            blocos: [{ tipo: 'caput', marcador: '', texto: txtCaput, notas: notasCaput }],
          };
          artigos[artigos.length - 1] = artigo;
        } else {
          artigo = null;
        }
        continue;
      }
      vistos.add(numero);
      if (Number.isFinite(base)) maiorArtigo = Math.max(maiorArtigo, base);

      seqNo += 1;
      artigo = {
        seq: seqNo,
        numero,
        rotulo: rotuloArtigo(numero),
        // `id` vai junto porque rótulo repete: o Código Civil tem "LIVRO III" na Parte
        // Geral E na Parte Especial. Só o id identifica o bloco sem ambiguidade.
        caminho: contexto.map((c) => ({ id: c.id, tipo: c.tipo, rotulo: c.rotulo, titulo: c.titulo })),
        blocos: [{ tipo: 'caput', marcador: '', texto: txtCaput, notas: notasCaput }],
      };
      for (const c of contexto) c.artigos.push(numero);
      continue;
    }

    if (!artigo) {
      if (!fechouLei && !sumario.length && limpar(t)) abertura.push(limpar(t));
      continue;
    }

    const bloco = classificar(linha);
    if (bloco.tipo === 'nota') {
      const ultimo = artigo.blocos[artigo.blocos.length - 1];
      if (ultimo) (ultimo.notas = ultimo.notas || []).push(bloco.texto);
      continue;
    }
    const { texto: txt, notas } = destacarNota(bloco.texto);
    const novoBloco = { ...bloco, texto: txt, notas };
    const ultimo = artigo.blocos[artigo.blocos.length - 1];
    if (
      novoBloco.tipo === 'paragrafo' &&
      ultimo?.tipo === 'paragrafo' &&
      ultimo.marcador === novoBloco.marcador
    ) {
      // Redações sucessivas do mesmo parágrafo aparecem uma logo após a outra
      // no texto compilado. A última é a consolidada; manter as anteriores faria
      // o leitor apresentar regras incompatíveis como se vigorassem juntas.
      artigo.blocos[artigo.blocos.length - 1] = novoBloco;
    } else {
      artigo.blocos.push(novoBloco);
    }
  }
  fecharArtigo();

  // artigos ficam em ordem numérica (o .txt já vem assim, mas garante)
  artigos.sort((a, b) => {
    const na = parseInt(a.numero, 10);
    const nb = parseInt(b.numero, 10);
    if (na !== nb) return na - nb;
    return String(a.numero).localeCompare(String(b.numero));
  });

  return { abertura: abertura.slice(0, 12), sumario, artigos, anexos: parseAnexos(texto) };
}

/* ─────────────────────────── anexos ─────────────────────────── */

function romano(numero) {
  const valores = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'],
    [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ];
  let restante = numero;
  return valores.map(([valor, letra]) => {
    const quantidade = Math.floor(restante / valor);
    restante %= valor;
    return letra.repeat(quantidade);
  }).join('');
}

/**
 * Os anexos ficam depois do fecho da lei e não são artigos. O Planalto ainda intercala,
 * nos anexos XVIII a XXIII da LC 214, anexos da LC 123 que estão sendo substituídos.
 * Por isso a fronteira é a sequência romana crescente da própria norma, não qualquer
 * linha que comece por "ANEXO".
 */
function parseAnexos(texto) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n').map(limpar);
  const marcadores = [];
  // Começa no fecho da própria norma. Antes dele há centenas de remissões em linhas
  // isoladas ("Anexo II") que não são cabeçalhos e não podem abrir uma seção.
  const primeiroFecho = linhas.findIndex((linha) => RE_FECHO.test(linha));
  let cursor = primeiroFecho >= 0 ? primeiroFecho : 0;

  for (let numero = 1; numero <= 80; numero += 1) {
    const numeral = romano(numero);
    let achado = -1;
    let cabecalho = '';
    for (let i = cursor; i < linhas.length; i += 1) {
      const linha = linhas[i];
      const completo = new RegExp(`^ANEXO\\s+${numeral}(?:\\s+(.+))?$`, 'i').exec(linha);
      const quebrado = /^ANEXO$/i.test(linha) && String(linhas[i + 1] || '').toUpperCase() === numeral;
      if (!completo && !quebrado) continue;
      achado = i;
      cabecalho = completo?.[1] || '';
      if (quebrado) i += 1;
      break;
    }
    if (achado < 0) break;
    marcadores.push({ numero: numeral, indice: achado, cabecalho });
    cursor = achado + 1;
  }

  return marcadores.map((marcador, indice) => {
    const proximoFecho = linhas.findIndex((linha, linhaIndice) =>
      linhaIndice > marcador.indice && RE_FECHO.test(linha)
    );
    const fim = marcadores[indice + 1]?.indice
      ?? (proximoFecho >= 0 ? proximoFecho : linhas.length);
    let inicio = marcador.indice + 1;
    if (/^ANEXO$/i.test(linhas[marcador.indice]) && linhas[inicio] === marcador.numero) inicio += 1;
    const conteudo = linhas.slice(inicio, fim).filter(Boolean);
    if (marcador.cabecalho) conteudo.unshift(marcador.cabecalho);

    const indiceItem = conteudo.findIndex((linha) => /^ITEM$/i.test(linha));
    let tituloLinhas = [];
    let colunas = [];
    let itens = [];
    if (indiceItem >= 0) {
      tituloLinhas = conteudo.slice(0, indiceItem);
      let primeiroItem = indiceItem + 1;
      while (primeiroItem < conteudo.length && !/^1$/.test(conteudo[primeiroItem])) primeiroItem += 1;
      colunas = ['ITEM', ...conteudo.slice(indiceItem + 1, primeiroItem)];
      const linhasItens = conteudo.slice(primeiroItem);
      let atual = null;
      for (const linha of linhasItens) {
        if (/^\d+$/.test(linha)) {
          if (atual) itens.push(atual);
          atual = { numero: linha, linhas: [] };
        } else if (atual) {
          atual.linhas.push(linha);
        }
      }
      if (atual) itens.push(atual);

      const temNbs = colunas.some((coluna) => /^NBS$/i.test(coluna));
      itens = itens.map((item) => {
        const linhasItem = [...item.linhas];
        const ultima = linhasItem[linhasItem.length - 1] || '';
        const classificacao = temNbs && /^\d\.\d[\d.]*$/.test(ultima) ? linhasItem.pop() : null;
        return {
          numero: item.numero,
          descricao: linhasItem.join(' '),
          classificacao,
          texto: item.linhas.join(' '),
        };
      });
    } else {
      // Sem tabela ITEM (por exemplo, anexos de cronograma): o texto continua integral.
      tituloLinhas = conteudo.slice(0, Math.min(3, conteudo.length));
    }

    return {
      numero: marcador.numero,
      rotulo: `Anexo ${marcador.numero}`,
      titulo: tituloLinhas.join(' '),
      colunas,
      itens,
      linhas: conteudo,
      texto: conteudo.join('\n'),
    };
  });
}

/** Título curto do artigo pra listar no índice (primeiras palavras do caput). */
function tituloCurto(artigo, max = 72) {
  const caput = (artigo.blocos.find((b) => b.tipo === 'caput') || {}).texto || '';
  const limpo = caput.replace(/^\s*/, '');
  if (limpo.length <= max) return limpo;
  const corte = limpo.slice(0, max);
  const ultimo = corte.lastIndexOf(' ');
  return `${corte.slice(0, ultimo > 30 ? ultimo : max)}…`;
}

/** Texto plano do artigo (pra mandar pra IA). */
function artigoParaTexto(artigo) {
  return artigo.blocos
    .filter((b) => b.tipo !== 'omissao')
    .map((b) => {
      if (b.tipo === 'caput') return `${artigo.rotulo} ${b.texto}`;
      return `${b.marcador} ${b.texto}`.trim();
    })
    .join('\n');
}

/* ─────────────────────────── cache por arquivo ─────────────────────────── */

const _cache = new Map();

/** Lê e parseia o .txt, com cache invalidado por mtime. */
function parseArquivo(caminho) {
  const st = fs.statSync(caminho);
  const chave = `${caminho}:${st.mtimeMs}:${st.size}`;
  const hit = _cache.get(caminho);
  if (hit && hit.chave === chave) return hit.doc;

  const nome = String(caminho || '').split(/[\\/]/).pop();
  const artigoSemFecho = nome === 'DECRETO_LEI_1598_1977.txt' || nome === 'DECRETO_9580_2018.txt';
  // Na LC 236, o art. 1º transcreve dispositivos do CTN (inclusive 208-A a J
  // sem aspas individuais). Eles pertencem ao art. 1º, não ao índice desta lei.
  const artigosProprios = nome === 'LC_236_2026.txt' ? ['1', '2', '3'] : null;
  const doc = parseLei(fs.readFileSync(caminho, 'utf8'), { artigoSemFecho, artigosProprios });
  _cache.set(caminho, { chave, doc });
  return doc;
}

module.exports = {
  parseLei,
  parseArquivo,
  tituloCurto,
  artigoParaTexto,
  rotuloArtigo,
  parseAnexos,
  /** Só para depurar a junção de linhas quebradas do Planalto. */
  _linhasLogicas: linhasLogicas,
};
