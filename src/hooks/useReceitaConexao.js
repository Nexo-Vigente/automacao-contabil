'use client';

/**
 * Conexão Receita (Serpro) do escritório — gate para sync/gerar na auditoria.
 * Pronta = cadastro completo + conexão validada (mesmo critério do header verde).
 */
import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';

/**
 * @returns {{
 *   loading: boolean,
 *   ready: boolean,
 *   validada: boolean,
 *   pronta: boolean,
 *   ambiente: string,
 * }}
 */
export default function useReceitaConexao() {
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [validada, setValidada] = useState(false);
  const [ambiente, setAmbiente] = useState('mock');

  const carregar = useCallback(async () => {
    try {
      const st = await contabilService.getEscritorioStatus(false);
      setReady(!!st?.serpro?.ready);
      setValidada(!!st?.serpro?.conexaoValidada);
      setAmbiente(st?.serpro?.ambiente || 'mock');
    } catch {
      setReady(false);
      setValidada(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    carregar();
    const onStatus = () => carregar();
    window.addEventListener('escritorio-status-changed', onStatus);
    window.addEventListener('escritorio-dados-changed', onStatus);
    return () => {
      window.removeEventListener('escritorio-status-changed', onStatus);
      window.removeEventListener('escritorio-dados-changed', onStatus);
    };
  }, [carregar]);

  return {
    loading,
    ready,
    validada,
    pronta: ready && validada,
    ambiente,
  };
}
