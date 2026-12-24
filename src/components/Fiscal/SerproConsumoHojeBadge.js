'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import useTenantModulos from '@/hooks/useTenantModulos';
import './SerproConsumoHojeBadge.css';

/**
 * Badge do header: consumo estimado do dia/mês **somente** com Receita configurada.
 * Sem cadastro Serpro → não renderiza (o status "Receita · não configurada" já avisa).
 */
export default function SerproConsumoHojeBadge() {
  const { ambienteDemo } = useTenantModulos();
  const [dados, setDados] = useState(null);

  const carregar = useCallback(async () => {
    try {
      const d = await contabilService.getSerproConsumoHoje();
      setDados(d);
    } catch {
      /* silencioso */
    }
  }, []);

  useEffect(() => {
    carregar();
    // Poll a cada 60s e pausado com a aba oculta (não gasta request em background).
    const t = setInterval(() => {
      if (!document.hidden) carregar();
    }, 60000);
    const onFocus = () => carregar();
    const onStatus = () => carregar();
    const onVisibility = () => {
      if (!document.hidden) carregar(); // ao voltar a ficar visível, revalida uma vez
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('escritorio-status-changed', onStatus);
    window.addEventListener('serpro-consumo-changed', onStatus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('escritorio-status-changed', onStatus);
      window.removeEventListener('serpro-consumo-changed', onStatus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [carregar]);

  // Na demonstração nunca há gasto; o ambiente já aparece no escritório, ao lado.
  if (!dados || ambienteDemo) return null;

  const temCadastro = dados.configurado !== false; // API nova manda false; antiga omite (= true)
  // Sem Receita configurada: não mostra o card (evita duplicar o aviso de "Receita · não configurada")
  if (!temCadastro) return null;

  const ambiente = dados.ambiente || 'mock';
  const rotuloAmbiente = ambiente === 'mock'
    ? 'Simulado'
    : ambiente === 'trial'
      ? 'Testes'
      : 'Produção';

  const custo = Number(dados.custoEstimado || 0);
  const chamadas = Number(dados.chamadas || 0);
  const cicloCusto = Number(dados.ciclo?.custoEstimado || 0);
  const cicloChamadas = Number(dados.ciclo?.chamadas || 0);
  const ativo = custo > 0 || cicloCusto > 0;
  const inicioCiclo = dados.ciclo?.inicio ? new Date(dados.ciclo.inicio) : null;
  const inicioLabel = inicioCiclo
    ? inicioCiclo.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    : '';

  return (
    <span
      className={`ci-dado-sensivel serpro-consumo-badge${ativo ? ' serpro-consumo-badge--ativo' : ''}`}
      title={
        `Ambiente ativo: ${rotuloAmbiente}.\n` +
        'Consumo estimado das consultas à Receita (auditoria). Atualiza a cada 60s.\n' +
        `Hoje = R$ ${custo.toFixed(2)} em ${chamadas} chamada(s), desde 00h.\n` +
        `Mês = R$ ${cicloCusto.toFixed(2)} em ${cicloChamadas} chamada(s)` +
        `${inicioLabel ? `, desde ${inicioLabel}` : ''}. Ciclo de faturamento: dia 21 ao dia 20.\n` +
        'Valor é estimativa; o real sai na fatura.'
      }
    >
      <span className="serpro-consumo-badge__valor">Serpro: R$ {custo.toFixed(2).replace('.', ',')} hoje</span>
      <span className="serpro-consumo-badge__sep" aria-hidden="true">·</span>
      <span className="serpro-consumo-badge__valor">R$ {cicloCusto.toFixed(2).replace('.', ',')} mês</span>
    </span>
  );
}
