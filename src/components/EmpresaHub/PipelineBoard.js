'use client';

/**
 * Pipeline de Execução Mensal — Board dinâmico.
 * Busca /api/pipeline/status?ano=&mes= e renderiza as 4 colunas:
 *   FATURAMENTO → APURAÇÃO → ENTREGAS → CONCLUÍDO
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import { getApiUrl, getApiHeaders } from '@/utils/apiUrl';
import { cartaoEhSandbox } from '@/lib/empresaSandbox';
import './EmpresaHub.css';

const REGIME_LABEL = {
  simples_nacional: 'SIMPLES',
  lucro_presumido: 'LUCRO P.',
  mei: 'MEI',
  lucro_real: 'LUCRO R.',
};

const REGIME_COR = {
  simples_nacional: 'verde',
  lucro_presumido: 'amarelo',
  mei: 'azul',
  lucro_real: 'amarelo',
};

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const COLUNAS_CFG = [
  { id: 'faturamento', label: 'FATURAMENTO',   dot: 'vermelho', mod: 'pendente',    vazio: 'Todas as empresas já importaram faturamento neste mês' },
  { id: 'apuracao',    label: 'APURAÇÃO',      dot: 'amarelo',  mod: 'apuracao',    vazio: 'Nenhuma empresa aguardando apuração' },
  { id: 'entregas',    label: 'ENTREGAS',       dot: 'azul',     mod: 'transmissao', vazio: 'Nenhuma empresa aguardando transmissão de guias' },
  { id: 'concluido',   label: 'CONCLUÍDO',      dot: 'verde',    mod: 'concluido',   vazio: 'Nenhuma empresa concluída ainda neste mês' },
];

function competenciaPadrao() {
  const hoje = new Date();
  let mes = hoje.getMonth(); // 0-indexado (mês anterior)
  let ano = hoje.getFullYear();
  if (mes === 0) { mes = 12; ano--; }
  return { ano, mes };
}

function nomeEmp(e) {
  return e?.nomeFantasia || e?.razaoSocial || '—';
}

/** Pipeline API usa camelCase; cartaoEhSandbox espera snake/campos de cartão. */
function empEhSandbox(e) {
  return cartaoEhSandbox({
    cnpj: e?.cnpj,
    nome_fantasia: e?.nomeFantasia,
    razao_social: e?.razaoSocial,
  });
}

// Ordem por regime (filtro/ordenação): Simples → Lucro Presumido → MEI → Lucro Real.
const ORDEM_REGIME = ['simples_nacional', 'lucro_presumido', 'mei', 'lucro_real'];

export default function PipelineBoard({ onProgresso, onAbrirEmpresa, mostrarMock = false, empresaId = null, resumo = false, acoesExtra = null } = {}) {
  const { ano: anoInicial, mes: mesInicial } = useMemo(competenciaPadrao, []);
  const [ano, setAno] = useState(anoInicial);
  const [mes, setMes] = useState(mesInicial);
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [filtroRegime, setFiltroRegime] = useState('todos'); // filtro por regime (chips)

  const carregar = useCallback(async (y, m) => {
    setLoading(true);
    setErro('');
    try {
      const res = await fetch(getApiUrl(`/api/pipeline/status?ano=${y}&mes=${m}`), {
        headers: getApiHeaders(),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.error || 'Erro ao carregar pipeline.');
      }
      const json = await res.json();
      setDados(json.colunas);
    } catch (e) {
      setErro(e.message);
      setDados(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    carregar(ano, mes);
  }, [ano, mes, carregar]);

  function navMes(dir) {
    let m = mes + dir;
    let y = ano;
    if (m < 1)  { m = 12; y--; }
    if (m > 12) { m = 1;  y++; }
    setMes(m);
    setAno(y);
  }

  const total = dados
    ? Object.values(dados).reduce((s, arr) => s + arr.length, 0)
    : 0;

  /** Colunas já sem MOCK (salvo se o toggle Mock estiver ligado). */
  const dadosVisiveis = useMemo(() => {
    if (!dados) return null;
    const out = {};
    for (const col of COLUNAS_CFG) {
      let lista = dados[col.id] || [];
      if (!mostrarMock) lista = lista.filter((e) => !empEhSandbox(e));
      if (empresaId) lista = lista.filter((e) => String(e.id) === String(empresaId));
      out[col.id] = lista;
    }
    return out;
  }, [dados, mostrarMock, empresaId]);

  // Progresso da carteira no mês: docs feitos / total (granular); concluídas p/ o rótulo.
  const progresso = useMemo(() => {
    if (!dadosVisiveis) return null;
    let ok = 0, tot = 0, empresas = 0, concluidas = 0;
    for (const col of COLUNAS_CFG) {
      for (const e of (dadosVisiveis[col.id] || [])) {
        empresas += 1;
        tot += Number(e.totalDocs) || 0;
        ok += Number(e.docsOk) || 0;
        if (col.id === 'concluido') concluidas += 1;
      }
    }
    const pct = tot > 0
      ? Math.round((ok / tot) * 100)
      : (empresas > 0 ? Math.round((concluidas / empresas) * 100) : 0);
    return { pct, empresas, concluidas, mesLabel: `${MESES[mes - 1]} ${ano}` };
  }, [dadosVisiveis, mes, ano]);

  useEffect(() => {
    if (onProgresso) onProgresso(progresso);
  }, [progresso, onProgresso]);

  // Regimes presentes na carteira (para os chips de filtro), na ordem oficial.
  const regimesDisponiveis = useMemo(() => {
    if (!dadosVisiveis) return [];
    const set = new Set();
    for (const col of COLUNAS_CFG) {
      for (const e of (dadosVisiveis[col.id] || [])) if (e.regime) set.add(e.regime);
    }
    return ORDEM_REGIME.filter((r) => set.has(r));
  }, [dadosVisiveis]);

  const competencia = (
    <div className="eh-pipeline__comp">
      <button type="button" className="eh-pipeline__comp-btn" onClick={() => navMes(-1)} aria-label="Mês anterior">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
      </button>
      <span className="eh-pipeline__comp-label">{MESES[mes - 1]} {ano}</span>
      <button type="button" className="eh-pipeline__comp-btn" onClick={() => navMes(1)} aria-label="Próximo mês">
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>
      </button>
    </div>
  );

  const botaoAgente = (
    <button type="button" className="eh-pipeline__btn-agente" disabled title="Em breve: executar tudo com agente IA">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" /></svg>
      Executar agente
    </button>
  );

  const chipsRegime = regimesDisponiveis.length > 1 && (
    <div className="eh-pipeline__filtros eh-pipeline__filtros--linha">
      <button type="button" className={`eh-pipeline__chip${filtroRegime === 'todos' ? ' on' : ''}`} onClick={() => setFiltroRegime('todos')}>Todos</button>
      {regimesDisponiveis.map((r) => (
        <button
          key={r}
          type="button"
          className={`eh-pipeline__chip eh-pipeline__chip--${REGIME_COR[r] || 'cinza'}${filtroRegime === r ? ' on' : ''}`}
          onClick={() => setFiltroRegime(r)}
        >
          {REGIME_LABEL[r]}
        </button>
      ))}
    </div>
  );

  return (
    <div className={`eh-pipeline${resumo ? ' eh-pipeline--resumo' : ''}`}>
      {resumo ? (
        <header className="eh-bloco__header">
          <div className="eh-bloco__id">
            <span className="eh-bloco__marca" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M4 12h10M4 17h16" /></svg>
            </span>
            <div>
              <h3>Fluxo de execução automático</h3>
              <p>Puxa o faturamento e segue a apuração, empresa por empresa.</p>
            </div>
          </div>
          <div className="eh-bloco__controles">
            {competencia}
            {chipsRegime && <><i className="eh-bloco__sep" />{chipsRegime}</>}
            <i className="eh-bloco__sep" />
            {botaoAgente}
            {acoesExtra}
          </div>
        </header>
      ) : (
      <div className="eh-pipeline__header">
        <div className="eh-pipeline__info">
          <h3 className="eh-pipeline__titulo">Pipeline de Execução Mensal</h3>
          <p className="eh-pipeline__desc">
            Visão automática — baseada no módulo de auditoria fiscal
          </p>
        </div>
        {competencia}
        {botaoAgente}
      </div>
      )}

      {loading && (
        <div className="eh-pipeline__loading">
          <span className="eh-pipeline__spinner" />
          Carregando pipeline de {MESES[mes - 1]}…
        </div>
      )}

      {erro && (
        <div className="eh-pipeline__erro">
          {erro}
          <button type="button" onClick={() => carregar(ano, mes)}>Tentar novamente</button>
        </div>
      )}

      {!resumo && !loading && !erro && dadosVisiveis && regimesDisponiveis.length > 1 && (
        <div className="eh-pipeline__filtros">
          <span className="eh-pipeline__filtros-lbl">Regime</span>
          <button
            type="button"
            className={`eh-pipeline__chip${filtroRegime === 'todos' ? ' on' : ''}`}
            onClick={() => setFiltroRegime('todos')}
          >
            Todos
          </button>
          {regimesDisponiveis.map((r) => (
            <button
              key={r}
              type="button"
              className={`eh-pipeline__chip eh-pipeline__chip--${REGIME_COR[r] || 'cinza'}${filtroRegime === r ? ' on' : ''}`}
              onClick={() => setFiltroRegime(r)}
            >
              {REGIME_LABEL[r]}
            </button>
          ))}
        </div>
      )}

      {!loading && !erro && dadosVisiveis && (
        <div className="eh-pipeline__board ui-scroll-x">
          {COLUNAS_CFG.map((col) => {
            const empresas = (dadosVisiveis[col.id] || [])
              .filter((e) => filtroRegime === 'todos' || e.regime === filtroRegime)
              .slice()
              .sort((a, b) => ORDEM_REGIME.indexOf(a.regime) - ORDEM_REGIME.indexOf(b.regime));
            return (
              <div key={col.id} className={`eh-pipeline__coluna eh-pipeline__coluna--${col.mod}`}>
                <div className="eh-pipeline__col-header">
                  <span className={`eh-pipeline__col-dot eh-pipeline__col-dot--${col.dot}`} />
                  <span className="eh-pipeline__col-nome">{col.label}</span>
                  <span className="eh-pipeline__col-badge">{empresas.length}</span>
                </div>
                <div className={`eh-pipeline__col-cards ui-scroll-y${empresas.length === 0 ? ' eh-pipeline__col-cards--vazio' : ''}`}>
                  {empresas.length === 0 ? (
                    <p className="eh-pipeline__vazio">
                      {filtroRegime === 'todos' ? col.vazio : 'Nenhuma empresa deste regime nesta etapa'}
                    </p>
                  ) : (
                    empresas.map((emp) => (
                      <div
                        key={emp.id}
                        className={`eh-pipeline__card eh-pipeline__card--reg-${REGIME_COR[emp.regime] || 'cinza'}${onAbrirEmpresa ? ' eh-pipeline__card--click' : ''}`}
                        onClick={onAbrirEmpresa ? () => onAbrirEmpresa(emp.id) : undefined}
                        role={onAbrirEmpresa ? 'button' : undefined}
                        tabIndex={onAbrirEmpresa ? 0 : undefined}
                        onKeyDown={
                          onAbrirEmpresa
                            ? (ev) => {
                                if (ev.key === 'Enter' || ev.key === ' ') {
                                  ev.preventDefault();
                                  onAbrirEmpresa(emp.id);
                                }
                              }
                            : undefined
                        }
                        title={onAbrirEmpresa ? 'Abrir empresa na Lista' : undefined}
                      >
                        <div className="eh-pipeline__card-badges">
                          <span className={`eh-pipeline__card-regime eh-pipeline__card-regime--${REGIME_COR[emp.regime] || 'cinza'}`}>
                            {REGIME_LABEL[emp.regime] || 'REGIME'}
                          </span>
                          {emp.totalDocs > 0 && (
                            <span className="eh-pipeline__card-progresso">
                              {emp.docsOk}/{emp.totalDocs}
                            </span>
                          )}
                        </div>
                        <span className="eh-pipeline__card-nome">{nomeEmp(emp)}</span>
                        {emp.pendentes?.length > 0 && (
                          <span className="eh-pipeline__card-status" title={emp.pendentes.join(', ')}>
                            {emp.pendentes.length === 1
                              ? emp.pendentes[0]
                              : `${emp.pendentes.length} pendências`}
                          </span>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!loading && !erro && total === 0 && dadosVisiveis && (
        <p className="eh-pipeline__sem-empresas">Nenhuma empresa fiscal cadastrada.</p>
      )}
    </div>
  );
}
