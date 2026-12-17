'use client';

/**
 * Coluna da direita, aba "Estudo" — o documento do estudo.
 *
 * Mesmo padrão da Tela da Reforma: **o servidor monta, o painel exibe**. A diferença é o
 * formato — o servidor devolve Markdown (`markdown-estudo.js`), este componente renderiza
 * e trata os cliques. Nada de layout mora aqui.
 *
 * Foi o terceiro desenho. O primeiro era uma ficha em componentes, que virou cartão
 * dentro de cartão; o segundo era texto puro em JSX, legível mas ainda espalhando
 * apresentação por três arquivos. Documento resolve os dois: uma estrutura só, que se lê
 * em sequência e pode ser copiada para virar material de estudo.
 *
 * Três links têm esquema próprio, resolvidos aqui:
 *   artigo:127                     abre outro artigo do Leitor
 *   tese:CAMADA::CAMINHO::INDICE   busca e mostra a tese daquela linha, no lugar
 *   lista:CAMADA::CAMINHO::ROTULO  abre uma lista longa que não coube no documento
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import { markdownParaHtml } from './markdown';

export default function FichaEstudo({ markdown, lei, artigo, onAbrirArtigo }) {
  const doc = useRef(null);
  const [extra, setExtra] = useState(null);

  /* Documento novo desfaz o que estava aberto do anterior. */
  useEffect(() => {
    setExtra(null);
  }, [markdown, artigo]);

  const buscar = useCallback(
    async (caminhoApi, params) => {
      const qs = new URLSearchParams(params);
      const res = await fetch(getApiUrl(`/api/leitor-lei/leis/${lei}/artigos/${artigo}/estudo/${caminhoApi}?${qs}`), {
        headers: getApiHeaders(),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Não foi possível carregar.');
      return json;
    },
    [lei, artigo]
  );

  const aoClicar = useCallback(
    async (e) => {
      const link = e.target.closest('a[data-acao]');
      if (!link) return;
      e.preventDefault();

      const acao = link.dataset.acao;
      const [tipo, resto] = [acao.slice(0, acao.indexOf(':')), acao.slice(acao.indexOf(':') + 1)];

      if (tipo === 'artigo') {
        onAbrirArtigo?.(resto);
        return;
      }

      const [camada, caminho, terceiro] = resto.split('::');

      if (tipo === 'tese') {
        setExtra({ titulo: 'A tese', carregando: true });
        try {
          const { linha } = await buscar('mapa/linha', { camada, caminho, indice: terceiro });
          const textos = Object.entries(linha)
            .filter(([k, v]) => !k.startsWith('_') && typeof v === 'string' && v.length > 200)
            .map(([, v]) => v);
          setExtra({ titulo: 'A tese', textos });
        } catch (erro) {
          setExtra({ titulo: 'A tese', erro: erro.message });
        }
        return;
      }

      if (tipo === 'lista') {
        setExtra({ titulo: terceiro || 'Lista', carregando: true });
        try {
          const fatia = await buscar('mapa', { camada, caminho, tamanho: '100' });
          setExtra({ titulo: terceiro || 'Lista', fatia, camada, caminho });
        } catch (erro) {
          setExtra({ titulo: terceiro || 'Lista', erro: erro.message });
        }
      }
    },
    [buscar, onAbrirArtigo]
  );

  if (!markdown) return null;

  return (
    <div className="lest">
      <div
        ref={doc}
        className="lest-doc"
        onClick={aoClicar}
        dangerouslySetInnerHTML={{ __html: markdownParaHtml(markdown) }}
      />
      {extra && (
        <aside className="lest-extra">
          <button type="button" className="lest-link" onClick={() => setExtra(null)}>
            fechar
          </button>
          <h3>{extra.titulo}</h3>
          {extra.carregando && <p>Carregando…</p>}
          {extra.erro && <p className="lest-aviso">{extra.erro}</p>}
          {extra.textos?.map((t, i) => (
            <p key={i}>{t}</p>
          ))}
          {extra.fatia && <ListaLonga fatia={extra.fatia} />}
        </aside>
      )}
    </div>
  );
}

/* As mesmas preferências do gerador do documento: um código e uma descrição. Pegar as
   duas primeiras colunas da fatia mostrava `cnae` e `forma`, que são o mesmo código com
   e sem pontuação. */
const CODIGO = ['forma', 'cnae', 'ncm', 'item', 'anexo', 'inciso'];
const DESCRICAO = ['concla', 'nome', 'descricao', 'nome_completo', 'descricao_orgao', 'item_lc116_nome'];

function escolher(colunas, preferidas) {
  for (const chave of preferidas) {
    const c = colunas.find((x) => x.chave === chave);
    if (c) return c;
  }
  return null;
}

/** Uma lista que não coube no documento — sai como tabela, com busca. */
function ListaLonga({ fatia }) {
  const [busca, setBusca] = useState('');
  const termo = busca.trim().toLowerCase();

  const todas = fatia.colunas || [];
  const colunas = [escolher(todas, CODIGO), escolher(todas, DESCRICAO)].filter(Boolean);
  const linhas = (fatia.linhas || []).filter(
    (l) => !termo || colunas.some((c) => String(l[c.chave] || '').toLowerCase().includes(termo))
  );

  return (
    <>
      <input
        type="search"
        className="ui-input"
        placeholder={`Buscar em ${fatia.total.toLocaleString('pt-BR')}…`}
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />
      <table>
        <thead>
          <tr>
            {colunas.map((c) => (
              <th key={c.chave}>{c.rotulo}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <tr key={l._i}>
              {colunas.map((c) => (
                <td key={c.chave}>{l[c.chave] ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {fatia.total > (fatia.linhas || []).length && (
        <p className="lest-fraco">
          Mostrando {(fatia.linhas || []).length} de {fatia.total.toLocaleString('pt-BR')}.
        </p>
      )}
    </>
  );
}
