'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import LoginPrompt from '@/components/LoginPrompt/LoginPrompt';
import contabilService from '@/services/contabilService';
import { hubUrl } from '@/lib/hubRoutes';
import {
  MESES,
  competenciaFromAnoMes,
  mesAnteriorDefaults,
  formatCpf,
  formatMoney,
  statusProlaboreLabel,
} from '@/lib/esocialConstants';
import { aplicarModeloProlabore } from '@/lib/esocialModeloInicial';
import { buildEsocialSocioPayload } from '@/lib/esocialSocioPayload';
import { notificarToast } from '@/components/Toast/Toast';
import SocioEditorPanel from './SocioEditorPanel';
import EsocialEnvioView from './EsocialEnvioView';
import EmpregadorFpasTercs from './EmpregadorFpasTercs';
import EsocialProlaboreLista from './EsocialProlaboreLista';
import EsocialSemMovimentoView from './EsocialSemMovimentoView';
import EsocialHistoricoFolha from './EsocialHistoricoFolha';
import EsocialAvisos from './EsocialAvisos';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { useRegisterHubModuleStrip } from '@/components/EmpresaHub/HubFiscalChromeContext';
import { HubStripPillSelect, HubStripChipButton } from '@/components/EmpresaHub/HubStripControls';
import {
  FiscalToolbar,
  FiscalToolbarActions,
} from '@/components/Fiscal/FiscalToolbar';
import '../fiscal-modulos.css';
import './esocial.css';
import './EsocialHub.css';

const REGIME_LABEL = {
  lucro_presumido: 'LP',
  simples_nacional: 'SN',
  mei: 'MEI',
  lucro_real: 'LR',
};

/** screen: lista | historico | folha | editar | ver | enviar | sem_movimento | empresa */
const MENU = [
  { id: 'lista', label: 'Sócios da carteira', icon: 'users' },
  { id: 'rotina', label: 'Carteira LP', icon: 'check', href: hubUrl({ tab: 'lucro' }) },
];

function buildAnos() {
  const atual = new Date().getFullYear();
  return [atual, atual - 1, atual - 2];
}

function formatCnpj(v) {
  const d = String(v || '').replace(/\D/g, '').slice(0, 14);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

function mensagemSalvo(socio) {
  const nome = String(socio?.nome || 'sócio').split(' ')[0];
  if (socio?.cadastroOk) return `Dados de ${nome} salvos com sucesso — cadastro pronto para o eSocial.`;
  const faltam = (socio?.pendencias || []).join(', ');
  return faltam
    ? `Dados de ${nome} salvos. Para liberar o envio ainda falta: ${faltam}.`
    : `Dados de ${nome} salvos com sucesso.`;
}

export default function EsocialPanel({ embedded = false, empresaIdFixo = null, cartao = null }) {
  const searchParams = useSearchParams();
  const compUrl = searchParams.get('competencia');
  const { token, loading: authLoading } = useAuth();
  const def = mesAnteriorDefaults();
  const compInit = compUrl && /^\d{4}-\d{2}$/.test(compUrl) ? compUrl : null;
  const [screen, setScreen] = useState('lista');
  const [socioAtivo, setSocioAtivo] = useState(null);
  const [draft, setDraft] = useState(null);
  const [ano, setAno] = useState(compInit ? Number(compInit.slice(0, 4)) : def.ano);
  const [mes, setMes] = useState(compInit ? Number(compInit.slice(5, 7)) : def.mes);
  const [busca, setBusca] = useState('');
  const [soAtivos, setSoAtivos] = useState(false);
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [salvandoEmpresa, setSalvandoEmpresa] = useState(false);
  const empresaDadosRef = useRef(null);
  const [erroAmbiente, setErroAmbiente] = useState(false);
  const [listaRefresh, setListaRefresh] = useState(0);
  const [modoOperacao, setModoOperacao] = useState(null);
  const [temRecibosSandbox, setTemRecibosSandbox] = useState(false);

  const competencia = competenciaFromAnoMes(ano, mes);

  useEffect(() => {
    if (!token) return;
    // Modo do eSocial = Ambiente do escritório (Configuração do escritório). Sem chave própria.
    let cancelado = false;
    setErroAmbiente(false);
    setModoOperacao(null);
    contabilService.getEsocialConfig({ force: true }).then((cfg) => {
      if (cancelado) return;
      if (cfg?.modoOperacaoPadrao === 'sandbox' || cfg?.modoOperacaoPadrao === 'producao') {
        setModoOperacao(cfg.modoOperacaoPadrao);
      } else setErroAmbiente(true);
    }).catch(() => { if (!cancelado) setErroAmbiente(true); });
    return () => { cancelado = true; };
  }, [token]);

  const carregar = useCallback(() => {
    if (!token) return;
    const filtros = { competencia, busca, soAtivos };
    const cached = contabilService.getEsocialSociosCache(filtros);
    if (cached) setDados(cached);
    if (!cached) setLoading(true);
    setErro('');
    contabilService
      .getEsocialSocios(filtros, { onRevalidate: (fresh) => setDados(fresh) })
      .then(setDados)
      .catch((e) => {
        if (!cached) {
          setDados(null);
          setErro(e.message || 'Erro ao carregar sócios.');
        }
      })
      .finally(() => setLoading(false));
  }, [token, competencia, busca, soAtivos]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  function voltarLista() {
    setScreen(embedded ? 'historico' : 'lista');
    setSocioAtivo(null);
    setDraft(null);
    setListaRefresh((k) => k + 1);
    carregar();
  }

  async function abrirEditor(socio, readOnly) {
    setErro('');
    try {
      const full = await contabilService.getEsocialSocio(socio.id);
      const merged = aplicarModeloProlabore(full);
      setSocioAtivo(merged);
      setDraft(merged);
      setScreen(readOnly ? 'ver' : 'editar');
    } catch (e) {
      setErro(e.message || 'Erro ao abrir sócio.');
    }
  }

  async function abrirEnvio(socio, compOverride) {
    setErro('');
    const comp = compOverride || competencia;
    try {
      const full = await contabilService.getEsocialSocio(socio.id);
      const row = (dados?.linhas || []).find((l) => l.id === socio.id) || socio;
      if (compOverride) {
        const [y, m] = comp.split('-');
        setAno(Number(y));
        setMes(Number(m));
      }
      setSocioAtivo({
        ...aplicarModeloProlabore(full),
        prolaboreMes: row.prolaboreMes,
        pendencias: full.pendencias,
        cadastroOk: full.cadastroOk,
      });
      setScreen('enviar');
    } catch (e) {
      setErro(e.message || 'Erro ao abrir envio.');
    }
  }

  async function abrirEnvioPorLinha(linha) {
    try {
      const full = await contabilService.getEsocialSocio(linha.socioId);
      const [y, m] = linha.competencia.split('-');
      setAno(Number(y));
      setMes(Number(m));
      setSocioAtivo(aplicarModeloProlabore(full));
      setScreen('enviar');
    } catch (e) {
      setErro(e.message || 'Erro ao abrir envio.');
    }
  }

  async function abrirEditorPorId(socioId, readOnly = false) {
    try {
      const full = await contabilService.getEsocialSocio(socioId);
      setSocioAtivo(aplicarModeloProlabore(full));
      setDraft(aplicarModeloProlabore(full));
      setScreen(readOnly ? 'ver' : 'editar');
    } catch (e) {
      setErro(e.message || 'Erro ao abrir sócio.');
    }
  }

  async function salvarSocio() {
    if (!draft?.id) return;
    setSalvando(true);
    setErro('');
    try {
      const payload = buildEsocialSocioPayload(draft);
      const saved = await contabilService.updateEsocialSocio(draft.id, payload);
      const merged = aplicarModeloProlabore(saved);
      setDraft(merged);
      setSocioAtivo(merged);
      notificarToast(mensagemSalvo(saved));
      carregar();
    } catch (e) {
      setErro(e.message || 'Erro ao salvar.');
      notificarToast(e.message || 'Erro ao salvar os dados do sócio.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function handleSocioPipelineUpdated(socio) {
    try {
      const full = await contabilService.getEsocialSocio(socio.id);
      const row = (dados?.linhas || []).find((l) => l.id === socio.id);
      setSocioAtivo({
        ...aplicarModeloProlabore(full),
        prolaboreMes: row?.prolaboreMes,
      });
    } catch {
      setSocioAtivo(aplicarModeloProlabore(socio));
    }
    carregar();
  }

  useEffect(() => {
    if (embedded && empresaIdFixo) {
      setScreen('historico');
    }
  }, [embedded, empresaIdFixo]);

  useEffect(() => {
    if (screen !== 'enviar') setTemRecibosSandbox(false);
  }, [screen]);

  const ambienteRotulo = !modoOperacao ? '—' : modoOperacao === 'producao' ? 'Produção' : 'Simulado';
  const ambienteDica = modoOperacao === 'producao'
    ? 'Envio real ao eSocial. Para testar sem enviar, mude o Ambiente para Simulado em Configuração do escritório.'
    : 'Nada é enviado ao eSocial e os recibos são fictícios. Para enviar de verdade, mude o Ambiente para Produção em Configuração do escritório.';

  const emSubTela = screen !== 'lista' && screen !== 'historico' && screen !== 'folha' && screen !== 'avisos';

  const stripLeading = useMemo(() => {
    if (!embedded || !empresaIdFixo) return null;
    // chips Painel mensal | Histórico de folha (chip padrão da faixa ③).
    const naFolha = screen === 'folha';
    const nosAvisos = screen === 'avisos';
    return (
      <>
        <HubStripChipButton active={!naFolha && !nosAvisos} onClick={() => setScreen('historico')}>
          Painel mensal
        </HubStripChipButton>
        <HubStripChipButton active={naFolha} onClick={() => setScreen('folha')}>
          Histórico de folha
        </HubStripChipButton>
        <HubStripChipButton active={nosAvisos} onClick={() => setScreen('avisos')}>
          Avisos
        </HubStripChipButton>
      </>
    );
  }, [embedded, empresaIdFixo, ano, mes, screen]);

  const stripTrailing = useMemo(() => {
    if (!embedded || !empresaIdFixo) return null;
    return (
      <>
        <span className="eh-pill-field eh-pill-field--fixo" title={ambienteDica}>
          <span className="eh-pill-field__lbl">Ambiente</span>
          <span className="eh-pill-field__valor">{ambienteRotulo}</span>
        </span>
        {screen !== 'folha' && screen !== 'avisos' && (<>
        <HubStripPillSelect label="Ano" id="eso-hub-ano" value={ano} onChange={(e) => setAno(Number(e.target.value))}>
          {buildAnos().map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </HubStripPillSelect>
        <HubStripPillSelect label="Mês" id="eso-hub-mes" value={mes} onChange={(e) => setMes(Number(e.target.value))}>
          {MESES.map((m) => (
            <option key={m.v} value={m.v}>
              {m.l}
            </option>
          ))}
        </HubStripPillSelect>
        </>)}
      </>
    );
  }, [embedded, empresaIdFixo, ano, mes, ambienteRotulo, ambienteDica, screen]);

  useRegisterHubModuleStrip(embedded && !!empresaIdFixo, stripLeading, stripTrailing);

  if (!embedded && !authLoading && !token) return <LoginPrompt />;

  if (erroAmbiente) return <p role="alert">Não foi possível confirmar o ambiente do eSocial. Reabra o módulo.</p>;
  if (!modoOperacao) return <p role="status">Conferindo o ambiente do escritório…</p>;

  const linhasTodas = dados?.linhas || [];
  const linhas = embedded && cartao?.empresa_id
    ? linhasTodas.filter((r) => String(r.empresaId) === String(cartao.empresa_id))
    : linhasTodas;
  const resumo = embedded && cartao?.empresa_id ? {
    total: linhas.length,
    ativos: linhas.filter((l) => l.ativoEsocial).length,
    cadastroOk: linhas.filter((l) => l.cadastroOk).length,
    pendentesMes: linhas.filter((l) => l.ativoEsocial && l.prolaboreMes?.status !== 'transmitido').length,
  } : dados?.resumo;

  const menuItens = embedded ? MENU.filter((m) => !m.href) : MENU;
  const hubModoLista = embedded && screen === 'historico';

  const pageInner = (
    <div className={`fis-page fis-page--wide eso-page${embedded ? ' eso-page--embedded' : ''}`}>
      {!embedded && (
        <header className="fis-header">
          <h1 className="fis-title">e-Social — Pró-labore</h1>
          <p className="fis-subtitle">
            <strong>Editar</strong> = dados + consulta Receita (Início contrato) · <strong>Enviar pró-labore</strong> = transmitir eventos.
            Status na{' '}
            <Link href={hubUrl({ tab: 'lucro' })}>carteira Lucro Presumido</Link>.
          </p>
        </header>
      )}


      {!embedded && (
      <div className="eso-toolbar fis-card">
        <div className="eso-toolbar__grupo">
          <label className="fis-label">Ambiente</label>
          <span className="fis-select" title={ambienteDica} aria-readonly="true">{ambienteRotulo}</span>
        </div>
        <div className="eso-toolbar__grupo">
          <label className="fis-label">Ano</label>
          <select className="fis-select" value={ano} onChange={(e) => setAno(Number(e.target.value))}>
            {buildAnos().map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="eso-toolbar__grupo">
          <label className="fis-label">Mês</label>
          <select className="fis-select" value={mes} onChange={(e) => setMes(Number(e.target.value))}>
            {MESES.map((m) => <option key={m.v} value={m.v}>{m.l}</option>)}
          </select>
        </div>
        <div className="eso-toolbar__grupo eso-toolbar__grupo--grow">
          <label className="fis-label">Buscar</label>
          <input className="fis-input" type="search" placeholder="Empresa, sócio, CPF…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <label className="eso-check eso-toolbar__check">
          <input type="checkbox" checked={soAtivos} onChange={(e) => setSoAtivos(e.target.checked)} />
          <span>Só com pró-labore ativo</span>
        </label>
        <button type="button" className="fis-btn fis-btn--ghost" onClick={carregar}>Atualizar</button>
      </div>
      )}

      {resumo && screen === 'lista' && !embedded && (
        <div className="eso-resumo">
          <span><strong>{resumo.total}</strong> sócios</span>
          <span><strong>{resumo.ativos}</strong> ativos e-Social</span>
          <span><strong>{resumo.cadastroOk}</strong> cadastro OK</span>
          <span className="eso-resumo__pend"><strong>{resumo.pendentesMes}</strong> pendentes no mês</span>
        </div>
      )}

      {erro && <p className="eso-erro">{erro}</p>}

      <div className={`eso-layout${emSubTela || embedded ? ' eso-layout--editor-full' : ''}`}>
        {!emSubTela && !embedded && (
          <aside className="eso-sidebar">
            <nav className="eso-sidebar__nav">
              {menuItens.map((item) => (
                item.href ? (
                  <Link key={item.id} href={item.href} className="eso-sidebar__link">
                    {item.label}
                  </Link>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    className={`eso-sidebar__link ${screen === item.id || (item.id === 'lista' && screen === 'lista') ? 'eso-sidebar__link--ativo' : ''}`}
                    onClick={() => setScreen(item.id)}
                  >
                    {item.label}
                  </button>
                )
              ))}
            </nav>
            <div className="eso-sidebar__hint">
              <p>Dois passos distintos:</p>
              <ol>
                <li><strong>Editar</strong> — dados pessoais do sócio</li>
                <li><strong>Enviar pró-labore</strong> — transmitir S-1000…S-1299 (mock)</li>
              </ol>
            </div>
          </aside>
        )}

        <main className="eso-main">
          {screen === 'editar' || screen === 'ver' ? (
            <>
              <FiscalToolbar className="sn-view-toolbar">
                <span className="sn-view-toolbar__title">
                  {screen === 'ver' ? 'Dados do sócio' : 'Editar dados'}
                </span>
                {screen === 'editar' && (
                  <span className="eso-toolbar__legenda">
                    Campos com <span className="eso-field__req">borda vermelha</span> são obrigatórios para transmitir; o restante já vem pré-preenchido.
                  </span>
                )}
                <FiscalToolbarActions>
                  {screen === 'editar' && (
                    <button type="button" className="fis-btn" disabled={salvando} onClick={salvarSocio}>
                      {salvando ? 'Salvando…' : 'Salvar'}
                    </button>
                  )}
                  <button type="button" className="fis-btn fis-btn--ghost" onClick={voltarLista}>Voltar</button>
                </FiscalToolbarActions>
              </FiscalToolbar>
              <div className="eso-panel sn-view-card eso-panel--editor">
                <SocioEditorPanel
                  draft={draft}
                  onChange={setDraft}
                  readOnly={screen === 'ver'}
                  competencia={competencia}
                />
              </div>
            </>
          ) : screen === 'empresa' && embedded && cartao?.empresa_id ? (
            <>
              <FiscalToolbar className="sn-view-toolbar">
                <span className="sn-view-toolbar__title">Dados da empresa no eSocial</span>
                <FiscalToolbarActions>
                  <button
                    type="button"
                    className="fis-btn"
                    disabled={salvandoEmpresa}
                    onClick={async () => {
                      const ok = await empresaDadosRef.current?.salvar();
                      if (ok) voltarLista();
                    }}
                  >
                    {salvandoEmpresa ? 'Salvando…' : 'Salvar'}
                  </button>
                  <button type="button" className="fis-btn fis-btn--ghost" onClick={voltarLista}>Voltar</button>
                </FiscalToolbarActions>
              </FiscalToolbar>
              <div className="eso-panel sn-view-card eso-panel--editor">
                <EmpregadorFpasTercs
                  ref={empresaDadosRef}
                  empresaId={cartao.empresa_id}
                  competenciaSugerida={competencia}
                  onSalvandoChange={setSalvandoEmpresa}
                />
              </div>
            </>
          ) : screen === 'historico' && embedded && cartao?.empresa_id ? (
            <div className="eso-historico">
              <FiscalToolbar className="sn-view-toolbar">
                <span className="sn-view-toolbar__title">Painel mensal</span>
              </FiscalToolbar>
              <EsocialProlaboreLista
              key={listaRefresh}
              empresaId={cartao.empresa_id}
              ano={ano}
              mes={mes}
              regime={cartao.regime_tributario}
              modoOperacao={modoOperacao}
              onEnviar={abrirEnvioPorLinha}
              onEditarSocio={(socioId) => abrirEditorPorId(socioId, false)}
              onEditarEmpresa={() => setScreen('empresa')}
              onFecharSemMovimento={() => setScreen('sem_movimento')}
              />
            </div>
          ) : screen === 'avisos' && embedded && cartao?.empresa_id ? (
            <EsocialAvisos empresaId={cartao.empresa_id} />
          ) : screen === 'folha' && embedded && cartao?.empresa_id ? (
            <EsocialHistoricoFolha empresaId={cartao.empresa_id} modoOperacao={modoOperacao} />
          ) : screen === 'sem_movimento' && embedded && cartao?.empresa_id ? (
            <EsocialSemMovimentoView
              empresaId={cartao.empresa_id}
              competencia={competencia}
              modoOperacao={modoOperacao}
              onVoltar={voltarLista}
            />
          ) : screen === 'enviar' && socioAtivo ? (
            <EsocialEnvioView
              socio={socioAtivo}
              competencia={competencia}
              modoOperacao={modoOperacao}
              onVoltar={voltarLista}
              onSocioUpdated={handleSocioPipelineUpdated}
              onTemRecibosSandboxChange={setTemRecibosSandbox}
            />
          ) : (
            <div className="eso-panel sn-view-card">
              <h2 className="eso-panel__title">Sócios da carteira — {competencia}</h2>
              <p className="eso-panel__sub">
                Use <strong>Editar</strong> (consulta + dados) · <strong>Enviar pró-labore</strong> (transmitir).
              </p>
              {loading ? (
                embedded ? (
                  <HubLoadingCentro text="Carregando e-Social…" />
                ) : (
                  <HubLoadingCentro text="Carregando e-Social…" />
                )
              ) : !linhas.length ? (
                <p className="eso-vazio">
                  Nenhum sócio encontrado. Cadastre sócios no QSA da empresa ou marque &quot;Recebe pró-labore&quot; ao editar.
                </p>
              ) : (
                <div className="eso-table-wrap">
                  <table className="eso-table">
                    <thead>
                      <tr>
                        {!embedded && <th>Empresa</th>}
                        <th>Sócio</th>
                        <th>CPF</th>
                        <th>Pró-labore</th>
                        <th>Cadastro</th>
                        <th>Mês</th>
                        <th>Ações</th>
                      </tr>
                    </thead>
                    <tbody>
                      {linhas.map((row) => (
                        <tr key={row.id} className={row.ativoEsocial ? '' : 'eso-table__row--inativo'}>
                          {!embedded && (
                            <td>
                              <div className="eso-table__empresa">{row.razaoSocial || row.nomeFantasia}</div>
                              <div className="eso-table__meta">
                                {formatCnpj(row.cnpj)}
                                {' · '}
                                <span className="eso-regime">{REGIME_LABEL[row.regime] || row.regime}</span>
                              </div>
                            </td>
                          )}
                          <td>{row.nome || '—'}</td>
                          <td>{formatCpf(row.cpf) || '—'}</td>
                          <td>{row.ativoEsocial ? formatMoney(row.proLaboreMensal) : '—'}</td>
                          <td>
                            {row.cadastroOk ? (
                              <span className="eso-badge eso-badge--ok">OK</span>
                            ) : (
                              <span
                                className="eso-badge eso-badge--warn"
                                title={(row.pendencias || []).join(' · ')}
                              >
                                Incompleto
                              </span>
                            )}
                            {!row.cadastroOk && row.pendencias?.length > 0 && (
                              <ul className="eso-table__pendencias">
                                {row.pendencias.map((p) => <li key={p}>{p}</li>)}
                              </ul>
                            )}
                          </td>
                          <td>
                            {row.ativoEsocial ? (
                              <span className={`eso-badge eso-badge--${row.prolaboreMes?.status || 'rascunho'}`}>
                                {statusProlaboreLabel(row.prolaboreMes?.status)}
                              </span>
                            ) : '—'}
                          </td>
                          <td>
                            <div className="eso-table__actions eso-table__actions--stack">
                              {row.ativoEsocial ? (
                                <button
                                  type="button"
                                  className="eso-btn eso-btn--sm eso-btn--primary"
                                  onClick={() => abrirEnvio(row)}
                                >
                                  Enviar pró-labore
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="eso-btn eso-btn--sm eso-btn--primary"
                                  onClick={() => abrirEditor(row, false)}
                                >
                                  Ativar e cadastrar
                                </button>
                              )}
                              <button type="button" className="eso-btn eso-btn--sm" onClick={() => abrirEditor(row, false)}>
                                Editar dados
                              </button>
                              <button type="button" className="eso-btn eso-btn--sm eso-btn--ghost" onClick={() => abrirEditor(row, true)}>
                                Ver
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );

  if (embedded) {
    return (
      <div className="eso-page--hub">
        {pageInner}
      </div>
    );
  }

  return pageInner;
}
