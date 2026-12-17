'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import contabilService from '@/services/contabilService';
import { useHubCompetencia } from './HubCompetenciaContext';
import PipelineBoard from './PipelineBoard';
import EmpresasQuadroBoard from '@/components/EmpresasQuadro/EmpresasQuadroBoard';
import HubLoadingCentro from './HubLoadingCentro';

const ORDEM_DOC = ['pgdas_recibo', 'pgdas_declaracao', 'das_guia', 'mit', 'dctfweb', 'efd', 'iss', 'esocial', 'parcelamento', 'das'];

function referenciaAnterior() {
  const data = new Date();
  data.setMonth(data.getMonth() - 1);
  return { ano: data.getFullYear(), mes: data.getMonth() + 1 };
}

function blocoDoRegime(regime) {
  if (regime === 'simples_nacional') return 'sn';
  if (regime === 'mei') return 'mei';
  if (regime === 'lucro_real') return 'lr';
  return 'lp';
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

function prazoLabel(prazo) {
  const partes = String(prazo || '').match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!partes) return prazo || '—';
  const meses = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];
  return `${String(partes[1]).padStart(2, '0')} ${meses[Number(partes[2]) - 1] || ''}`;
}

function obrigacoesDaLinha(linha) {
  const mapa = linha?.obrigacoes || {};
  const conhecidos = ORDEM_DOC.map((chave) => ({ ...mapa[chave], tipo: chave })).filter((item) => item?.aplica);
  const resto = Object.entries(mapa)
    .filter(([chave, item]) => item?.aplica && !ORDEM_DOC.includes(chave))
    .map(([chave, item]) => ({ ...item, tipo: chave }));
  return conhecidos.concat(resto);
}

function moeda(valor) {
  const numero = Number(valor);
  if (!Number.isFinite(numero)) return '—';
  return numero.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function chaveCompetencia(ano, mes) {
  return `${ano}${String(mes).padStart(2, '0')}`;
}

function mapaPontos(pontos) {
  const mapa = new Map();
  for (const ponto of pontos || []) {
    const chave = String(ponto.competencia || '').replace(/\D/g, '').slice(0, 6);
    if (chave.length === 6) mapa.set(chave, (mapa.get(chave) || 0) + (Number(ponto.total) || 0));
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
    if ((mapa.get(chaveCompetencia(cursor.ano, cursor.mes)) || 0) > 0) return cursor;
    cursor = mesAnterior(cursor.ano, cursor.mes);
  }
  return { ano: Number(ano), mes: Number(mes) };
}

function somaJanela(pontos, ano, mes, quantidade) {
  const mapa = mapaPontos(pontos);
  let soma = 0;
  let cursor = { ano: Number(ano), mes: Number(mes) };
  for (let indice = 0; indice < quantidade; indice += 1) {
    soma += mapa.get(chaveCompetencia(cursor.ano, cursor.mes)) || 0;
    cursor = mesAnterior(cursor.ano, cursor.mes);
  }
  return soma;
}

function rotuloMes(ano, mes) {
  return new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(new Date(ano, mes - 1, 1));
}

function lerCacheVisao(ano, mes, empresaId) {
  if (typeof window === 'undefined') return null;
  const hoje = new Date();
  const obrigacoes = contabilService.getObrigacoesMesCache(ano, mes, { filtro: 'todos' });
  const agenda = contabilService.getDashboardAgendaCache(hoje.getFullYear(), hoje.getMonth() + 1);
  const curvas = empresaId ? contabilService.getFaturamentoCurvasCache(empresaId, 24, 'todos') : null;
  const resumo = empresaId ? contabilService.getFaturamentoResumoCarteiraCache(ano, mes, empresaId) : null;
  if (obrigacoes == null || agenda == null) return null;
  if (empresaId && curvas == null) return null;
  return {
    loading: false,
    erro: '',
    obrigacoes,
    agenda,
    curvas,
    impostos: resumo?.impostos || null,
  };
}

const RECORTE = {
  mes: 'deste mês',
  tri: 'deste trimestre',
  sem: 'deste semestre',
  ano: 'desde janeiro de 2025',
};

export default function EmpresaVisaoGeral({ cartao, onNavigate }) {
  const competencia = useHubCompetencia();
  const recorte = competencia?.recorte || 'mes';
  const anoAberto = competencia?.railAno || referenciaAnterior().ano;
  const mesAberto = competencia?.mesAtivo || referenciaAnterior().mes;
  const empresaId = cartao?.empresa_id;
  const geracao = useRef(0);
  const [estado, setEstado] = useState(() => (
    lerCacheVisao(anoAberto, mesAberto, empresaId)
    || { loading: true, erro: '', obrigacoes: null, agenda: null, curvas: null, impostos: null }
  ));
  const carregar = useCallback(async ({ force = false } = {}) => {
    const ticket = geracao.current + 1;
    geracao.current = ticket;
    const vigente = () => geracao.current === ticket;
    const ref = { ano: anoAberto, mes: mesAberto };
    const hoje = new Date();
    const cache = force ? null : lerCacheVisao(ref.ano, ref.mes, empresaId);
    if (cache) {
      setEstado(cache);
    } else if (!force) {
      setEstado({ loading: true, erro: '', obrigacoes: null, agenda: null, curvas: null, impostos: null });
    }
    const substituido = { obrigacoes: false, agenda: false, curvas: false, impostos: false };
    const aplicar = (campo, valor) => {
      if (!vigente()) return;
      substituido[campo] = true;
      setEstado((atual) => ({ ...atual, loading: false, [campo]: valor }));
    };
    try {
      const [obrigacoes, agenda, curvas, resumo] = await Promise.all([
        contabilService.getObrigacoesMes(ref.ano, ref.mes, {
          filtro: 'todos',
          force,
          onRevalidate: (fresh) => aplicar('obrigacoes', fresh),
        }),
        contabilService.getDashboardAgenda(hoje.getFullYear(), hoje.getMonth() + 1, {
          force,
          onRevalidate: (fresh) => aplicar('agenda', fresh),
        }),
        empresaId
          ? contabilService.getFaturamentoCurvas(empresaId, 24, 'todos', {
            force,
            onRevalidate: (fresh) => aplicar('curvas', fresh),
          }).catch(() => null)
          : Promise.resolve(null),
        empresaId
          ? contabilService.getFaturamentoResumoCarteira(ref.ano, ref.mes, empresaId, {
            force,
            onRevalidate: (fresh) => aplicar('impostos', fresh?.impostos || null),
          }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!vigente()) return;
      setEstado((atual) => ({
        loading: false,
        erro: '',
        obrigacoes: substituido.obrigacoes ? atual.obrigacoes : obrigacoes,
        agenda: substituido.agenda ? atual.agenda : agenda,
        curvas: substituido.curvas ? atual.curvas : curvas,
        impostos: substituido.impostos ? atual.impostos : (resumo?.impostos || null),
      }));
    } catch (erro) {
      if (!vigente()) return;
      setEstado((atual) => ({
        ...atual,
        loading: false,
        erro: atual.obrigacoes && atual.agenda
          ? ''
          : (erro?.message || 'Não foi possível carregar a visão geral.'),
      }));
    }
  }, [anoAberto, mesAberto, empresaId]);

  useEffect(() => { carregar(); }, [carregar, cartao?.empresa_id]);

  const dados = useMemo(() => {
    const linha = (estado.obrigacoes?.linhas || []).find((item) => String(item.empresaId) === String(cartao?.empresa_id));
    const obrigacoes = obrigacoesDaLinha(linha);
    const concluidas = obrigacoes.filter((item) => item.feito === true);
    const pendentes = obrigacoes.filter((item) => item.feito === false);
    const percentual = obrigacoes.length ? Math.round((concluidas.length / obrigacoes.length) * 100) : 0;
    const bloco = blocoDoRegime(cartao?.regime_tributario);
    const prazos = (estado.agenda?.blocos || [])
      .filter((item) => item.id === bloco)
      .flatMap((item) => item.linhas || [])
      .sort((a, b) => prazoOrdem(a.prazo) - prazoOrdem(b.prazo));
    const percentualPendente = obrigacoes.length ? 100 - percentual : 0;
    const pontos = estado.curvas?.pontos || [];
    const base = competenciaComReceita(pontos, anoAberto, mesAberto);
    const faturamento = {
      mes: somaJanela(pontos, base.ano, base.mes, 1),
      semestre: somaJanela(pontos, base.ano, base.mes, 6),
      doze: somaJanela(pontos, base.ano, base.mes, 12),
      rotuloMes: rotuloMes(base.ano, base.mes),
    };
    return { obrigacoes, concluidas, pendentes, percentual, percentualPendente, prazos, faturamento };
  }, [estado, cartao, anoAberto, mesAberto]);
  const anoAgenda = estado.agenda?.calendario?.ano || new Date().getFullYear();

  if (estado.loading) {
    return (
      <div className="empresa-overview empresa-overview--loading">
        <HubLoadingCentro text="Carregando…" />
      </div>
    );
  }

  return (
    <div className="empresa-overview ui-scroll-y">
      {estado.erro && <div className="empresa-overview__erro">{estado.erro} <button type="button" onClick={() => carregar({ force: true })}>Tentar novamente</button></div>}
      <div className="empresa-overview__par">
        <section className="empresa-overview__card empresa-overview__rotinas">
          <header><div><h2>Rotinas do mês</h2><p>Comprovantes da auditoria {RECORTE[recorte] || RECORTE.mes}.</p></div></header>
          <div className="empresa-overview__card-body">
            <div className="empresa-overview__faixa">
              <div className="empresa-overview__stack" aria-label={`${dados.percentual}% concluídas e ${dados.percentualPendente}% pendentes`}>
                <span style={{ width: `${dados.percentual}%` }}>{dados.percentual ? `${dados.percentual}%` : ''}</span>
                <span style={{ width: `${dados.percentualPendente}%` }}>{dados.percentualPendente ? `${dados.percentualPendente}%` : ''}</span>
              </div>
              <span className="empresa-overview__faixa-sep" aria-hidden="true">|</span>
              <div className="empresa-overview__legenda">
                <p><i className="is-concluida" /><span>Concluídas</span><strong>{dados.concluidas.length}</strong></p>
                <p><i className="is-pendente" /><span>Pendentes</span><strong>{dados.pendentes.length}</strong></p>
              </div>
            </div>
            <div className="empresa-overview__rotinas-lista ui-scroll-y">
              {dados.obrigacoes.map((item) => (
                <article key={item.tipo}>
                  <span>{item.label || 'Obrigação'}</span>
                  <i className={item.feito ? 'is-ok' : ''} title={item.feito ? 'Comprovante enviado' : 'Sem comprovante'} />
                </article>
              ))}
              {!dados.obrigacoes.length && <p className="empresa-overview__empty">Nenhuma obrigação de auditoria nesta competência.</p>}
            </div>
          </div>
        </section>

        <section className="empresa-overview__card empresa-overview__prazos">
          <header>
            <div><h2>Próximos prazos</h2><p>Prazos e eventos relevantes da empresa.</p></div>
            <Link href="/agenda">Ver agenda →</Link>
          </header>
          <div className="empresa-overview__prazos-lista ui-scroll-y">
            {dados.prazos.map((item) => {
              const dias = diasAtePrazo(item.prazo, anoAgenda);
              const dia = Number(String(item.prazo || '').split('/')[0]);
              return (
                <article key={item.key} className={dia === 10 && dias !== null && dias >= 0 ? 'is-perto' : undefined}>
                  <time>{prazoLabel(item.prazo)}</time>
                  <div><strong>{item.label}</strong><small>{item.periodoApuracao}</small></div>
                  <span>{prazoEmDias(item.prazo, anoAgenda)}</span>
                </article>
              );
            })}
            {!dados.prazos.length && <p className="empresa-overview__empty">Nenhum prazo encontrado para o período.</p>}
          </div>
        </section>
      </div>

      <section className="empresa-overview__receita-bloco" aria-label="Faturamento">
        <header>
          <h2>Faturamento</h2>
          <button type="button" onClick={() => onNavigate('faturamento')}>Ver faturamento →</button>
        </header>
        <div className="empresa-overview__receita">
          <article>
            <span>Receita do mês</span>
            <strong>{moeda(dados.faturamento.mes)}</strong>
            <small>{dados.faturamento.rotuloMes}</small>
          </article>
          <article>
            <span>Semestre</span>
            <strong>{moeda(dados.faturamento.semestre)}</strong>
            <small>últimos 6 meses</small>
          </article>
          <article>
            <span>Últimos 12 meses</span>
            <strong>{moeda(dados.faturamento.doze)}</strong>
            <small>acumulado</small>
          </article>
        </div>
        <div className="empresa-overview__receita empresa-overview__impostos">
          <article>
            <span>Imposto Simples Nacional</span>
            <strong>{moeda(estado.impostos?.das?.mes)}</strong>
            <small>do mês</small>
          </article>
          <article>
            <span>Imposto Lucro Presumido</span>
            <strong>{moeda(estado.impostos?.presumido?.mes)}</strong>
            <small>do mês</small>
          </article>
          <article>
            <span>Imposto total do ano</span>
            <strong>{moeda(estado.impostos?.totalAno)}</strong>
            <small>soma dos 12 meses</small>
          </article>
        </div>
      </section>
      <section className="empresa-overview__quadros" aria-label="Quadros desta empresa">
        <PipelineBoard resumo empresaId={cartao?.empresa_id} />
        <EmpresasQuadroBoard embedded cabecalho empresaTarefaId={cartao?.empresa_id} />
      </section>
    </div>
  );
}
