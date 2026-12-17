'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import { useAuth } from '@/contexts/AuthContext';
import '@/components/Escritorio/Escritorio.css';

function moeda(valor) {
  const numero = Number(valor);
  if (Number.isNaN(numero)) return '—';
  return numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function EscritorioPage() {
  const { token, loading: authLoading } = useAuth();
  const [estado, setEstado] = useState({ loading: true, erro: '', financeiro: null });

  useEffect(() => {
    if (authLoading) return undefined;
    if (!token) {
      setEstado({ loading: false, erro: '', financeiro: null });
      return undefined;
    }
    let ativo = true;
    setEstado({ loading: true, erro: '', financeiro: null });
    contabilService.getFinanceiroResumo()
      .then((financeiro) => { if (ativo) setEstado({ loading: false, erro: '', financeiro }); })
      .catch((erro) => {
        if (ativo) setEstado({ loading: false, erro: erro?.message || 'Não foi possível carregar o resumo do escritório.', financeiro: null });
      });
    return () => { ativo = false; };
  }, [token, authLoading]);

  if (!authLoading && !token) return <LoginPrompt />;

  const kpis = estado.financeiro?.kpis || {};

  return (
    <div className="escritorio-overview ui-scroll-y">
      <header className="escritorio-overview__hero">
        <h1>Meu escritório</h1>
        <p>Gestão da operação, saúde financeira e configurações da sua contabilidade.</p>
      </header>

        {estado.erro && <div className="escritorio-overview__feedback" role="alert">{estado.erro}</div>}

        <section className="escritorio-overview__kpis" aria-label="Resumo do escritório">
          <article><span>Receita mensal prevista</span><strong>{estado.loading ? '—' : moeda(kpis.mrr)}</strong><small>contratos ativos</small></article>
          <article><span>Projeção anual</span><strong>{estado.loading ? '—' : moeda(kpis.receitaAnual)}</strong><small>estimativa × 12</small></article>
          <article><span>Clientes com CPS</span><strong>{estado.loading ? '—' : (kpis.comCps ?? 0)}</strong><small>contratos configurados</small></article>
          <article><span>Precisam de atenção</span><strong>{estado.loading ? '—' : ((kpis.inativos || 0) + (kpis.inadimplentes || 0))}</strong><small>inativos ou inadimplentes</small></article>
        </section>

        <div className="escritorio-overview__grid">
          <section className="escritorio-overview__card">
            <h2>Financeiro</h2>
            <p>Honorários previstos, contratos, vencimentos e distribuição da receita da carteira.</p>
            <Link href="/financeiro">Abrir financeiro →</Link>
          </section>
          <section className="escritorio-overview__card">
            <h2>Configurações do escritório</h2>
            <p>Identidade, conexão com a Receita, integrações, robô, consultor e módulos contratados.</p>
            <Link href="/config-escritorio">Abrir configurações →</Link>
          </section>
        </div>
    </div>
  );
}
