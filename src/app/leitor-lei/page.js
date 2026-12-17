'use client';

/**
 * 📖 LEITOR DE LEI — a lei em formato de leitura.
 *
 * Três colunas: sumário · o texto oficial (quebrado artigo a artigo, inciso a inciso)
 * · e, à direita, duas leituras do mesmo artigo em abas:
 *
 *   Tradução        o que o artigo quer dizer, gerada por IA e salva em arquivo (público)
 *   Estudo auditado o que a base auditada sustenta sobre ele — tratamento, condições, mapa e
 *                   pendências, vindo da base auditada (só para quem é cliente)
 *
 * A lei é livre; o estudo dela é do cliente. O losango ◆ no índice mostra quais artigos
 * têm estudo, e isso continua público: saber QUE existe não é ter acesso a ele.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import './leitor-lei.css';

import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import IndiceLei from '@/components/LeitorLei/IndiceLei';
import TextoArtigo from '@/components/LeitorLei/TextoArtigo';
import TextoAnexo from '@/components/LeitorLei/TextoAnexo';
import FichaArtigo from '@/components/LeitorLei/FichaArtigo';
import FichaEstudo from '@/components/LeitorLei/FichaEstudo';
import { notificarToast } from '@/components/Toast/Toast';
import { useAuth } from '@/contexts/AuthContext';
import { plataforma } from '@/lib/plataforma';

const LEI_PADRAO = 'lc-214-2025';
const CHAVE_LIDOS = 'leitor-lei:lidos';
/* A aba escolhida acompanha o leitor de artigo em artigo — trocar de artigo não deve
   jogá-lo de volta para a tradução quando ele está estudando. */
const CHAVE_ABA = 'leitor-lei:aba';
const CHAVE_ANALISE_RECOLHIDA = 'leitor-lei:analise-recolhida';

/** Norma publicada nos últimos 45 dias ganha o selo "novo" no seletor. */
const DIAS_NOVO = 45;

function dataCurta(iso) {
  if (!iso) return '';
  const [ano, mes, dia] = String(iso).split('-');
  return dia && mes && ano ? `${dia}/${mes}/${ano}` : '';
}

function ehNova(iso) {
  if (!iso) return false;
  const quando = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(quando.getTime())) return false;
  return (Date.now() - quando.getTime()) / 86400000 <= DIAS_NOVO;
}

/** Mesmo rótulo nas "últimas atualizações" e na categoria — a lei aparece igual nas duas. */
function rotuloDaLei(lei) {
  const partes = [lei.destaque ? `★ ${lei.titulo}` : lei.titulo];
  if (lei.nome) partes.push(`— ${lei.nome}`);
  if (lei.area) partes.push(`· ${lei.area}`);
  if (lei.data) partes.push(`· ${dataCurta(lei.data)}`);
  if (ehNova(lei.data)) partes.push('· novo');
  return partes.join(' ');
}

function lerLidos(slug) {
  try {
    const bruto = localStorage.getItem(`${CHAVE_LIDOS}:${slug}`);
    return new Set(bruto ? JSON.parse(bruto) : []);
  } catch (_) {
    return new Set();
  }
}

function salvarLidos(slug, lidos) {
  try {
    localStorage.setItem(`${CHAVE_LIDOS}:${slug}`, JSON.stringify([...lidos]));
  } catch (_) {
    /* sem localStorage (aba anônima): o progresso só não persiste */
  }
}

export default function LeitorLeiPage() {
  const [grupos, setGrupos] = useState([]);
  const [recentes, setRecentes] = useState([]);
  const [atualizandoNormas, setAtualizandoNormas] = useState(false);
  const [slug, setSlug] = useState(null);
  const [lei, setLei] = useState(null);
  const [sumario, setSumario] = useState([]);
  const [indice, setIndice] = useState([]);
  const [numero, setNumero] = useState(null);
  const [artigo, setArtigo] = useState(null);
  const [anexoNumero, setAnexoNumero] = useState(null);
  const [anexo, setAnexo] = useState(null);
  const [vizinhos, setVizinhos] = useState({ anterior: null, proximo: null });
  const [ficha, setFicha] = useState(null);
  const [conexoes, setConexoes] = useState(null);
  const [continuarEstudo, setContinuarEstudo] = useState(null);
  const [lidos, setLidos] = useState(() => new Set());

  /* aba da coluna da direita: tradução (pública) × estudo auditado (do cliente) */
  const { isAuthenticated, openLoginModal, loading: authLoading } = useAuth();
  const logado = isAuthenticated();
  const [aba, setAba] = useState('traducao');
  const [analiseRecolhida, setAnaliseRecolhida] = useState(false);
  const [temEstudo, setTemEstudo] = useState(false);
  const [totalEstudos, setTotalEstudos] = useState(0);
  const [estudoBlocos, setEstudoBlocos] = useState([]);
  const [estudo, setEstudo] = useState(null);
  const [estudoMd, setEstudoMd] = useState(null);
  const [carregandoEstudo, setCarregandoEstudo] = useState(false);
  const [erroEstudo, setErroEstudo] = useState(null);

  const [carregandoLei, setCarregandoLei] = useState(false);
  const [carregandoArtigo, setCarregandoArtigo] = useState(false);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState(null);
  const [erroFicha, setErroFicha] = useState(null);

  /* A aba escolhida sobrevive ao recarregar; sem localStorage, só não persiste. */
  useEffect(() => {
    if (authLoading) return;
    try {
      const salva = localStorage.getItem(CHAVE_ABA);
      if (salva === 'estudo' && logado) setAba('estudo');
      else setAba('traducao');
    } catch (_) {
      /* aba anônima */
    }
  }, [authLoading, logado]);

  useEffect(() => {
    try {
      setAnaliseRecolhida(localStorage.getItem(CHAVE_ANALISE_RECOLHIDA) === '1');
    } catch (_) {
      /* sem localStorage: inicia aberta */
    }
  }, []);

  const escolherAba = useCallback((qual) => {
    if (qual === 'estudo' && !logado) {
      openLoginModal();
      return;
    }
    setAnaliseRecolhida(false);
    setAba(qual);
    try {
      localStorage.setItem(CHAVE_ABA, qual);
      localStorage.setItem(CHAVE_ANALISE_RECOLHIDA, '0');
    } catch (_) {
      /* aba anônima */
    }
  }, [logado, openLoginModal]);

  const alternarAnalise = useCallback(() => {
    setAnaliseRecolhida((anterior) => {
      const proximo = !anterior;
      try {
        localStorage.setItem(CHAVE_ANALISE_RECOLHIDA, proximo ? '1' : '0');
      } catch (_) {
        /* sem localStorage: conserva apenas nesta navegação */
      }
      return proximo;
    });
  }, []);

  /* ── catálogo ── */
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch(getApiUrl('/api/leitor-lei/leis'), { headers: getApiHeaders() });
        if (!res.ok) throw new Error('Não foi possível carregar as leis');
        const json = await res.json();
        if (!vivo) return;
        setGrupos(json.grupos || []);
        setRecentes(json.recentes || []);

        const url = new URL(window.location.href);
        const daUrl = url.searchParams.get('lei');
        const todas = (json.grupos || []).flatMap((g) => g.leis);
        const escolhida =
          todas.find((l) => l.slug === daUrl)?.slug ||
          todas.find((l) => l.slug === LEI_PADRAO)?.slug ||
          todas[0]?.slug ||
          null;
        setSlug(escolhida);
      } catch (e) {
        if (vivo) setErro(e.message);
      }
    })();
    return () => {
      vivo = false;
    };
  }, []);

  /* ── lei escolhida: sumário + índice ── */
  useEffect(() => {
    if (!slug) return undefined;
    let vivo = true;
    setCarregandoLei(true);
    setErro(null);
    (async () => {
      try {
        const res = await fetch(getApiUrl(`/api/leitor-lei/leis/${slug}`), { headers: getApiHeaders() });
        if (!res.ok) throw new Error('Não foi possível abrir esta lei');
        const json = await res.json();
        if (!vivo) return;
        setLei(json.lei);
        setSumario(json.sumario || []);
        setIndice(json.artigos || []);
        setTotalEstudos(json.totalEstudos || 0);
        setEstudoBlocos(json.estudo?.blocos || []);
        setLidos(lerLidos(slug));

        const url = new URL(window.location.href);
        const daUrl = url.searchParams.get('lei') === slug ? url.searchParams.get('art') : null;
        const anexoDaUrl = url.searchParams.get('lei') === slug ? url.searchParams.get('anexo') : null;
        const existeAnexo = (json.anexos || []).some((item) => item.numero === anexoDaUrl);
        const existe = (json.artigos || []).some((a) => a.numero === daUrl);
        setAnexoNumero(existeAnexo ? anexoDaUrl : null);
        setNumero(existeAnexo ? null : existe ? daUrl : json.artigos?.[0]?.numero || null);
      } catch (e) {
        if (vivo) setErro(e.message);
      } finally {
        if (vivo) setCarregandoLei(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [slug]);

  const abrirArtigo = useCallback((alvo) => {
    setAnexoNumero(null);
    setAnexo(null);
    setNumero(alvo);
  }, []);

  /* ── artigo aberto ── */
  useEffect(() => {
    if (!slug || !numero) return undefined;
    let vivo = true;
    setCarregandoArtigo(true);
    setErroFicha(null);
    setConexoes(null);
    setContinuarEstudo(null);
    setEstudo(null);
    setEstudoMd(null);
    setErroEstudo(null);
    (async () => {
      try {
        const res = await fetch(getApiUrl(`/api/leitor-lei/leis/${slug}/artigos/${numero}`), {
          headers: getApiHeaders(),
        });
        if (!res.ok) throw new Error('Não foi possível abrir este artigo');
        const json = await res.json();
        if (!vivo) return;
        setArtigo(json.artigo);
        setVizinhos({ anterior: json.anterior, proximo: json.proximo });
        setFicha(json.ficha || null);
        setTemEstudo(!!json.temEstudo);
        setConexoes(json.conexoes || null);
        setContinuarEstudo(json.continuarEstudo || null);
        const url = new URL(window.location.href);
        url.searchParams.set('lei', slug);
        url.searchParams.set('art', numero);
        url.searchParams.delete('anexo');
        window.history.replaceState(null, '', url);
        document.querySelector('.llei-leitura')?.scrollTo({ top: 0 });
        document.querySelector('.llei-ficha-col')?.scrollTo({ top: 0 });
      } catch (e) {
        if (vivo) setErro(e.message);
      } finally {
        if (vivo) setCarregandoArtigo(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [slug, numero]);

  /* ── anexo aberto: unidade integral, inclusive tabelas extensas ── */
  useEffect(() => {
    if (!slug || !anexoNumero) return undefined;
    let vivo = true;
    setCarregandoArtigo(true);
    setErro(null);
    (async () => {
      try {
        const res = await fetch(getApiUrl(`/api/leitor-lei/leis/${slug}/anexos/${anexoNumero}`), {
          headers: getApiHeaders(),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Não foi possível abrir este anexo');
        if (!vivo) return;
        setAnexo(json.anexo);
        setVizinhos({ anterior: json.anterior, proximo: json.proximo });
        const url = new URL(window.location.href);
        url.searchParams.set('lei', slug);
        url.searchParams.delete('art');
        url.searchParams.set('anexo', anexoNumero);
        window.history.replaceState(null, '', url);
        document.querySelector('.llei-leitura')?.scrollTo({ top: 0 });
      } catch (e) {
        if (vivo) setErro(e.message);
      } finally {
        if (vivo) setCarregandoArtigo(false);
      }
    })();
    return () => { vivo = false; };
  }, [slug, anexoNumero]);

  /* ── o estudo auditado ──
     Só busca quando o leitor está de fato na aba, o artigo tem estudo e há sessão. Assim
     visitante não gasta requisição para receber 401, e quem lê só a tradução não paga
     por uma leitura que não pediu. */
  useEffect(() => {
    if (aba !== 'estudo' || !temEstudo || !logado || !slug || !numero) return undefined;
    if (estudo && estudo.artigo === String(numero).toUpperCase()) return undefined;

    let vivo = true;
    setCarregandoEstudo(true);
    setErroEstudo(null);
    (async () => {
      try {
        const res = await fetch(getApiUrl(`/api/leitor-lei/leis/${slug}/artigos/${numero}/estudo`), {
          headers: getApiHeaders(),
        });
        if (res.status === 401 || res.status === 403) {
          throw new Error('Entre na sua conta para abrir o estudo auditado.');
        }
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || 'Não foi possível abrir o estudo deste artigo.');
        if (vivo) {
          setEstudo(json.estudo);
          setEstudoMd(json.markdown || null);
        }
      } catch (e) {
        if (vivo) setErroEstudo(e.message);
      } finally {
        if (vivo) setCarregandoEstudo(false);
      }
    })();
    return () => {
      vivo = false;
    };
  }, [aba, temEstudo, logado, slug, numero, estudo]);

  /* ── navegação por teclado (← →), como virar página ── */
  useEffect(() => {
    const aoTeclar = (e) => {
      const alvo = e.target;
      if (alvo && /^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) return;
      if (e.key === 'ArrowLeft' && vizinhos.anterior) {
        if (anexoNumero) setAnexoNumero(vizinhos.anterior.numero);
        else abrirArtigo(vizinhos.anterior.numero);
      }
      if (e.key === 'ArrowRight' && vizinhos.proximo) {
        if (anexoNumero) setAnexoNumero(vizinhos.proximo.numero);
        else abrirArtigo(vizinhos.proximo.numero);
      }
    };
    window.addEventListener('keydown', aoTeclar);
    return () => window.removeEventListener('keydown', aoTeclar);
  }, [vizinhos, anexoNumero, abrirArtigo]);

  const gerarFicha = useCallback(
    async (forcar = false) => {
      if (!slug || !numero) return;
      setGerando(true);
      setErroFicha(null);
      try {
        const res = await fetch(
          getApiUrl(`/api/leitor-lei/leis/${slug}/artigos/${numero}/explicacao${forcar ? '?forcar=1' : ''}`),
          { method: 'POST', headers: getApiHeaders({ 'Content-Type': 'application/json' }) }
        );
        if (res.status === 401 || res.status === 403) {
          throw new Error('Entre na sua conta para gerar a tradução deste artigo.');
        }
        const json = await res.json().catch(() => ({}));
        // `error` já vem tratado pelo backend ("sem créditos", "chave recusada"…).
        if (!res.ok) throw new Error(json.error || 'Não foi possível gerar a tradução agora.');
        setFicha(json.ficha);
        setIndice((prev) => prev.map((a) => (a.numero === numero ? { ...a, temFicha: true } : a)));
      } catch (e) {
        setErroFicha(e.message);
      } finally {
        setGerando(false);
      }
    },
    [slug, numero]
  );

  const alternarLido = useCallback(() => {
    if (!numero) return;
    setLidos((prev) => {
      const next = new Set(prev);
      if (next.has(numero)) next.delete(numero);
      else next.add(numero);
      salvarLidos(slug, next);
      return next;
    });
  }, [numero, slug]);

  const totais = useMemo(() => {
    const comFicha = indice.filter((a) => a.temFicha).length;
    return { artigos: indice.length, fichas: comFicha, lidos: lidos.size, estudos: totalEstudos };
  }, [indice, lidos, totalEstudos]);

  const estudoEhClt = slug === 'clt-decreto-lei-5452-1943';

  const atualizarRegulamentacoes = useCallback(async () => {
    if (!logado) {
      openLoginModal();
      return;
    }
    setAtualizandoNormas(true);
    try {
      const resposta = await fetch(getApiUrl('/api/leitor-lei/atualizar'), {
        method: 'POST',
        headers: getApiHeaders(),
      });
      const resultado = await resposta.json();
      if (!resposta.ok) throw new Error(resultado.error || 'Falha ao consultar as fontes oficiais');

      const catalogoRes = await fetch(getApiUrl('/api/leitor-lei/leis'), { headers: getApiHeaders() });
      const catalogoJson = await catalogoRes.json();
      if (!catalogoRes.ok) throw new Error(catalogoJson.error || 'Falha ao recarregar o catálogo');
      setGrupos(catalogoJson.grupos || []);
      setRecentes(catalogoJson.recentes || []);

      if (resultado.novas?.length) {
        setSlug(resultado.novas[0].slug);
        notificarToast(`${resultado.novas.length} nova(s) regulamentação(ões) importada(s) das fontes oficiais.`);
      } else if (resultado.erros?.length) {
        notificarToast(`Consulta concluída, mas ${resultado.erros.length} fonte(s) ou documento(s) exigem revisão.`, 'erro');
      } else {
        notificarToast('Fontes oficiais consultadas. O catálogo já está atualizado.');
      }
    } catch (erroAtualizacao) {
      notificarToast(erroAtualizacao.message || 'Não foi possível consultar as fontes oficiais.', 'erro');
    } finally {
      setAtualizandoNormas(false);
    }
  }, [logado, openLoginModal]);

  return (
    <div className="llei-page llei-page--wide">
      {/* faixa: qual lei estou lendo + onde estou nela */}
      <header className="ui-strip llei-strip">
        <div className="ui-strip__row">
          <select
            className="ui-input llei-strip__lei"
            value={slug || ''}
            onChange={(e) => setSlug(e.target.value)}
            aria-label="Escolher a lei"
          >
            {recentes.length > 0 && (
              <optgroup label="Últimas atualizações">
                {recentes.map((l) => (
                  <option key={`recente-${l.slug}`} value={l.slug}>
                    {rotuloDaLei(l)}
                  </option>
                ))}
              </optgroup>
            )}
            {grupos.map((g) => (
              <optgroup key={g.chave} label={g.rotulo}>
                {g.leis.map((l) => (
                  <option key={l.slug} value={l.slug}>
                    {rotuloDaLei(l)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>

          <button
            type="button"
            className="ui-btn-ghost llei-atualizar"
            onClick={atualizarRegulamentacoes}
            disabled={atualizandoNormas}
            aria-label={atualizandoNormas ? 'Consultando novas regulamentações' : 'Consultar novas regulamentações'}
            title="Consultar os índices oficiais e importar regulamentações novas"
          >
            <span aria-hidden="true">{atualizandoNormas ? '…' : '↻'}</span>
          </button>

          {lei?.data && (
            <span
              className={`llei-strip__data${ehNova(lei.data) ? ' llei-strip__data--nova' : ''}`}
              title={lei.categoriaRotulo || ''}
            >
              {ehNova(lei.data) ? 'novo · ' : ''}
              {dataCurta(lei.data)}
            </span>
          )}

          {lei?.destaque && (
            <span
              className="llei-strip__destaque"
              title={lei.area ? `Leitura em destaque para ${lei.area}` : 'Norma em destaque'}
            >
              ★ {lei.area || 'Destaque'}
            </span>
          )}

          <span className="ui-strip__spacer" />

          <button
            type="button"
            className="ui-btn-ghost llei-nav"
            onClick={() => vizinhos.anterior && (anexoNumero ? setAnexoNumero(vizinhos.anterior.numero) : abrirArtigo(vizinhos.anterior.numero))}
            disabled={!vizinhos.anterior}
            title={vizinhos.anterior ? `${vizinhos.anterior.rotulo} — ${vizinhos.anterior.titulo}` : ''}
          >
            ◀ {vizinhos.anterior ? vizinhos.anterior.rotulo : 'início'}
          </button>
          <span className="llei-strip__atual">{anexoNumero ? `Anexo ${anexoNumero}` : artigo?.rotulo || '—'}</span>
          <button
            type="button"
            className="ui-btn-ghost llei-nav"
            onClick={() => vizinhos.proximo && (anexoNumero ? setAnexoNumero(vizinhos.proximo.numero) : abrirArtigo(vizinhos.proximo.numero))}
            disabled={!vizinhos.proximo}
            title={vizinhos.proximo ? `${vizinhos.proximo.rotulo} — ${vizinhos.proximo.titulo}` : ''}
          >
            {vizinhos.proximo ? vizinhos.proximo.rotulo : 'fim'} ▶
          </button>

          <span className="ui-strip__sep" />
          <span
            className="llei-strip__contador"
            title={`${totais.artigos} artigos · ${totais.fichas} com tradução · ${totais.estudos} com estudo auditado · ${totais.lidos} marcados como lidos`}
          >
            {totais.artigos} art.
          </span>

          {/* As duas leituras do artigo moram na própria faixa: elas comandam a coluna
              da direita, e uma barra só para elas custava uma linha inteira de altura. */}
          {!anexoNumero && <><span className="ui-strip__sep" />
          <div className="lest-abas" role="tablist" aria-label="Leituras deste artigo">
            <button
              type="button"
              role="tab"
              className="lest-aba"
              aria-selected={aba === 'traducao'}
              onClick={() => escolherAba('traducao')}
              title="O que o artigo quer dizer — tradução gerada por IA"
            >
              Tradução
              {ficha && <span className="lest-aba__marca">●</span>}
            </button>
            <button
              type="button"
              role="tab"
              className="lest-aba"
              aria-selected={aba === 'estudo'}
              onClick={() => escolherAba('estudo')}
              title={
                logado
                  ? 'O que a base auditada sustenta sobre este artigo'
                  : 'Estudo auditado — recurso de cliente'
              }
            >
              Estudo
              {temEstudo && <span className="lest-aba__marca">◆</span>}
            </button>
          </div></>}
          <button
            type="button"
            className="ui-btn-ghost llei-analise-toggle"
            onClick={alternarAnalise}
            aria-expanded={!analiseRecolhida}
            aria-controls="llei-coluna-analise"
            title={analiseRecolhida ? 'Mostrar tradução ou estudo' : 'Recolher tradução ou estudo e ampliar o texto oficial'}
          >
            <span className="llei-panel-icon" aria-hidden="true" />
            {analiseRecolhida ? 'Abrir' : 'Recolher'}
          </button>
        </div>
      </header>

      {erro && <div className="llei-erro">{erro}</div>}

      <div className={`llei-split${analiseRecolhida ? ' llei-split--sem-ficha' : ''}`}>
        <IndiceLei
          sumario={sumario}
          artigos={indice}
          atual={numero}
          lidos={lidos}
          onEscolher={abrirArtigo}
          estudoBlocos={estudoBlocos}
          podeAbrirEstudos={logado}
          onPedirLogin={openLoginModal}
        />

        <section className="llei-leitura ui-scroll-y">
          {carregandoLei || carregandoArtigo ? (
            <div className="ui-loading-centro">Abrindo o texto…</div>
          ) : (
            anexoNumero ? (
              <TextoAnexo
                anexo={anexo}
                lei={lei}
              />
            ) : <TextoArtigo
              artigo={artigo}
              lei={lei}
              lido={numero ? lidos.has(numero) : false}
              conexoes={conexoes}
              continuarEstudo={continuarEstudo}
              onToggleLido={alternarLido}
            />
          )}
        </section>

        <section
          id="llei-coluna-analise"
          className="llei-ficha-col ui-scroll-y"
          hidden={analiseRecolhida}
        >
          {!carregandoArtigo && anexoNumero && (
            <div className="lest-vazio">
              <h2>{anexo?.rotulo || 'Anexo'}</h2>
              <p>O texto integral e todos os itens estão na coluna central. Nenhuma linha foi resumida.</p>
            </div>
          )}
          {!carregandoArtigo && !anexoNumero && aba === 'traducao' && (
            <FichaArtigo
              ficha={ficha}
              artigo={artigo}
              gerando={gerando}
              erro={erroFicha}
              onGerar={() => gerarFicha(false)}
              onRegerar={() => gerarFicha(true)}
            />
          )}

          {!carregandoArtigo && !anexoNumero && aba === 'estudo' && (
            <>
              {!temEstudo && (
                <div className="lest-vazio">
                  <h2>Sem estudo neste artigo</h2>
                  <p>
                    A base cobre {totalEstudos || '—'} artigos desta lei — os marcados com ◆ no índice ao lado.
                    Este não é um deles.
                  </p>
                </div>
              )}

              {temEstudo && !logado && (
                <div className="lest-cadeado">
                  <span className="lest-cadeado__ico" aria-hidden="true">🔒</span>
                  <h2>{estudoEhClt ? 'Estudo da CLT por títulos' : 'Estudo auditado'}</h2>
                  {estudoEhClt ? (
                    <p>
                      A leitura da lei é livre. A organização artigo a artigo pelos títulos oficiais,
                      com recorte, contexto e remissões internas, é conteúdo de {plataforma.nome}.
                    </p>
                  ) : (
                    <p>
                      A leitura da lei é livre. O estudo artigo a artigo — o tratamento, as condições que
                      precisam ser provadas, o mapa de CNAE e as listas de NCM por anexo — é de{' '}
                      {plataforma.nome}.
                    </p>
                  )}
                  <p className="lest-cadeado__hint">
                    {totalEstudos || '—'} artigos desta lei já estudados.
                  </p>
                </div>
              )}

              {temEstudo && logado && carregandoEstudo && (
                <div className="ui-loading-centro">Abrindo o estudo…</div>
              )}

              {temEstudo && logado && erroEstudo && (
                <p className="lest-aviso">{erroEstudo}</p>
              )}

              {temEstudo && logado && !carregandoEstudo && estudoMd && (
                <FichaEstudo
                  markdown={estudoMd}
                  lei={slug}
                  artigo={numero}
                  onAbrirArtigo={setNumero}
                />
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
