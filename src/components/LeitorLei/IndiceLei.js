'use client';

import { useMemo, useState, useEffect } from 'react';

/**
 * Coluna da esquerda — o sumário da lei (Livro → Título → Capítulo → Seção) com os
 * artigos pendurados no bloco a que pertencem, e uma busca por número ou assunto.
 *
 * Marca ● o artigo que já tem tradução, ◆ o que tem estudo auditado (a base auditada, para
 * quem é cliente) e ✓ o que você marcou como lido.
 *
 * O filtro no topo troca **o universo e a organização** da coluna:
 *
 *   Todos    a lei inteira, na hierarquia dela (LIVRO → TÍTULO → CAPÍTULO → SEÇÃO)
 *   Estudos  só os artigos estudados, agrupados por assunto
 *
 * São dois sumários diferentes porque respondem a perguntas diferentes: um é "onde este
 * artigo mora na lei", o outro é "o que já estudamos". Ler estudo dentro de
 * LIVRO/CAPÍTULO obrigaria a atravessar capítulo sem nenhum artigo estudado.
 *
 * No modo Estudos são assuntos em ordem alfabética e nada mais — sem a prioridade
 * P0/P1/P2 da auditoria, que é critério interno de fila e não diz nada a quem lê.
 *
 * A árvore é a mesma nos dois modos — muda só o sumário que a alimenta.
 */

/**
 * Chave do bloco onde o artigo mora = id do nó mais fundo do caminho.
 * Rótulo não serve: o Código Civil tem "LIVRO III" duas vezes (Parte Geral e Parte
 * Especial) e "Seção I" se repete em quase todo capítulo.
 */
function chaveDoArtigo(artigo) {
  const caminho = artigo.caminho || [];
  return caminho.length ? caminho[caminho.length - 1].id : '';
}

/** Monta a árvore a partir do sumário plano (cada nó traz o próprio nível). */
function montarArvore(sumario, artigos) {
  const porBloco = new Map();
  for (const artigo of artigos) {
    const chave = chaveDoArtigo(artigo);
    if (!porBloco.has(chave)) porBloco.set(chave, []);
    porBloco.get(chave).push(artigo);
  }

  const raiz = [];
  const pilha = [];
  const semBloco = porBloco.get('') || [];

  for (const no of sumario) {
    while (pilha.length && pilha[pilha.length - 1].nivel >= no.nivel) pilha.pop();
    const item = { ...no, filhos: [], artigos: porBloco.get(no.id) || [] };
    if (pilha.length) pilha[pilha.length - 1].filhos.push(item);
    else raiz.push(item);
    pilha.push(item);
  }

  return { raiz, semBloco };
}

/** Um nó tem artigo em algum lugar abaixo dele? (evita galho vazio na tela) */
function temArtigo(no) {
  return no.artigos.length > 0 || no.filhos.some(temArtigo);
}

/** Quantos artigos moram abaixo do nó — o número que o bloco do estudo mostra. */
function contarArtigos(no) {
  return no.artigos.length + no.filhos.reduce((s, f) => s + contarArtigos(f), 0);
}

function contemArtigo(no, numero) {
  if (no.artigos.some((a) => a.numero === numero)) return true;
  return no.filhos.some((f) => contemArtigo(f, numero));
}

export default function IndiceLei({
  sumario, artigos, atual, lidos, onEscolher, estudoBlocos,
  podeAbrirEstudos = false, onPedirLogin,
}) {
  const [busca, setBusca] = useState('');
  const [abertos, setAbertos] = useState({});
  const [filtro, setFiltro] = useState('todos');

  const comEstudo = useMemo(() => (artigos || []).filter((a) => a.temEstudo).length, [artigos]);

  /* Lei sem estudo nenhum não deve ficar presa num filtro que esvazia a coluna. */
  useEffect(() => {
    if (filtro === 'estudos' && comEstudo === 0) setFiltro('todos');
  }, [filtro, comEstudo]);

  const visiveis = useMemo(
    () => (filtro === 'estudos' ? (artigos || []).filter((a) => a.temEstudo) : artigos || []),
    [filtro, artigos]
  );

  /**
   * No modo Estudos, o sumário é o da auditoria. Ele é sintetizado aqui no mesmo formato
   * plano que `montarArvore` já consome (`{id, rotulo, titulo, nivel}` + `caminho` no
   * artigo), então a árvore, a abertura automática do galho e a busca continuam iguais.
   */
  const { sumarioAtivo, artigosAtivos } = useMemo(() => {
    if (filtro !== 'estudos') return { sumarioAtivo: sumario || [], artigosAtivos: visiveis };

    const porBloco = new Map((estudoBlocos || []).map((b) => [b.id, b]));
    const usados = new Set(visiveis.map((a) => a.estudoBloco).filter((id) => porBloco.has(id)));

    const nos = [...usados]
      .map((id) => porBloco.get(id))
      .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
      .map((b) => ({ id: `bloco:${b.id}`, tipo: 'BLOCO', rotulo: b.nome, titulo: '', nivel: 1 }));

    /* Bloco desconhecido não some: cai num galho próprio, com o rótulo dizendo isso. */
    const orfaos = visiveis.filter((a) => !porBloco.has(a.estudoBloco));
    if (orfaos.length) {
      nos.push({ id: 'bloco:_outros', tipo: 'BLOCO', rotulo: 'Outros artigos', titulo: '', nivel: 1 });
    }

    const comCaminho = visiveis.map((a) => ({
      ...a,
      caminho: [{ id: porBloco.has(a.estudoBloco) ? `bloco:${a.estudoBloco}` : 'bloco:_outros' }],
    }));

    return { sumarioAtivo: nos, artigosAtivos: comCaminho };
  }, [filtro, sumario, visiveis, estudoBlocos]);

  const { raiz, semBloco } = useMemo(
    () => montarArvore(sumarioAtivo, artigosAtivos),
    [sumarioAtivo, artigosAtivos]
  );

  // Abre sozinho o galho onde está o artigo aberto — o leitor nunca se perde.
  useEffect(() => {
    if (!atual) return;
    setAbertos((prev) => {
      const next = { ...prev };
      const marcar = (nos) => {
        for (const no of nos) {
          if (contemArtigo(no, atual)) {
            next[no.id] = true;
            marcar(no.filhos);
          }
        }
      };
      marcar(raiz);
      return next;
    });
  }, [atual, raiz]);

  const termo = busca.trim().toLowerCase();
  const resultados = useMemo(() => {
    if (!termo) return null;
    const soNumero = termo.replace(/[^\d-a-z]/gi, '');
    return visiveis
      .filter((a) => {
        if (a.numero.toLowerCase() === soNumero) return true;
        if (a.numero.toLowerCase().startsWith(soNumero) && /^\d/.test(soNumero)) return true;
        return `${a.rotulo} ${a.titulo}`.toLowerCase().includes(termo);
      })
      .slice(0, 200);
  }, [termo, visiveis]);

  const linhaArtigo = (a) => (
    <li key={a.numero}>
      <button
        type="button"
        className={`llei-indice__art ${a.numero === atual ? 'llei-indice__art--on' : ''}`}
        onClick={() => onEscolher(a.numero)}
        title={a.titulo}
      >
        <span className="llei-indice__num">{a.rotulo}</span>
        <span className="llei-indice__resumo">{a.titulo}</span>
        <span className="llei-indice__flags">
          {lidos?.has(a.numero) && <span className="llei-indice__lido" title="lido">✓</span>}
          {a.temFicha && <span className="llei-indice__ficha" title="já tem tradução">●</span>}
          {a.temEstudo && (
            <span className="llei-indice__estudo" title="tem estudo auditado">◆</span>
          )}
        </span>
      </button>
    </li>
  );

  const renderNo = (no) => {
    if (!temArtigo(no)) return null;
    const aberto = !!abertos[no.id];
    return (
      <li key={no.id} className={`llei-indice__no llei-indice__no--n${no.nivel}`}>
        <button
          type="button"
          className="llei-indice__bloco"
          onClick={() => setAbertos((p) => ({ ...p, [no.id]: !p[no.id] }))}
          aria-expanded={aberto}
        >
          <span className={`llei-indice__seta ${aberto ? 'llei-indice__seta--on' : ''}`}>▸</span>
          <span className="llei-indice__rotulo">{no.rotulo}</span>
          <span className="llei-indice__titulo">{no.titulo}</span>
          {no.tipo === 'BLOCO' && <span className="llei-indice__conta">{contarArtigos(no)}</span>}
        </button>
        {aberto && (
          <>
            {no.artigos.length > 0 && <ul className="llei-indice__arts">{no.artigos.map(linhaArtigo)}</ul>}
            {no.filhos.length > 0 && <ul className="llei-indice__filhos">{no.filhos.map(renderNo)}</ul>}
          </>
        )}
      </li>
    );
  };

  return (
    <aside className={`llei-indice${filtro === 'estudos' ? ' llei-indice--estudos' : ''}`}>
      <div className="llei-indice__busca">
        <input
          type="search"
          className="ui-input"
          placeholder={
            filtro === 'estudos' ? 'Buscar nos artigos com estudo…' : 'Buscar artigo ou assunto…'
          }
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
      </div>

      {/* Só aparece onde há estudo — filtro que esvazia a coluna não é filtro. */}
      {comEstudo > 0 && (
        <div className="llei-indice__filtros" role="group" aria-label="O que listar">
          <button
            type="button"
            className="llei-indice__filtro"
            aria-pressed={filtro === 'todos'}
            onClick={() => setFiltro('todos')}
          >
            Todos <em>{(artigos || []).length}</em>
          </button>
          <button
            type="button"
            className="llei-indice__filtro"
            aria-pressed={filtro === 'estudos'}
            onClick={() => {
              if (!podeAbrirEstudos) {
                onPedirLogin?.();
                return;
              }
              setFiltro('estudos');
            }}
            title={
              podeAbrirEstudos
                ? 'Só os artigos com estudo auditado'
                : 'Entre na plataforma para acessar os estudos auditados'
            }
          >
            Estudos <span className="llei-indice__estudo">◆</span> <em>{comEstudo}</em>
          </button>
        </div>
      )}

      <div className="llei-indice__lista ui-scroll-y">
        {resultados ? (
          resultados.length ? (
            <ul className="llei-indice__arts llei-indice__arts--busca">{resultados.map(linhaArtigo)}</ul>
          ) : (
            <p className="llei-indice__vazio">
              Nada encontrado para “{busca}”
              {filtro === 'estudos' ? ' entre os artigos com estudo' : ''}.
            </p>
          )
        ) : (
          <>
            {semBloco.length > 0 && <ul className="llei-indice__arts">{semBloco.map(linhaArtigo)}</ul>}
            <ul className="llei-indice__raiz">{raiz.map(renderNo)}</ul>
          </>
        )}
      </div>
    </aside>
  );
}
