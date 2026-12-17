'use client';

import { useState, useEffect, useCallback } from 'react';
import './leis.css';
import '../agenda/agenda.css';

import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';

// Apenas leis federais (Planalto)
const CATEGORIAS_INFO = {
  FEDERAL: {
    titulo: 'Leis Federais',
    descricao: 'Legislação federal tributária (Leis Complementares e Ordinárias) — fonte Planalto'
  }
};

// Tradução de regimes para nomes amigáveis
const REGIMES_LABEL = {
  'MEI': 'MEI',
  'SIMPLES': 'Simples Nacional',
  'LUCRO_PRESUMIDO': 'Lucro Presumido',
  'LUCRO_REAL': 'Lucro Real'
};

/** Nomes de ícones da página Receita que não fazem parte do conteúdo (remover na exibição). */
const LINHAS_IGNORAR = /^(keyboard_arrow_up|event_available|event|format_list_bulleted|expand_more|arrow_back)$/i;
const DISCLAIMER = /\*\s*Este (texto|conteúdo) não substitui o publicado oficialmente\.?/i;

/** Limpa caracteres problemáticos de encoding */
function limparTexto(texto) {
  if (!texto || typeof texto !== 'string') return '';
  
  return texto
    // Remove caracteres de controle
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    // Corrige encoding comum (ó → ó, ã → ã, etc.)
    .replace(/�/g, 'º')
    .replace(/Â§/g, '§')
    .replace(/Ã§/g, 'ç')
    .replace(/Ã£/g, 'ã')
    .replace(/Ã /g, 'à')
    .replace(/Ã¡/g, 'á')
    .replace(/Ã©/g, 'é')
    .replace(/Ãª/g, 'ê')
    .replace(/Ã­/g, 'í')
    .replace(/Ã³/g, 'ó')
    .replace(/Ãµ/g, 'õ')
    .replace(/Ãº/g, 'ú')
    .replace(/Ã§Ã£o/g, 'ção')
    .replace(/nÃº/g, 'nº')
    .replace(/CAPÃ\s*TULO/gi, 'CAPÍTULO')
    .replace(/OPERAÃ\s*Ã\s*ES/gi, 'OPERAÇÕES')
    .replace(/econÃ´mico/gi, 'econômico')
    .replace(/alÃ­nea/gi, 'alínea')
    .replace(/Â\s*a\s*Â/g, '"a"')
    .replace(/^\uFEFF/, '')
    .trim();
}

/** Classifica cada linha do documento (Art., §, inciso, alínea) - IDÊNTICO ao Ato Declaratório. */
function formatConteudo(doc) {
  if (!doc) return null;

  if (doc.conteudo_json) {
    return [{ type: 'json', content: JSON.stringify(doc.conteudo_json, null, 2) }];
  }

  if (doc.conteudo_texto) {
    const textoLimpo = limparTexto(doc.conteudo_texto);
    const linhas = textoLimpo.split(/\r?\n/);
    const itens = [];
    
    for (const linha of linhas) {
      const t = linha.trim();
      if (t === '') {
        itens.push({ type: 'espaco', content: '' });
        continue;
      }
      
      if (LINHAS_IGNORAR.test(t)) continue;
      if (DISCLAIMER.test(t)) continue;
      
      // Art. 1º, Art. 2º (com ou sem texto após) — igual Agenda
      if (/^Art\.\s*\d+º?\.?\s/i.test(t) || /^Art\.\s*$/i.test(t)) {
        itens.push({ type: 'art', content: limparTexto(linha) });
        continue;
      }
      
      // § 1º, § 2º, Parágrafo único
      if (/^§\s*\d+º\s/i.test(t) || /^Parágrafo único\.?\s/i.test(t)) {
        itens.push({ type: 'paragrafo', content: limparTexto(linha) });
        continue;
      }
      
      // Incisos I, II, III, IV, V
      if (/^[IVX]+[\s\-–—]/.test(t)) {
        itens.push({ type: 'inciso', content: limparTexto(linha) });
        continue;
      }
      
      // Alíneas a), b), c)
      if (/^[a-z]\)\s/.test(t)) {
        itens.push({ type: 'alinea', content: limparTexto(linha) });
        continue;
      }
      
      // Seções: CAPÍTULO, TÍTULO, LIVRO
      if (/^(CAPÍTULO|TÍTULO|LIVRO)\s+/i.test(t)) {
        itens.push({ type: 'secao', content: limparTexto(linha) });
        continue;
      }

      // Linhas só de pontos ou traços = indicação de texto omitido/revogado (estilo Planalto)
      if (/^[.\-·\s]{8,}$/.test(t) && /[.\-·]/.test(t)) {
        itens.push({ type: 'pontilhado', content: '' });
        continue;
      }
      
      itens.push({ type: 'texto', content: limparTexto(linha) });
    }

    // Juntar linhas que são continuação do bloco anterior (texto do Planalto vem
    // com uma linha por célula/div do HTML, gerando blocos curtos e espaço à direita)
    const TIPOS_QUE_ACEITAM_CONTINUACAO = ['art', 'paragrafo', 'inciso', 'alinea', 'texto'];
    const mesclado = [];
    for (let i = 0; i < itens.length; i++) {
      const item = itens[i];
      if (item.type === 'texto') {
        const anterior = mesclado[mesclado.length - 1];
        if (anterior && TIPOS_QUE_ACEITAM_CONTINUACAO.includes(anterior.type)) {
          anterior.content = (anterior.content + ' ' + item.content).trim();
          continue;
        }
      }
      mesclado.push({ ...item });
    }
    return mesclado;
  }

  return null;
}

export default function LeisPage() {
  const [categorias, setCategorias] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [documentosAbertos, setDocumentosAbertos] = useState({});

  const fetchLeis = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(getApiUrl('/api/leis'), { headers: getApiHeaders() });
      if (!res.ok) throw new Error('Erro ao carregar documentos');
      const json = await res.json();
      setCategorias(json.categorias || {});
    } catch (err) {
      setError(err.message || 'Erro ao carregar documentos jurídicos');
      setCategorias({});
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLeis();
  }, [fetchLeis]);

  const toggleDocumento = (id) => {
    setDocumentosAbertos((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="leis-page leis-page--wide">
      <header className="leis-header">
        <h1 className="leis-title">Base Jurídica</h1>
        <p className="leis-subtitle">
          Leis federais — fonte oficial Planalto
        </p>
      </header>

      {error && <div className="leis-erro">{error}</div>}

      {loading && (
        <div className="leis-loading">Carregando documentos jurídicos...</div>
      )}

      {!loading && !error && (
        <div className="leis-container">
          {['FEDERAL'].map((cat) => {
            const info = CATEGORIAS_INFO[cat];
            const docs = categorias[cat] || [];

            if (docs.length === 0) return null;

            return (
              <div key={cat} className="leis-secao">
                <h2 className="leis-secao__titulo">{info.titulo}</h2>
                
                {docs.map((doc) => {
                  const aberto = documentosAbertos[doc.id];
                  const urlOrigem = doc.url_origem;

                  return (
                    <div key={doc.id} className="leis-toast" onClick={() => toggleDocumento(doc.id)}>
                      <div className="leis-toast__header">
                        <span className="leis-toast__titulo">
                          {doc.tipo && doc.numero && doc.ano && (
                            <span className="leis-toast__badge">
                              {doc.tipo} {doc.numero}/{doc.ano} —{' '}
                            </span>
                          )}
                          {doc.titulo}
                        </span>
                        <span className={`leis-toast__chevron ${aberto ? 'open' : ''}`}>▼</span>
                      </div>
                      
                      {aberto && (
                        <div className="leis-toast__body" onClick={(e) => e.stopPropagation()}>
                          {urlOrigem ? (
                            <>
                              <a
                                href={urlOrigem}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="leis-fonte-link"
                                onClick={(e) => e.stopPropagation()}
                              >
                                Ver fonte oficial
                              </a>
                              <div className="leis-iframe-wrap">
                                <iframe
                                  src={urlOrigem}
                                  title={doc.titulo}
                                  className="leis-iframe"
                                  sandbox="allow-same-origin allow-scripts allow-popups"
                                />
                              </div>
                              <p className="leis-iframe-fallback">
                                Se o documento não aparecer acima (restrição do site oficial),{' '}
                                <a href={urlOrigem} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>
                                  abra a fonte oficial em nova aba
                                </a>.
                              </p>
                            </>
                          ) : (
                            <p className="leis-sem-url">Link oficial não disponível para este documento.</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
