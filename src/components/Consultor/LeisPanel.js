'use client';

/**
 * LeisPanel — painel da direita: leitura de leis com SELETOR (dropdown) no topo.
 *
 * O quê: abre sempre a Reforma Tributária por padrão; um dropdown no header troca de lei,
 *        com as leis AGRUPADAS por tema (Reforma, Simples, PIS/COFINS, Impostos, Previdência,
 *        Outras) — pulando grupos vazios. Só mostra leis com texto integral.
 * Por quê: ninguém quer rolar uma lista de leis; o dropdown é direto e organizado.
 * Como usar: <LeisPanel onFechar={...} />.
 *
 * Dados: GET /api/leis (lista + flag tem_texto) · GET /api/leis/:id (texto completo).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import LeiFormatada from './LeiFormatada';
import { IconeLei, IconeFechar, IconeSeta } from './icones';

// Grupos por tema (ordem importa). Cada lei cai no 1º que casar; senão "Outras leis".
const GRUPOS = [
  ['Reforma Tributária', ['reforma', 'ibs', 'cbs', 'emenda constitucional']],
  ['Simples Nacional', ['simples', 'microempresa']],
  ['PIS / COFINS', ['pis', 'cofins', 'pasep']],
  ['Impostos', ['iss', 'icms', 'kandir', 'irpj', 'tributário nacional', 'ctn', 'legislação tributária']],
  ['Previdência', ['previdência', 'seguridade', 'benefícios', 'custeio']],
];

function grupoDe(lei) {
  const txt = `${lei.titulo || ''} ${lei.descricao || ''}`.toLowerCase();
  for (const [nome, termos] of GRUPOS) if (termos.some((t) => txt.includes(t))) return nome;
  return 'Outras leis';
}

function agrupar(lista) {
  const mapa = new Map();
  for (const l of lista) {
    const g = grupoDe(l);
    if (!mapa.has(g)) mapa.set(g, []);
    mapa.get(g).push(l);
  }
  const ordem = [...GRUPOS.map((g) => g[0]), 'Outras leis'];
  return ordem.filter((n) => mapa.has(n)).map((n) => ({ nome: n, leis: mapa.get(n) }));
}

// Lei aberta por padrão = a Reforma (regulamentação), senão qualquer "reforma", senão a 1ª.
function escolherPadrao(lista) {
  return lista.find((l) => /regulamenta/i.test(l.titulo || '') && /reforma/i.test(l.titulo || ''))
    || lista.find((l) => /reforma/i.test(`${l.titulo || ''} ${l.descricao || ''}`))
    || lista[0] || null;
}

// Aceita tanto o número cru vindo da tool ("127") quanto a chave usada no DOM
// ("art-127" / "art-18-A"). Mantém painel, destaque e âncora no mesmo formato.
function chaveArtigo(alvo) {
  const valor = String(alvo || '').replace(/^art(?:igo)?[.\s-]*/i, '').replace(/[º°]/g, '');
  const m = valor.match(/(\d+)(?:\s*[-–]\s*([A-Za-z]))?/);
  if (!m) return null;
  return `art-${m[1]}${m[2] ? `-${m[2].toUpperCase()}` : ''}`;
}

export default function LeisPanel({ onFechar, alvo }) {
  const [leis, setLeis] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [menuAberto, setMenuAberto] = useState(false);

  const [leiAberta, setLeiAberta] = useState(null);
  const [carregandoDoc, setCarregandoDoc] = useState(false);
  const [lidas, setLidas] = useState(() => new Set());
  const [destaque, setDestaque] = useState(null); // {artigo, ts} — artigo mirado por uma citação
  const corpoRef = useRef(null);

  // carrega as "lidas" do localStorage
  useEffect(() => {
    try { setLidas(new Set(JSON.parse(localStorage.getItem('ci-consultor-leis-lidas')) || [])); } catch { /* vazio */ }
  }, []);

  function alternarLida(id) {
    setLidas((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      try { localStorage.setItem('ci-consultor-leis-lidas', JSON.stringify([...n])); } catch { /* cota */ }
      return n;
    });
  }

  // abre uma lei pra leitura (busca o texto completo)
  const abrirLei = useCallback(async (lei) => {
    setMenuAberto(false);
    setBusca('');
    setCarregandoDoc(true);
    setLeiAberta({ ...lei, conteudo_texto: null });
    try {
      const res = await fetch(getApiUrl(`/api/leis/${lei.id}`), { headers: getApiHeaders() });
      if (!res.ok) throw new Error('Não foi possível abrir esta lei.');
      setLeiAberta(await res.json());
    } catch (e) {
      setLeiAberta((l) => ({ ...l, conteudo_texto: `_${e.message}_` }));
    } finally {
      setCarregandoDoc(false);
    }
  }, []);

  // carrega a lista (só com texto) e já abre a Reforma por padrão
  useEffect(() => {
    let vivo = true;
    (async () => {
      try {
        const res = await fetch(getApiUrl('/api/leis'), { headers: getApiHeaders() });
        if (!res.ok) throw new Error('Não foi possível carregar as leis.');
        const json = await res.json();
        const lista = (json.categorias?.FEDERAL || []).filter((l) => l.tem_texto !== false);
        if (!vivo) return;
        setLeis(lista);
        const padrao = escolherPadrao(lista);
        if (padrao) abrirLei(padrao);
      } catch (e) {
        if (vivo) setErro(e.message);
      } finally {
        if (vivo) setCarregando(false);
      }
    })();
    return () => { vivo = false; };
  }, [abrirLei]);

  const grupos = useMemo(() => {
    const q = busca.trim().toLowerCase();
    const filtradas = q ? leis.filter((l) => `${l.titulo || ''} ${l.descricao || ''}`.toLowerCase().includes(q)) : leis;
    return agrupar(filtradas);
  }, [leis, busca]);

  // citação clicada no chat (LC 123 / art. 18) → acha a lei pelo número, abre e mira o artigo.
  // CONSERVADOR de propósito: só navega com certeza (número exato + tipo certo). Na dúvida,
  // não faz nada — melhor não mover do que apontar a lei/artigo ERRADO.
  useEffect(() => {
    if (!alvo || !alvo.ts) return;
    const soDig = (v) => String(v ?? '').replace(/\D/g, '');
    const canonTipo = (t) => {
      const s = String(t || '').toLowerCase();
      if (s.includes('complementar') || s === 'lc') return 'LC';
      if (s.includes('emenda') || s === 'ec') return 'EC';
      return String(t || '').toUpperCase();
    };

    if (alvo.leiId != null) {
      const porId = leis.find((l) => String(l.id) === String(alvo.leiId));
      if (porId) {
        if (porId.id !== leiAberta?.id) abrirLei(porId);
        if (alvo.artigo) setDestaque({ artigo: chaveArtigo(alvo.artigo), ts: alvo.ts });
        return;
      }
    }

    const hintTexto = String(alvo.leiHint || '');
    const numeroDiploma = hintTexto.match(/\b(?:LC|LCP|Lei\s+Complementar|EC|Emenda\s+Constitucional|Lei)\s*(?:n[º°o.]?\s*)?(\d+)/i)?.[1];
    const hint = numeroDiploma || (/^\D*\d+\D*$/.test(hintTexto) ? soDig(hintTexto) : '');
    if (!hint) return; // citação sem número (art. solto sem lei) → não arrisca

    const exatas = leis.filter((l) => soDig(l.numero) === hint);
    // 1º: número exato + mesmo tipo (LC/EC). 2º: número exato único (sem ambiguidade).
    const leiMatch = (alvo.tipo && exatas.find((l) => canonTipo(l.tipo) === alvo.tipo))
      || (exatas.length === 1 ? exatas[0] : null);
    if (!leiMatch) return; // sem match confiável → não navega (evita indicar errado)

    if (leiMatch.id !== leiAberta?.id) abrirLei(leiMatch);
    if (alvo.artigo) setDestaque({ artigo: chaveArtigo(alvo.artigo), ts: alvo.ts });
  }, [alvo?.ts, leis, leiAberta?.id, abrirLei]);

  // rola até o artigo depois do texto carregar; o bloco inteiro permanece selecionado.
  useEffect(() => {
    if (!destaque?.artigo || carregandoDoc) return undefined;
    const rolar = setTimeout(() => {
      const el = corpoRef.current?.querySelector(`[data-artigo="${destaque.artigo}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.focus?.({ preventScroll: true });
      }
    }, 120);
    return () => clearTimeout(rolar);
  }, [destaque?.artigo, destaque?.ts, carregandoDoc]);

  return (
    <aside className="cons-leis" aria-label="Base de leis">
      <header className="cons-leis__topo">
        <span className="cons-leis__icone"><IconeLei /></span>

        {/* SELETOR (dropdown) no próprio cabeçalho — troca de lei, agrupado por tema */}
        <div className="cons-leis__seletor">
          <button type="button" className="cons-leis__sel-trigger" onClick={() => setMenuAberto((v) => !v)} disabled={carregando}>
            <span className="cons-leis__sel-atual">{leiAberta?.titulo || (carregando ? 'Carregando…' : 'Leis')}</span>
            <IconeSeta size={14} />
          </button>

          {menuAberto && (
            <>
              <div className="cons-leis__backdrop" onClick={() => setMenuAberto(false)} />
              <div className="cons-leis__pop">
                <input
                  type="text"
                  className="ui-input cons-leis__pop-busca"
                  placeholder="Buscar lei…"
                  value={busca}
                  autoFocus
                  onChange={(e) => setBusca(e.target.value)}
                />
                <div className="cons-leis__pop-lista ui-scroll-y">
                  {erro && <p className="cons-leis__estado cons-leis__estado--erro">{erro}</p>}
                  {grupos.length === 0 && <p className="cons-leis__estado">Nenhuma lei encontrada.</p>}
                  {grupos.map((g) => (
                    <div key={g.nome} className="cons-leis__grupo">
                      <p className="cons-leis__grupo-nome">{g.nome}</p>
                      {g.leis.map((lei) => (
                        <button
                          key={lei.id}
                          type="button"
                          className={`cons-leis__item ${leiAberta?.id === lei.id ? 'cons-leis__item--ativo' : ''} ${lidas.has(lei.id) ? 'cons-leis__item--lida' : ''}`}
                          onClick={() => abrirLei(lei)}
                        >
                          <span className="cons-leis__item-titulo">
                            {lei.titulo || lei.nome}
                            {lidas.has(lei.id) && <span className="cons-leis__lida-tag">lida</span>}
                          </span>
                          {lei.descricao && <span className="cons-leis__item-desc">{lei.descricao}</span>}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="cons-leis__topo-dir">
          {!carregando && <span className="cons-leis__contagem">{leis.length}</span>}
          {onFechar && (
            <button type="button" className="cons-leis__fechar" onClick={onFechar} aria-label="Fechar painel de leis" title="Fechar leis">
              <IconeFechar />
            </button>
          )}
        </div>
      </header>

      {/* LEITURA da lei selecionada */}
      {leiAberta && (
        <div className="cons-leis__leitura">
          <div className="cons-leis__doc-acoes">
            <p className="cons-leis__doc-desc">{leiAberta.descricao}</p>
            <button
              type="button"
              className={`cons-leis__lida-btn ${lidas.has(leiAberta.id) ? 'cons-leis__lida-btn--ativo' : ''}`}
              onClick={() => alternarLida(leiAberta.id)}
            >
              {lidas.has(leiAberta.id) ? '✓ Lida' : 'Marcar como lida'}
            </button>
          </div>
          <div className="cons-leis__doc-corpo ui-scroll-y" ref={corpoRef}>
            {carregandoDoc
              ? <p className="cons-leis__estado">Carregando o texto…</p>
              : <LeiFormatada texto={leiAberta.conteudo_texto || leiAberta.conteudo || leiAberta.texto} artigoAlvo={destaque?.artigo} />}
          </div>
        </div>
      )}
    </aside>
  );
}
