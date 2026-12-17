'use client';

import { useState, useCallback } from 'react';
import './CnaeSearch.css';

import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';

/**
 * Componente reutilizável de pesquisa CNAE
 * 
 * @param {Object} props
 * @param {Function} props.onSelect - Callback chamado quando um CNAE é selecionado. Recebe o objeto CNAE completo.
 * @param {boolean} props.autoFocus - Se o input deve receber foco automático (padrão: false)
 * @param {string} props.placeholder - Texto do placeholder (padrão: "Ex: contabilidade, restaurante, 6920...")
 * @param {number} props.limit - Limite de resultados (padrão: 50)
 * @param {boolean} props.compact - Modo compacto (menos detalhes na listagem, padrão: false)
 */
export default function CnaeSearch({ 
  onSelect, 
  autoFocus = false, 
  placeholder = "Ex: contabilidade, restaurante, 6920...",
  limit = 50,
  compact = false
}) {
  const [termo, setTermo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resultados, setResultados] = useState([]);

  const handlePesquisar = useCallback(async (e) => {
    e.preventDefault();
    
    if (!termo || termo.trim().length < 2) {
      setError('Digite pelo menos 2 caracteres para pesquisar.');
      return;
    }

    setError('');
    setLoading(true);
    setResultados([]);

    try {
      const res = await fetch(getApiUrl(`/api/cnae?q=${encodeURIComponent(termo.trim())}&limit=${limit}`), { headers: getApiHeaders() });
      const json = await res.json();
      
      if (!res.ok) {
        setError(json.erro || 'Erro ao pesquisar CNAEs.');
        return;
      }
      
      setResultados(json.itens || []);
      
      if (json.itens.length === 0) {
        setError('Nenhum resultado encontrado. Tente outros termos de busca.');
      }
    } catch (err) {
      setError('Não foi possível conectar ao servidor.');
    } finally {
      setLoading(false);
    }
  }, [termo, limit]);

  const handleSelectCnae = useCallback((cnae) => {
    if (onSelect) {
      onSelect(cnae);
    }
    // Limpar busca após seleção
    setResultados([]);
    setTermo('');
    setError('');
  }, [onSelect]);

  return (
    <div className="cnae-search-component">
      <form onSubmit={handlePesquisar} className="cnae-search-component__form">
        <div className="cnae-search-component__input-wrapper">
          <input
            type="text"
            className="cnae-search-component__input"
            placeholder={placeholder}
            value={termo}
            onChange={(e) => setTermo(e.target.value)}
            autoFocus={autoFocus}
          />
          <button 
            type="submit" 
            className="cnae-search-component__btn" 
            disabled={loading}
            title="Pesquisar"
          >
            {loading ? (
              <svg className="cnae-search-component__spinner" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2v4m0 12v4M4.93 4.93l2.83 2.83m8.48 8.48l2.83 2.83M2 12h4m12 0h4M4.93 19.07l2.83-2.83m8.48-8.48l2.83-2.83"/>
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/>
              </svg>
            )}
          </button>
        </div>
        {error && <p className="cnae-search-component__error">{error}</p>}
      </form>

      {resultados.length > 0 && (
        <div className="cnae-search-component__results">
          <div className="cnae-search-component__results-header">
            {resultados.length} resultado{resultados.length !== 1 ? 's' : ''}
          </div>
          
          <ul className="cnae-search-component__list">
            {resultados.map((item, index) => (
              <li 
                key={index} 
                className="cnae-search-component__item"
                onClick={() => handleSelectCnae(item)}
              >
                <div className="cnae-search-component__item-header">
                  <span className="cnae-search-component__item-code">
                    {item.subclasse.codigo}
                  </span>
                  {!compact && (
                    <span className="cnae-search-component__item-badge">
                      Seção {item.secao.codigo}
                    </span>
                  )}
                </div>
                
                <h4 className="cnae-search-component__item-title">
                  {item.subclasse.descricao}
                </h4>
                
                {!compact && (
                  <p className="cnae-search-component__item-hierarchy">
                    {item.divisao.descricao} › {item.grupo.descricao}
                  </p>
                )}

              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
