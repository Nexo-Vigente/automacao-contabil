/**
 * 📝 O ESTUDO COMO DOCUMENTO — a ficha vira Markdown.
 *
 * Mesmo padrão da Tela da Reforma: o servidor monta o documento e o painel só o exibe.
 * A diferença é o formato — aqui sai **Markdown**, então o mesmo texto que aparece na
 * tela pode ser copiado, colado num estudo ou virar material sem passar por conversão.
 *
 * Por que Markdown e não componentes: a versão em componentes virou cartão dentro de
 * cartão, e cada correção visual mexia em três arquivos. Documento tem uma estrutura só
 * — título, parágrafo, lista, tabela — e o leitor lê em sequência, que é o que um
 * estudante precisa.
 *
 * O que NÃO entra no documento: a tese de cada CNAE (2.600 caracteres × 1.450 linhas no
 * art. 127 — o documento passaria de 3 MB). Ela vira um link `tese:` que o painel resolve
 * sob demanda. Lista grande também não entra inteira: entra a contagem e um link `lista:`.
 *
 * Links próprios, resolvidos pelo painel:
 *   [Art. 148](artigo:148)                      → abre o artigo no Leitor
 *   [a tese](tese:CAMADA::CAMINHO::INDICE)      → carrega e mostra a tese daquela linha
 *   [ver as 651](lista:CAMADA::CAMINHO::ROTULO) → abre a lista longa
 *
 * O separador é `::` e não `|` porque esses links vivem dentro de célula de tabela, e
 * a barra vertical fecharia a célula no meio do endereço.
 */
'use strict';

const mapa = require('./mapa-estudo');
const publicar = require('./publicar');
const { DIR } = require('./ficha-estudo');

/** Até quantos itens de uma lista entram no documento. Acima disso, vira link. */
const LIMITE_NO_DOCUMENTO = 12;

/** Escapa o que quebraria a tabela ou viraria marcação sem querer. */
function celula(v) {
  if (v == null || v === '') return '—';
  return String(v).replace(/\|/g, '\\|').replace(/\n+/g, ' ').trim();
}

function texto(v) {
  if (v == null || v === '') return '';
  return String(v).replace(/\n{3,}/g, '\n\n').trim();
}

function data(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}

/** Colunas que servem de código e de descrição num item de lista. */
const CODIGO = ['forma', 'cnae', 'ncm', 'item', 'anexo', 'inciso'];
const DESCRICAO = ['concla', 'nome', 'descricao', 'nome_completo', 'descricao_orgao', 'item_lc116_nome'];

function primeiroDe(linha, chaves) {
  for (const c of chaves) {
    if (linha[c] != null && linha[c] !== '') return { chave: c, valor: linha[c] };
  }
  return null;
}

/**
 * Uma lista de itens vira tabela. Duas colunas — código e o que ele é — mais o link da
 * tese quando existe. Mais colunas que isso não cabem numa coluna de leitura.
 */
function tabelaDeItens(itens, { camada, caminho }) {
  const linhas = [];
  let temTese = false;

  for (const item of itens) {
    const codigo = primeiroDe(item, CODIGO);
    const descricao = primeiroDe(item, DESCRICAO);
    const tese = item._longos && item._longos.length ? `[a tese](tese:${camada}::${caminho}::${item._i})` : '';
    if (tese) temTese = true;
    linhas.push([celula(codigo && codigo.valor), celula(descricao && descricao.valor), tese]);
  }

  if (!linhas.length) return '';

  const cab = temTese ? '| Código | O que é | |\n|---|---|---|' : '| Código | O que é |\n|---|---|';
  const corpo = linhas
    .map((l) => (temTese ? `| ${l[0]} | ${l[1]} | ${l[2]} |` : `| ${l[0]} | ${l[1]} |`))
    .join('\n');
  return `${cab}\n${corpo}`;
}

/** Uma coleção do mapa vira seção: cada linha com as sub-listas curtas já abertas. */
function secaoDeLista(estudo, m, nivel) {
  const json = carregarCamada(estudo.artigo, m.camada);
  if (!json) return '';

  const fatia = mapa.fatiar(json, m.caminho, { tamanho: 200 });
  if (!fatia) return '';

  const H = '#'.repeat(nivel);
  const partes = [`${H} ${m.rotulo} · ${fatia.total.toLocaleString('pt-BR')}`];

  for (const bruta of fatia.linhas) {
    const linha = publicar.linhaPublica(bruta);
    const codigo = primeiroDe(linha, CODIGO);
    const descricao = primeiroDe(linha, DESCRICAO);

    const cabecalho = [codigo && codigo.valor, descricao && descricao.valor].filter(Boolean).join(' — ');
    const extras = Object.entries(linha)
      .filter(([k, v]) => !k.startsWith('_') && k !== (codigo && codigo.chave) && k !== (descricao && descricao.chave) && v)
      .map(([, v]) => String(v))
      .slice(0, 2);

    if (cabecalho) partes.push(`${'#'.repeat(nivel + 1)} ${cabecalho}`);
    if (extras.length) partes.push(`*${extras.join(' · ')}*`);

    /* Sub-lista curta entra aberta; a longa vira contagem com link. */
    for (const [chave, itens] of Object.entries(linha._inline || {})) {
      partes.push(`**${publicar.rotuloDeLista(chave)} · ${itens.length}**`);
      const tabela = tabelaDeItens(itens, { camada: m.camada, caminho: `${m.caminho}[${bruta._i}].${chave}` });
      if (tabela) partes.push(tabela);
    }
    for (const [chave, qtd] of Object.entries(linha._listas || {})) {
      if ((linha._inline || {})[chave]) continue;
      const rotulo = publicar.rotuloDeLista(chave);
      partes.push(
        `**${rotulo} · ${qtd.toLocaleString('pt-BR')}** — [ver a lista](lista:${m.camada}::${m.caminho}[${bruta._i}].${chave}::${rotulo})`
      );
    }

    if (linha._longos && linha._longos.length) {
      partes.push(`[a tese](tese:${m.camada}::${m.caminho}::${bruta._i})`);
    }
  }

  return partes.join('\n\n');
}

function carregarCamada(artigo, camadaId) {
  try {
    const catalogo = require('./catalogo-estudos');
    const entrada = catalogo.porArtigo(artigo);
    const info = entrada && entrada.camadas[camadaId];
    return info ? mapa.carregar(DIR[camadaId], info.arquivo) : null;
  } catch (_) {
    return null;
  }
}

/** Fator 0 é alíquota zero — "−100%" está certo e não se lê. */
function comoNumero(t) {
  if (!t) return null;
  if (t.fator === 0) return 'Alíquota zero';
  if (t.rotulo) return t.rotulo;
  if (t.reducaoPercentual != null) return `−${t.reducaoPercentual}%`;
  return null;
}

/* ── o documento ──────────────────────────────────────────────────────── */

/**
 * A ficha vira Markdown, em sequência de leitura. Seção sem conteúdo não aparece e não
 * ocupa número — artigo sem mapa de CNAE não ganha um "3" vazio.
 */
function gerar(estudo) {
  const p = [];
  let n = 0;
  const passo = (titulo) => `## ${(n += 1)}. ${titulo}`;

  p.push(`# ${estudo.rotulo} · ${estudo.tema || 'Estudo auditado'}`);
  if (estudo.bloco && estudo.bloco.nome) p.push(`*${estudo.bloco.nome}*`);

  /* 1 — o número */
  if (estudo.tratamento) {
    const t = estudo.tratamento;
    const numero = comoNumero(t);
    const linha = [];
    if (numero) linha.push(`**${numero}**${t.rotuloNota ? ` ${t.rotuloNota}` : ''}`);
    else linha.push('Este artigo não fixa redutor.');
    if (t.fator != null && t.fator !== 0) linha.push(`fator ${String(t.fator).replace('.', ',')}`);
    if (t.tributos && t.tributos.length) linha.push(t.tributos.join(' e '));

    p.push(passo('O que muda'));
    p.push(linha.join(' · '));
    if (t.divergencia) {
      p.push(
        `> As fontes do estudo declaram fatores diferentes para este artigo: ${t.divergencia
          .map((d) => String(d.fator).replace('.', ','))
          .join(' · ')}. A ficha não escolhe entre eles.`
      );
    }
  }

  /* 2 — a tese */
  if ((estudo.posicao && estudo.posicao.length) || (estudo.notas && estudo.notas.length)) {
    p.push(passo('Nossa posição'));
    for (const par of estudo.posicao || []) p.push(texto(par));
    for (const nota of estudo.notas || []) p.push(`**${nota.rotulo}:** ${texto(nota.texto)}`);
  }

  /* 3 — a quem se aplica */
  if ((estudo.anexos && estudo.anexos.length) || (estudo.mapas && estudo.mapas.length)) {
    p.push(passo('A quem se aplica'));

    for (const a of estudo.anexos || []) {
      const efeito = a.fator === 0 ? 'alíquota zero' : a.reducaoPercentual != null ? `−${a.reducaoPercentual}%` : null;
      /* O título do anexo às vezes já traz o efeito e a própria letra — "Alimentos −60%
         (Anexo VII)". Repetir vira "Anexo VII — Alimentos −60% (Anexo VII) · −60%". */
      const tituloLimpo = a.titulo
        ? a.titulo.replace(new RegExp(`\\s*\\(anexo\\s+${a.anexo}\\)`, 'i'), '').trim()
        : null;
      const jaTemEfeito = efeito && tituloLimpo && tituloLimpo.toLowerCase().includes(efeito.toLowerCase());
      p.push(
        `### Anexo ${a.anexo}${tituloLimpo ? ` — ${tituloLimpo}` : ''}${efeito && !jaTemEfeito ? ` · ${efeito}` : ''}`
      );
      if (a.objeto) p.push(texto(a.objeto));

      const cita = [
        a.codigos.ncm ? `${a.codigos.ncm} NCM` : null,
        a.codigos.nbs ? `${a.codigos.nbs} NBS` : null,
        a.codigos.capitulos ? `${a.codigos.capitulos} capítulos da NCM` : null,
      ].filter(Boolean);
      if (cita.length) p.push(`*O anexo cita ${cita.join(', ')}.*`);

      if (a.gates && a.gates.length) {
        p.push('**O que confirmar**');
        p.push(a.gates.map((g) => `- ${texto(g)}`).join('\n'));
      }
      if (a.alerta) p.push(`> ${texto(a.alerta)}`);

      if (a.lista) {
        if (a.lista.linhas <= LIMITE_NO_DOCUMENTO * 4) {
          const json = carregarCamada(estudo.artigo, a.lista.camada);
          const fatia = json && mapa.fatiar(json, a.lista.caminho, { tamanho: 200 });
          if (fatia) {
            p.push(`**${a.lista.rotulo} · ${fatia.total}**`);
            const tabela = tabelaDeItens(fatia.linhas.map(publicar.linhaPublica), {
              camada: a.lista.camada,
              caminho: a.lista.caminho,
            });
            if (tabela) p.push(tabela);
          }
        } else {
          p.push(
            `**${a.lista.rotulo} · ${a.lista.linhas}** — [ver a lista](lista:${a.lista.camada}::${a.lista.caminho}::${a.lista.rotulo})`
          );
        }
      }
    }

    for (const m of estudo.mapas || []) {
      const secao = secaoDeLista(estudo, m, 3);
      if (secao) p.push(secao);
    }
  }

  /* 4 — o que provar */
  if (estudo.condicoes && estudo.condicoes.length) {
    p.push(passo('O que a lei exige provar'));
    p.push(estudo.condicoes.map((c, i) => `${i + 1}. ${c.id ? `**${c.id}.** ` : ''}${texto(c.texto)}`).join('\n'));
    if (estudo.naoImpede && estudo.naoImpede.length) {
      p.push(`**Não impede:** ${estudo.naoImpede.join(' · ')}`);
    }
    if (estudo.excecao) p.push(`**Exceção:** ${texto(estudo.excecao)}`);
  }

  /* 5 — os gates */
  const confirmar = [...(estudo.gates || []), ...((estudo.paraCliente && estudo.paraCliente.documentos) || [])];
  const unicos = [...new Set(confirmar)];
  if (unicos.length) {
    p.push(passo('O que confirmar antes de aplicar'));
    p.push(unicos.map((x) => `- ${texto(x)}`).join('\n'));
  }

  /* 6 — precedência */
  if (estudo.correlacionados && estudo.correlacionados.length) {
    p.push(passo('Artigos que disputam com este'));
    p.push(
      estudo.correlacionados
        .map((c) => {
          const alvo = c.temEstudo ? `[${c.rotulo}](artigo:${c.artigo})` : `**${c.rotulo}**`;
          return `- ${alvo}${c.papeis && c.papeis.length ? ` — ${c.papeis.join(' · ')}` : ''}`;
        })
        .join('\n')
    );
  }

  /* 7 — o que não foi assinado */
  const abertos = [...((estudo.auditoria && estudo.auditoria.limites) || []), ...(estudo.pendencias || [])];
  if (abertos.length) {
    p.push(passo('O que ainda não assinamos'));
    p.push(abertos.map((x) => `- ${texto(x)}`).join('\n'));
  }

  p.push('---');
  const pe = [estudo.fontes.diploma, estudo.rotulo];
  if (estudo.auditoria && estudo.auditoria.ultimaRevisao) pe.push(`revisto em ${data(estudo.auditoria.ultimaRevisao)}`);
  p.push(`*${pe.join(' · ')}*`);
  if (estudo.paraCliente && estudo.paraCliente.disclaimer) p.push(`*${texto(estudo.paraCliente.disclaimer)}*`);

  return p.filter(Boolean).join('\n\n');
}

module.exports = { gerar, LIMITE_NO_DOCUMENTO };
