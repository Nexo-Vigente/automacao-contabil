'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import contabilService from '@/services/contabilService';
import { cartaoEhSandbox } from '@/lib/empresaSandbox';
import PipelineBoard from '@/components/EmpresaHub/PipelineBoard';
import EmpresasQuadroBoard from '@/components/EmpresasQuadro/EmpresasQuadroBoard';
import './Dashboard.css';

const ORDEM_DOC = ['pgdas_recibo', 'pgdas_declaracao', 'das_guia', 'mit', 'dctfweb', 'efd', 'iss', 'esocial', 'parcelamento', 'das'];
const ORDEM_QUADROS = 'nexo-visao-quadros';

function docsDaLinha(linha) {
  const mapa = linha?.obrigacoes || {};
  const conhecidos = ORDEM_DOC.map((chave) => mapa[chave]).filter((item) => item?.aplica);
  const resto = Object.entries(mapa)
    .filter(([chave, item]) => item?.aplica && !ORDEM_DOC.includes(chave))
    .map(([, item]) => item);
  return conhecidos.concat(resto);
}

function iniciaisEmpresa(nome) {
  const ignorar = new Set(['LTDA', 'ME', 'EPP', 'EIRELI', 'SA', 'MEI', 'DE', 'DA', 'DO', 'DOS', 'DAS', 'E']);
  const partes = String(nome || '')
    .toUpperCase()
    .split(/[^A-Z0-9]+/)
    .filter((parte) => parte && !ignorar.has(parte) && !/^\d+$/.test(parte));
  return ((partes[0]?.[0] || '') + (partes[1]?.[0] || '')) || 'EM';
}

function referenciaAnterior() {
  const data = new Date();
  data.setMonth(data.getMonth() - 1);
  return { ano: data.getFullYear(), mes: data.getMonth() + 1 };
}

function diasAtePrazo(prazo, ano) {
  const partes = String(prazo || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!partes) return null;
  const alvo = new Date(Number(ano), Number(partes[2]) - 1, Number(partes[1]));
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  return Math.ceil((alvo - hoje) / 86400000);
}

function prazoEmDias(prazo, ano) {
  const dias = diasAtePrazo(prazo, ano);
  if (dias === null) return '';
  if (dias === 0) return 'Hoje';
  if (dias === 1) return 'Amanhã';
  if (dias > 1) return `Em ${dias} dias`;
  return `Há ${Math.abs(dias)} dias`;
}

function prazoOrdem(prazo) {
  const partes = String(prazo || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  return partes ? (Number(partes[2]) * 100) + Number(partes[1]) : 9999;
}

function chaveCompetencia(ano, mes) {
  return `${ano}${String(mes).padStart(2, '0')}`;
}

function mapaPontos(pontos) {
  const mapa = new Map();
  for (const ponto of pontos || []) {
    const chave = String(ponto.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (chave.length === 6) mapa.set(chave, ponto);
  }
  return mapa;
}

function mesAnterior(ano, mes) {
  const data = new Date(Number(ano), Number(mes) - 2, 1);
  return { ano: data.getFullYear(), mes: data.getMonth() + 1 };
}

function competenciaComReceita(pontos, ano, mes) {
  const mapa = mapaPontos(pontos);
  let cursor = { ano: Number(ano), mes: Number(mes) };
  for (let indice = 0; indice < 18; indice += 1) {
    const ponto = mapa.get(chaveCompetencia(cursor.ano, cursor.mes));
    if ((Number(ponto?.total) || 0) > 0) return cursor;
    cursor = mesAnterior(cursor.ano, cursor.mes);
  }
  return { ano: Number(ano), mes: Number(mes) };
}

function somaJanela(pontos, ano, mes, quantidade) {
  const mapa = mapaPontos(pontos);
  let soma = 0;
  let empresas = 0;
  let cursor = { ano: Number(ano), mes: Number(mes) };
  for (let indice = 0; indice < quantidade; indice += 1) {
    const ponto = mapa.get(chaveCompetencia(cursor.ano, cursor.mes));
    soma += Number(ponto?.total) || 0;
    if (indice === 0) empresas = Number(ponto?.empresas) || 0;
    cursor = mesAnterior(cursor.ano, cursor.mes);
  }
  return { soma, empresas };
}

function moeda(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '—';
  return numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function rotuloPrazo(prazo) {
  const partes = String(prazo || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!partes) return String(prazo || '—');
  const meses = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
  return `${String(partes[1]).padStart(2, '0')} ${meses[Number(partes[2]) - 1] || ''}`;
}

function lerOperacaoCache() {
  if (typeof window === 'undefined') return null;
  const ref = referenciaAnterior();
  const hoje = new Date();
  const obrigacoes = contabilService.getObrigacoesMesCache(ref.ano, ref.mes, { filtro: 'todos' });
  const agenda = contabilService.getDashboardAgendaCache(hoje.getFullYear(), hoje.getMonth() + 1);
  const faturamento = contabilService.getFaturamentoResumoCarteiraCache(ref.ano, ref.mes);
  if (obrigacoes == null || agenda == null) return null;
  return { loading: false, erro: '', obrigacoes, agenda, faturamento };
}

function TracoCarregando() {
  return <span className="carteira-dashboard__traco" role="status" aria-label="Carregando">—</span>;
}

function Icone({ tipo }) {
  const paths = {
    clientes: <><path d="M4 20V7l8-4 8 4v13"/><path d="M8 20v-6h8v6M9 9h.01M15 9h.01"/></>,
    obrigacoes: <><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></>,
    prazos: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
    pendencias: <><circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 17h.01"/></>,
  };
  return <span className="carteira-dashboard__kpi-icon" aria-hidden="true"><svg viewBox="0 0 24 24">{paths[tipo]}</svg></span>;
}

function BotoesOrdem({ quadro, indice, total, onMover }) {
  return (
    <>
      <button type="button" className="eh-bloco__icone" onClick={() => onMover(quadro, -1)} disabled={indice === 0} aria-label="Subir">↑</button>
      <button type="button" className="eh-bloco__icone" onClick={() => onMover(quadro, 1)} disabled={indice === total - 1} aria-label="Descer">↓</button>
    </>
  );
}

export default function CarteiraDashboard({ clientes, loading, erro, onRetry, onSelect }) {
  const { user } = useAuth();
  const geracaoOperacao = useRef(0);
  const [operacao, setOperacao] = useState(() => (
    lerOperacaoCache() || { loading: true, erro: '', obrigacoes: null, agenda: null, faturamento: null }
  ));
  const primeiroNome = String(user?.name || '').trim().split(/\s+/)[0] || 'contador';
  const hojeExtenso = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  }).format(new Date());

  const carregarOperacao = useCallback(async ({ force = false } = {}) => {
    const ticket = geracaoOperacao.current + 1;
    geracaoOperacao.current = ticket;
    const vigente = () => geracaoOperacao.current === ticket;
    const hoje = new Date();
    const ref = referenciaAnterior();
    const cache = force ? null : lerOperacaoCache();
    if (cache) {
      setOperacao(cache);
    } else {
      setOperacao((atual) => ({
        ...atual,
        loading: !(atual.obrigacoes && atual.agenda),
        erro: '',
      }));
    }
    const substituido = { obrigacoes: false, agenda: false, faturamento: false };
    const aoAtualizar = (campo) => (fresh) => {
      if (!vigente()) return;
      substituido[campo] = true;
      setOperacao((atual) => ({ ...atual, loading: false, [campo]: fresh }));
    };
    try {
      const [obrigacoes, agenda, faturamento] = await Promise.all([
        contabilService.getObrigacoesMes(ref.ano, ref.mes, {
          filtro: 'todos',
          force,
          onRevalidate: aoAtualizar('obrigacoes'),
        }),
        contabilService.getDashboardAgenda(hoje.getFullYear(), hoje.getMonth() + 1, {
          force,
          onRevalidate: aoAtualizar('agenda'),
        }),
        contabilService.getFaturamentoResumoCarteira(ref.ano, ref.mes, null, {
          force,
          onRevalidate: aoAtualizar('faturamento'),
        }).catch(() => null),
      ]);
      if (!vigente()) return;
      setOperacao((atual) => ({
        loading: false,
        erro: '',
        obrigacoes: substituido.obrigacoes ? atual.obrigacoes : obrigacoes,
        agenda: substituido.agenda ? atual.agenda : agenda,
        faturamento: substituido.faturamento ? atual.faturamento : faturamento,
      }));
    } catch (error) {
      if (!vigente()) return;
      setOperacao((atual) => ({
        ...atual,
        loading: false,
        erro: atual.obrigacoes && atual.agenda
          ? ''
          : (error?.message || 'Não foi possível carregar o resumo operacional.'),
        obrigacoes: atual.obrigacoes,
        agenda: atual.agenda,
        faturamento: atual.faturamento,
      }));
    }
  }, []);

  useEffect(() => {
    carregarOperacao();
  }, [carregarOperacao]);

  const resumo = useMemo(() => {
    const ativos = clientes.filter((cliente) => (cliente.status_cliente || 'ativo') === 'ativo' && !cartaoEhSandbox(cliente));
    const idsAtivos = new Set(ativos.map((cliente) => String(cliente.empresa_id)));
    const linhas = (operacao.obrigacoes?.linhas || []).filter((linha) => idsAtivos.has(String(linha.empresaId)));
    const status = linhas.flatMap((linha) => Object.values(linha.obrigacoes || {})
      .filter((item) => item?.aplica)
      .map((item) => ({
        ...item,
        empresa: linha.nomeFantasia || linha.razaoSocial || 'Empresa da carteira',
      })));
    const concluidas = status.filter((item) => item.feito === true).length;
    const pendentes = status.filter((item) => item.feito === false).length;
    const total = status.length;
    const agenda = (operacao.agenda?.blocos || [])
      .flatMap((bloco) => bloco.linhas || [])
      .sort((a, b) => prazoOrdem(a.prazo) - prazoOrdem(b.prazo));
    const atividades = status
      .filter((item) => item.feito && item.feitoEm)
      .sort((a, b) => new Date(b.feitoEm) - new Date(a.feitoEm));
    const empresas = linhas.map((linha) => ({
      id: linha.empresaId,
      nome: linha.nomeFantasia || linha.razaoSocial || 'Empresa da carteira',
      docs: docsDaLinha(linha),
    })).filter((linha) => linha.docs.length);
    return { ativos: ativos.length, total, concluidas, pendentes, agenda, atividades, empresas };
  }, [clientes, operacao]);
  const [ordemQuadros, setOrdemQuadros] = useState(() => {
    if (typeof window === 'undefined') return ['pipeline', 'livre'];
    try {
      const salvo = JSON.parse(localStorage.getItem(ORDEM_QUADROS) || '[]');
      if (Array.isArray(salvo) && salvo.includes('pipeline') && salvo.includes('livre')) return salvo;
    } catch (_) { /* ignora */ }
    return ['pipeline', 'livre'];
  });
  function moverQuadro(id, direcao) {
    setOrdemQuadros((atual) => {
      const lista = [...atual];
      const indice = lista.indexOf(id);
      const destino = indice + direcao;
      if (indice < 0 || destino < 0 || destino >= lista.length) return atual;
      const [item] = lista.splice(indice, 1);
      lista.splice(destino, 0, item);
      try { localStorage.setItem(ORDEM_QUADROS, JSON.stringify(lista)); } catch (_) { /* ignora */ }
      return lista;
    });
  }

  function abrirPeloEmpresaId(empresaId) {
    const cartao = clientes.find((cliente) => String(cliente.empresa_id) === String(empresaId) || String(cliente.id) === String(empresaId));
    if (cartao) onSelect?.(cartao.id);
  }

  const percentualConcluido = resumo.total ? Math.round((resumo.concluidas / resumo.total) * 100) : 0;
  const percentualPendente = resumo.total ? 100 - percentualConcluido : 0;
  const carregandoResumo = loading || operacao.loading;
  const anoAgenda = operacao.agenda?.calendario?.ano || new Date().getFullYear();
  const refFat = referenciaAnterior();
  const pontosFat = operacao.faturamento?.pontos || [];
  const baseFat = competenciaComReceita(pontosFat, refFat.ano, refFat.mes);
  const mesFat = somaJanela(pontosFat, baseFat.ano, baseFat.mes, 1);
  const semestreFat = somaJanela(pontosFat, baseFat.ano, baseFat.mes, 6);
  const anoFat = somaJanela(pontosFat, baseFat.ano, baseFat.mes, 12);
  const totalFat = pontosFat.reduce((soma, ponto) => soma + (Number(ponto.total) || 0), 0);
  const impostos = operacao.faturamento?.impostos || null;
  const rotuloFat = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(baseFat.ano, baseFat.mes - 1, 1));

  return (
    <div className="carteira-dashboard ui-scroll-y">
      <header className="carteira-dashboard__hero">
        <div>
          <h1>Bom dia, {primeiroNome}</h1>
          <p>Seja bem-vindo ao seu escritório. Hoje é {hojeExtenso}.</p>
        </div>
        <div className="carteira-dashboard__selector">
          <Link
            href="/cadastro"
            className="carteira-dashboard__select-button"
          >
            <Icone tipo="clientes" />
            Cadastrar nova empresa
          </Link>
        </div>
      </header>

      {(erro || operacao.erro) && (
        <div className="carteira-dashboard__feedback" role="alert">
          <span>{erro ? 'Não foi possível carregar a carteira.' : operacao.erro}</span>
          <button type="button" onClick={() => { onRetry?.(); carregarOperacao({ force: true }); }}>Tentar novamente</button>
        </div>
      )}

      <section className="carteira-dashboard__kpis" aria-label="Resumo da carteira">
        <article><Icone tipo="clientes" /><strong>{carregandoResumo ? <TracoCarregando /> : resumo.ativos}</strong><span>empresas na carteira</span></article>
        <article><Icone tipo="obrigacoes" /><strong>{carregandoResumo ? <TracoCarregando /> : resumo.total}</strong><span>obrigações monitoradas</span></article>
        <article><Icone tipo="prazos" /><strong>{carregandoResumo ? <TracoCarregando /> : resumo.agenda.length}</strong><span>prazos próximos</span></article>
        <article><Icone tipo="pendencias" /><strong>{carregandoResumo ? <TracoCarregando /> : resumo.pendentes}</strong><span>pendências</span></article>
      </section>

      <section className="carteira-dashboard__receita" aria-label="Faturamento da carteira">
        <article>
          <span>Faturamento do mês</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(mesFat.soma)}</strong>
          <small>{rotuloFat}</small>
        </article>
        <article>
          <span>Semestre</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(semestreFat.soma)}</strong>
          <small>últimos 6 meses</small>
        </article>
        <article>
          <span>Últimos 12 meses</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(anoFat.soma)}</strong>
          <small>acumulado</small>
        </article>
        <article>
          <span>Total da carteira</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(totalFat)}</strong>
          <small>todos os meses, todas as empresas</small>
        </article>
      </section>

      <section className="carteira-dashboard__receita carteira-dashboard__impostos" aria-label="Impostos da carteira">
        <article>
          <span>Imposto Simples Nacional</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(impostos?.das?.mes)}</strong>
          <small>do mês</small>
        </article>
        <article>
          <span>Imposto Lucro Presumido</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(impostos?.presumido?.mes)}</strong>
          <small>do mês</small>
        </article>
        <article>
          <span>Imposto total do ano</span>
          <strong>{carregandoResumo ? <TracoCarregando /> : moeda(impostos?.totalAno)}</strong>
          <small>soma dos 12 meses</small>
        </article>
      </section>

      <div className="carteira-dashboard__grid">
        <section className="carteira-dashboard__card carteira-dashboard__monitoramento">
          <header><div><h2>Obrigações da carteira</h2><p>Status das obrigações da competência de referência.</p></div></header>
          <div className="carteira-dashboard__card-body">
            <div className="carteira-dashboard__faixa">
              <div className={`carteira-dashboard__stack${carregandoResumo ? ' is-carregando' : ''}`} aria-label={`${percentualConcluido}% concluídas e ${percentualPendente}% pendentes`}>
                <span style={{ width: `${percentualConcluido}%` }}>{percentualConcluido ? `${percentualConcluido}%` : ''}</span>
                <span style={{ width: `${percentualPendente}%` }}>{percentualPendente ? `${percentualPendente}%` : ''}</span>
              </div>
              <span className="carteira-dashboard__faixa-sep" aria-hidden="true">|</span>
              <div className="carteira-dashboard__legenda">
                <p><i className="is-concluida" /><span>Concluídas</span><strong>{carregandoResumo ? <TracoCarregando /> : resumo.concluidas}</strong></p>
                <p><i className="is-pendente" /><span>Pendentes</span><strong>{carregandoResumo ? <TracoCarregando /> : resumo.pendentes}</strong></p>
              </div>
            </div>
            <div className="carteira-dashboard__empresas ui-scroll-y">
              {resumo.empresas.map((empresa) => (
                <button key={empresa.id} type="button" onClick={() => abrirPeloEmpresaId(empresa.id)}>
                  <span className="carteira-dashboard__empresa">
                    <i className="carteira-dashboard__avatar" aria-hidden="true">{iniciaisEmpresa(empresa.nome)}</i>
                    <span>
                      <strong>{empresa.nome}</strong>
                      <small>{empresa.docs.map((doc) => doc.label).join(' · ')}</small>
                    </span>
                  </span>
                  <span className="carteira-dashboard__dots" aria-label={empresa.docs.map((doc) => `${doc.label} ${doc.feito ? 'enviado' : 'sem comprovante'}`).join(', ')}>
                    {empresa.docs.map((doc) => <i key={doc.label} className={doc.feito ? 'is-ok' : ''} title={doc.label} />)}
                  </span>
                </button>
              ))}
              {!carregandoResumo && !resumo.empresas.length && <p className="carteira-dashboard__vazio">Nenhuma obrigação de auditoria nesta competência.</p>}
            </div>
          </div>
        </section>

        <section className="carteira-dashboard__card carteira-dashboard__prazos">
          <header>
            <div><h2>Próximos prazos</h2><p>Prazos e eventos relevantes dos próximos dias.</p></div>
            <Link href="/agenda">Ver agenda <span>→</span></Link>
          </header>
          <div className="carteira-dashboard__prazos-lista ui-scroll-y">
            {resumo.agenda.map((item) => {
              const dias = diasAtePrazo(item.prazo, anoAgenda);
              const dia = Number(String(item.prazo || '').split('/')[0]);
              return (
                <article key={item.key} className={dia === 10 && dias !== null && dias >= 0 ? 'is-perto' : undefined}>
                  <time>{rotuloPrazo(item.prazo)}</time>
                  <div><strong>{item.label}</strong><small>{item.periodoApuracao}</small></div>
                  <span>{prazoEmDias(item.prazo, anoAgenda)}</span>
                </article>
              );
            })}
            {!carregandoResumo && !resumo.agenda.length && <p className="carteira-dashboard__vazio">Nenhum prazo encontrado para o período.</p>}
          </div>
        </section>
      </div>

      <section className="carteira-dashboard__card carteira-dashboard__atividade">
        <header><div><h2>Atividade recente</h2><p>Últimas obrigações concluídas na carteira.</p></div><Link href="/agenda">Ver todas <span>→</span></Link></header>
        <div className="carteira-dashboard__atividade-lista ui-scroll-y">
          {resumo.atividades.map((item, index) => (
            <article key={`${item.label}-${item.feitoEm}-${index}`}>
              <i aria-hidden="true">✓</i>
              <strong>{item.label || 'Obrigação concluída'}</strong>
              <span>{item.empresa} · documento processado e registrado</span>
              <time>{new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(item.feitoEm))}</time>
            </article>
          ))}
          {!operacao.loading && !resumo.atividades.length && <p className="carteira-dashboard__vazio">Nenhuma atividade recente registrada para a competência.</p>}
        </div>
      </section>

      <section className="carteira-dashboard__gestao" aria-label="Quadros da carteira">
        {ordemQuadros.map((quadro, indice) => (
          <article key={quadro} className="carteira-dashboard__quadro">
            {quadro === 'pipeline'
              ? <PipelineBoard resumo onAbrirEmpresa={abrirPeloEmpresaId} acoesExtra={<BotoesOrdem quadro={quadro} indice={indice} total={ordemQuadros.length} onMover={moverQuadro} />} />
              : <EmpresasQuadroBoard embedded cabecalho onAbrirEmpresa={abrirPeloEmpresaId} acoesExtra={<BotoesOrdem quadro={quadro} indice={indice} total={ordemQuadros.length} onMover={moverQuadro} />} />}
          </article>
        ))}
      </section>
    </div>
  );
}
