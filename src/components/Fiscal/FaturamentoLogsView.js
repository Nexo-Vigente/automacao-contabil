'use client';

/**
 * Histórico de importações do Faturamento.
 * Vista EMBUTIDA no painel (não é modal — fica embutida como as outras
 * telas). Mostra as sessões de importação (1 por clique em Importar)
 * agrupadas por mês e, ao abrir uma sessão, os arquivos processados com o
 * MESMO motivo que o preview mostrou na hora — inclusive dos que falharam ou
 * saíram duplicados.
 *
 * Observação pura: não altera nada, só lê o que o backend já registrou.
 */
import { useEffect, useMemo, useState, useCallback } from 'react';
import { FaturamentoVoltarButton } from '@/components/Fiscal/FaturamentoSubviewControls';
import contabilService from '@/services/contabilService';
import './FaturamentoLogsView.css';

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const ORIGEM_LABEL = {
  pasta: 'Pasta',
  xml: 'XML',
  api: 'API NFS-e',
  sp_txt: 'TXT SP',
  sp_csv: 'CSV SP',
  osasco_csv: 'CSV Osasco',
  pgdas: 'PGDAS-D',
  manual: 'Manual',
  sieg: 'SIEG',
};

const RESULTADO_LABEL = {
  salva: 'Entraram',
  erro: 'Erro',
  duplicada: 'Duplicadas',
  fora_faturamento: 'Fora do faturamento',
  cancelamento: 'Cancelamentos',
};

const RESULTADO_CLASSE = {
  salva: 'fatlog-badge--ok',
  erro: 'fatlog-badge--erro',
  duplicada: 'fatlog-badge--neutro',
  fora_faturamento: 'fatlog-badge--neutro',
  cancelamento: 'fatlog-badge--aviso',
};

function fmtData(iso) {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return String(iso);
  }
}

function fmtValor(v) {
  if (v == null) return null;
  return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtCompetencia(c) {
  if (!c || String(c).length !== 6) return null;
  return `${String(c).slice(4, 6)}/${String(c).slice(0, 4)}`;
}

function chaveMes(iso) {
  if (!iso) return 'sem-data';
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function rotuloMes(iso) {
  if (!iso) return 'Sem data';
  const d = new Date(iso);
  return `${MESES[d.getMonth()]} / ${d.getFullYear()}`;
}

function StatusBadge({ status }) {
  const map = {
    em_andamento: { texto: 'Em andamento', classe: 'fatlog-badge--aviso' },
    concluida: { texto: 'Concluída', classe: 'fatlog-badge--ok' },
    abortada: { texto: 'Abortada', classe: 'fatlog-badge--erro' },
  };
  const info = map[status] || { texto: status || '—', classe: 'fatlog-badge--neutro' };
  return <span className={`fatlog-badge ${info.classe}`}>{info.texto}</span>;
}

export default function FaturamentoLogsView({ empresaId, empresaNome, onVoltar }) {
  const [ano, setAno] = useState('todos');
  const [mes, setMes] = useState('todos');
  const [sessoes, setSessoes] = useState([]);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState('');

  const [sessaoSelecionada, setSessaoSelecionada] = useState(null);
  const [detalhe, setDetalhe] = useState(null);
  const [detalheCarregando, setDetalheCarregando] = useState(false);
  const [detalheErro, setDetalheErro] = useState('');
  const [filtroResultado, setFiltroResultado] = useState('todos');
  const [baixandoId, setBaixandoId] = useState(null);
  const [baixandoErro, setBaixandoErro] = useState('');

  const anosOpcoes = useMemo(() => {
    const atual = new Date().getFullYear();
    const anos = [];
    for (let y = atual; y >= atual - 6; y -= 1) anos.push(y);
    return anos;
  }, []);

  const carregarSessoes = useCallback(async () => {
    if (!empresaId) return;
    setCarregando(true);
    setErro('');
    try {
      const data = await contabilService.listarImportacoesFaturamento(empresaId, ano, mes);
      setSessoes(Array.isArray(data?.sessoes) ? data.sessoes : []);
    } catch (e) {
      setErro(e?.message || 'Erro ao carregar histórico de importações.');
      setSessoes([]);
    } finally {
      setCarregando(false);
    }
  }, [empresaId, ano, mes]);

  useEffect(() => {
    setSessaoSelecionada(null);
    setDetalhe(null);
    setFiltroResultado('todos');
    carregarSessoes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [empresaId]);

  useEffect(() => {
    carregarSessoes();
  }, [carregarSessoes]);

  const abrirSessao = useCallback(async (sessao) => {
    setSessaoSelecionada(sessao);
    setDetalhe(null);
    setDetalheErro('');
    setFiltroResultado('todos');
    setDetalheCarregando(true);
    try {
      const data = await contabilService.obterImportacaoFaturamento(empresaId, sessao.id);
      setDetalhe(data);
    } catch (e) {
      setDetalheErro(e?.message || 'Erro ao carregar sessão de importação.');
    } finally {
      setDetalheCarregando(false);
    }
  }, [empresaId]);

  const voltarLista = useCallback(() => {
    setSessaoSelecionada(null);
    setDetalhe(null);
    setDetalheErro('');
  }, []);

  const baixarXml = useCallback(async (arquivo) => {
    if (!sessaoSelecionada) return;
    setBaixandoErro('');
    setBaixandoId(arquivo.id);
    try {
      const { blob, nomeArquivo } = await contabilService.baixarXmlImportacaoFaturamento(
        empresaId,
        sessaoSelecionada.id,
        arquivo.id,
      );
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nomeArquivo || arquivo.nomeArquivo || 'arquivo.xml';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (e) {
      setBaixandoErro(e?.message || 'Erro ao baixar XML.');
    } finally {
      setBaixandoId(null);
    }
  }, [empresaId, sessaoSelecionada]);

  const gruposPorMes = [];
  if (!sessaoSelecionada) {
    const mapa = new Map();
    for (const s of sessoes) {
      const k = chaveMes(s.iniciadoEm);
      if (!mapa.has(k)) mapa.set(k, { chave: k, rotulo: rotuloMes(s.iniciadoEm), itens: [] });
      mapa.get(k).itens.push(s);
    }
    gruposPorMes.push(...[...mapa.values()].sort((a, b) => (a.chave < b.chave ? 1 : -1)));
  }

  const arquivosFiltrados = (detalhe?.arquivos || []).filter(
    (a) => filtroResultado === 'todos' || a.resultado === filtroResultado
  );

  const contadoresResultado = detalhe
    ? {
      todos: detalhe.arquivos.length,
      salva: detalhe.sessao.notasSalvas,
      erro: detalhe.sessao.erros,
      duplicada: detalhe.sessao.duplicadas,
      fora_faturamento: detalhe.sessao.foraFaturamento,
      cancelamento: detalhe.sessao.cancelamentos,
    }
    : {};

  return (
    <div className="fatlog-view">
      <div className="fatsieg-chrome fatsieg-chrome--nav fatlog-view__head" role="banner">
        <div className="eh-l3-chips fatsieg-sub">
          <span className="fat-embed__titulo">
            {sessaoSelecionada ? 'Detalhe da importação' : 'Logs de importação'}
          </span>
          <span className="fat-embed__meta">
            {empresaNome || 'Empresa'} — histórico do que entrou, o que falhou e por quê.
          </span>
          <span className="fatsieg-sub__spacer" />
          <FaturamentoVoltarButton onClick={onVoltar} />
        </div>
      </div>

      <div className="fis-card fatlog-view__body ui-scroll-y">
        {!sessaoSelecionada && (
          <>
            <div className="fatlog-filtros">
              <label className="fatlog-filtro">
                <span className="fatlog-filtro__label">Ano</span>
                <select className="ui-input" value={ano} onChange={(e) => setAno(e.target.value)} aria-label="Filtrar por ano">
                  <option value="todos">Todos</option>
                  {anosOpcoes.map((y) => <option key={y} value={y}>{y}</option>)}
                </select>
              </label>
              <label className="fatlog-filtro">
                <span className="fatlog-filtro__label">Mês</span>
                <select className="ui-input" value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Filtrar por mês">
                  <option value="todos">Todos</option>
                  {MESES.map((label, i) => <option key={label} value={i + 1}>{label}</option>)}
                </select>
              </label>
            </div>

            {carregando && <p className="fis-empty">Carregando histórico…</p>}
            {!carregando && erro && <p className="fis-empty" style={{ color: 'var(--error)' }}>{erro}</p>}
            {!carregando && !erro && sessoes.length === 0 && (
              <p className="fis-empty">Nenhuma importação registrada neste período.</p>
            )}

            {!carregando && !erro && gruposPorMes.map((grupo) => (
              <div key={grupo.chave} className="fatlog-grupo-mes">
                <div className="fatlog-grupo-mes__titulo">{grupo.rotulo}</div>
                {grupo.itens.map((s) => (
                  <button
                    type="button"
                    key={s.id}
                    className="fatlog-sessao-row"
                    onClick={() => abrirSessao(s)}
                  >
                    <div className="fatlog-sessao-row__principal">
                      <span className="fatlog-badge fatlog-badge--neutro fatlog-sessao-row__data">{fmtData(s.iniciadoEm)}</span>
                      <span className="fatlog-sessao-row__origem">{ORIGEM_LABEL[s.origem] || s.origem}</span>
                      {s.rotulo && <span className="fatlog-sessao-row__rotulo" title={s.rotulo}>{s.rotulo}</span>}
                      {s.usuario && <span className="fatlog-sessao-row__usuario">{s.usuario}</span>}
                    </div>
                    <div className="fatlog-sessao-row__contadores">
                      <span>{s.arquivos} arquivo(s)</span>
                      <span>{s.notasSalvas} nota(s)</span>
                      {s.duplicadas > 0 && <span>{s.duplicadas} duplicada(s)</span>}
                      {s.erros > 0 && <span className="fatlog-contador--erro">{s.erros} erro(s)</span>}
                      {s.alarmeDocs && (
                        <span className="fatlog-badge fatlog-badge--erro" title="Documentos lidos > notas salvas — envelope pode ter ficado pela metade">
                          ⚠ docs {'>'} notas
                        </span>
                      )}
                      <StatusBadge status={s.status} />
                    </div>
                  </button>
                ))}
              </div>
            ))}
          </>
        )}

        {sessaoSelecionada && (
          <>
            <button type="button" className="fis-btn fis-btn--ghost fis-btn--sm fatlog-voltar" onClick={voltarLista}>
              ‹ Voltar ao histórico
            </button>

            {detalheCarregando && <p className="fis-empty">Carregando sessão…</p>}
            {!detalheCarregando && detalheErro && (
              <p className="fis-empty" style={{ color: 'var(--error)' }}>{detalheErro}</p>
            )}

            {!detalheCarregando && detalhe && (
              <>
                <div className="fatlog-sessao-resumo">
                  <div>
                    <strong>{fmtData(detalhe.sessao.iniciadoEm)}</strong>
                    {' · '}{ORIGEM_LABEL[detalhe.sessao.origem] || detalhe.sessao.origem}
                    {detalhe.sessao.rotulo ? ` · ${detalhe.sessao.rotulo}` : ''}
                    {detalhe.sessao.usuario ? ` · ${detalhe.sessao.usuario}` : ''}
                  </div>
                  <StatusBadge status={detalhe.sessao.status} />
                </div>

                <div className="fatlog-chips-resultado">
                  {['todos', 'salva', 'erro', 'duplicada', 'fora_faturamento', 'cancelamento'].map((r) => {
                    const qtd = contadoresResultado[r] || 0;
                    if (r !== 'todos' && qtd === 0) return null;
                    return (
                      <button
                        type="button"
                        key={r}
                        className={`fatlog-chip-resultado${filtroResultado === r ? ' fatlog-chip-resultado--ativo' : ''}`}
                        onClick={() => setFiltroResultado(r)}
                      >
                        {r === 'todos' ? 'Todos' : RESULTADO_LABEL[r]} ({qtd})
                      </button>
                    );
                  })}
                </div>

                {baixandoErro && <p className="fis-empty" style={{ color: 'var(--error)' }}>{baixandoErro}</p>}

                {arquivosFiltrados.length === 0 && (
                  <p className="fis-empty">Nenhum arquivo neste filtro.</p>
                )}

                {arquivosFiltrados.map((a) => (
                  <div key={a.id} className={`fatlog-arquivo-row ${RESULTADO_CLASSE[a.resultado] || ''}`}>
                    <div className="fatlog-arquivo-row__topo">
                      <span className="fatlog-arquivo-row__nome" title={a.nomeArquivo}>{a.nomeArquivo || 'arquivo'}</span>
                      <span className={`fatlog-badge ${RESULTADO_CLASSE[a.resultado] || 'fatlog-badge--neutro'}`}>
                        {RESULTADO_LABEL[a.resultado] || a.resultado}
                      </span>
                      {a.alarmeDocs && (
                        <span className="fatlog-badge fatlog-badge--erro" title="Documentos no arquivo > notas geradas">
                          ⚠ {a.docsNoArquivo} docs → {a.notasGeradas} nota(s)
                        </span>
                      )}
                    </div>
                    <div className="fatlog-arquivo-row__detalhe">
                      {a.chaveAcesso && <span>Chave: {a.chaveAcesso}</span>}
                      {fmtCompetencia(a.competencia) && <span>Competência: {fmtCompetencia(a.competencia)}</span>}
                      {a.valor != null && <span>Valor: {fmtValor(a.valor)}</span>}
                      {a.docsNoArquivo != null && !a.alarmeDocs && (
                        <span>{a.docsNoArquivo} doc(s) · {a.notasGeradas ?? 0} nota(s)</span>
                      )}
                    </div>
                    {a.motivo && <div className="fatlog-arquivo-row__motivo">{a.motivo}</div>}
                    {a.podeBaixarXml && (
                      <button
                        type="button"
                        className="fis-btn fis-btn--ghost fis-btn--sm fatlog-btn-baixar"
                        disabled={baixandoId === a.id}
                        onClick={() => baixarXml(a)}
                      >
                        {baixandoId === a.id ? 'Baixando…' : 'Baixar XML'}
                      </button>
                    )}
                  </div>
                ))}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
