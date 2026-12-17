'use client';

import { useState, useEffect, useCallback, Fragment } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import DocumentPreviewFrame from '@/components/DocumentPreviewFrame';
import { MESES_CURTOS } from '@/components/Fiscal/CarteiraRail';
import { nomeArquivoContabil } from '@/utils/nomeArquivoFiscal';
import LancamentoOrigemPanel, { useLancamentoOrigem } from './LancamentoOrigem';
import CardLancamento, { CabecalhoCards, SubProcedencia } from './CardLancamento';

const TIPOS = [
  { id: 'balancete', label: 'Balancete' },
  { id: 'dre', label: 'DRE' },
  { id: 'balanco', label: 'Balanço patrimonial' },
  { id: 'razao', label: 'Razão' },
];

/* Um único layout, já personalizado. O seletor saiu da tela —
   o identificador continua indo ao backend porque o gerador de PDF
   ainda aceita mais de um modelo e o default antigo não é este. */
const MODELO_RELATORIO = 'ci';

const FORMATO_STORAGE = 'ctb-relatorio-formato';
const FORMATOS = [
  { id: 'sintetico', label: 'Sintético' },
  { id: 'entidade', label: 'Por entidade' },
  { id: 'completo', label: 'Completo' },
];

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatNumero(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '0,00';
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function polaridadeValor(v) {
  const n = Number(v) || 0;
  if (Math.abs(n) < 0.005) return 'zero';
  return n > 0 ? 'positivo' : 'negativo';
}

function formatValorComSinal(v, { moeda = true } = {}) {
  const n = Number(v) || 0;
  if (Math.abs(n) < 0.005) return moeda ? formatMoeda(0) : formatNumero(0);
  const abs = moeda ? formatMoeda(Math.abs(n)) : formatNumero(Math.abs(n));
  return `${n > 0 ? '+' : '−'} ${abs}`;
}

function classeSaldo(valor) {
  return Number(valor) < -0.005
    ? 'ctb-valor ctb-valor--invertido'
    : 'ctb-valor ctb-valor--saldo';
}

function formatDataPt(data) {
  if (!data) return '—';
  const s = String(data);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const [y, m, d] = s.slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(data);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
  }
  return s.slice(0, 10);
}

function formatDataBadge(data) {
  const s = String(data || '').slice(0, 10);
  const parts = s.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}`;
  }
  return formatDataPt(data);
}

function ladoPartida(m) {
  const deb = Number(m.debito) || 0;
  const cred = Number(m.credito) || 0;
  if (deb > 0 && cred === 0) return 'debito';
  if (cred > 0 && deb === 0) return 'credito';
  return 'misto';
}

function labelContaRazao(codigo, planoContas) {
  const c = planoContas.find((p) => p.codigo === codigo);
  if (!c) return { nome: codigo, codigo: '' };
  return { nome: (c.descricao || '').trim() || codigo, codigo: c.codigo };
}

/** CNPJ/CPF legível; devolve o original quando não reconhece. */
function formatDocumentoRel(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  return valor || '';
}

/**
 * Como mostrar o nome da contraparte.
 *
 * NFC-e de consumidor final não traz `xNome` no XML: sobra o CPF. O backend
 * resolve em três níveis e marca com flags — aqui só se traduz em cor:
 * nome próprio normal, nome herdado de outra nota da mesma empresa em
 * itálico com tooltip, e rótulo (`Consumidor final`) apagado, porque não é
 * nome de ninguém.
 */
function classeNome(base, e) {
  if (e?.nomeGenerico) return `${base} ${base}--rotulo`;
  if (e?.nomeInferido) return `${base} ${base}--inferido`;
  return base;
}

function tituloNome(e) {
  if (e?.nomeGenerico) return 'Documento sem nome no XML — nota de consumidor final.';
  if (e?.nomeInferido) return 'Nome recuperado de outra nota da mesma empresa com este mesmo documento.';
  return undefined;
}

/**
 * Quantas contrapartes abrem por conta antes do "ver todas".
 * Nos formatos "Por entidade" e "Completo" uma única conta analítica pode
 * trazer dezenas de entidades; com centenas de contas na tela isso vira
 * milhares de <tr> montados de uma vez. O limite corta o DOM na origem —
 * quem precisa do detalhe expande a conta específica.
 */
const ENT_PAGINA = 8;

/** Contrapartes que moveram a conta, na abertura "Por entidade". */
function LinhasEntidadesRel({ linha, formato, colunas, exigirAnalitica = true }) {
  // Hook antes de qualquer return: a ordem dos hooks não pode variar entre
  // renders (a mesma linha pode passar de oculta a visível ao trocar formato).
  const [expandido, setExpandido] = useState(false);

  const entidades = linha?.entidades || [];
  const oculto = formato === 'sintetico'
    || !entidades.length
    || (exigirAnalitica && !linha.analitica);
  if (oculto) return null;

  const visiveis = expandido ? entidades : entidades.slice(0, ENT_PAGINA);
  const restantes = entidades.length - visiveis.length;

  return (
    <>
      {visiveis.map((e, i) => (
        <tr key={`ent-${linha.codigo}-${i}`} className="ctb-ent-row">
          <td colSpan={colunas}>
            <span className="ctb-ent-item">
              <span className={classeNome('ctb-ent-item__nome', e)} title={tituloNome(e)}>
                {e.nome}
              </span>
              {e.documento && <span className="ctb-ent-item__doc">{formatDocumentoRel(e.documento)}</span>}
              <span className="ctb-ent-item__qtd">{e.qtd} mov.</span>
              <span className="ctb-ent-item__valor">
                D {formatMoeda(e.debito)} · C {formatMoeda(e.credito)}
              </span>
            </span>
          </td>
        </tr>
      ))}
      {(restantes > 0 || expandido) && (
        <tr className="ctb-ent-mais">
          <td colSpan={colunas}>
            <button
              type="button"
              className="ctb-ent-mais__btn"
              onClick={() => setExpandido((v) => !v)}
            >
              {expandido
                ? `recolher (mostrar ${ENT_PAGINA})`
                : `ver todas (${entidades.length})`}
            </button>
            {!expandido && (
              <span className="ctb-ent-mais__info">
                mostrando {visiveis.length} de {entidades.length} contrapartes
              </span>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ehContaBanco(codigo) {
  return /^1\.01\.|^1\.1\.1\./.test(String(codigo || ''));
}

/** Quantos movimentos cada conta do Razão abre de início. */
/* No Razão a conta já está no título do bloco: as colunas do meio são
   competência, débito e crédito, e o saldo corrente fecha à direita. */
// CardLancamento reserva a 2ª célula para a descrição. A competência vem
// depois dela; manter o `1fr` na 3ª célula deixava o histórico preso em 64 px
// e cada palavra virava uma linha, criando cartões gigantes.
const COLUNAS_RAZAO = '62px minmax(220px,1fr) 64px 100px 100px 110px 24px';

const RAZAO_PAGINA = 50;

/**
 * Uma conta do Razão = um bloco, com rolagem e paginação próprias.
 *
 * Por que paginar e não apenas rolar: `overflow-y` limita a ALTURA pintada,
 * mas o React continua montando todos os <tr> no DOM. Num razão de ano
 * inteiro são dezenas de milhares de nós — o custo está na montagem e no
 * layout, não na pintura, então só a rolagem não resolve (foi exatamente
 * assim que a aba do extrato travou anteriormente). Renderizar só as
 * primeiras N linhas é o que segura o navegador; a rolagem é conforto.
 */
function RazaoContaBloco({ conta, planoContas, formato, origem }) {
  const [busca, setBusca] = useState('');
  const [limite, setLimite] = useState(RAZAO_PAGINA);

  const movimentos = conta.movimentos || [];
  const termo = busca.trim().toLowerCase();

  const filtrados = termo
    ? movimentos.filter((m) => [
        m.historico,
        m.historicoTecnico,
        m.contaCodigo,
        labelContaRazao(m.contaCodigo, planoContas).nome,
        m.competencia,
        formatDataPt(m.data),
        m.procedencia?.nome,
      ].join(' ').toLowerCase().includes(termo))
    : movimentos;

  // Busca nova recomeça a paginação: senão o usuário filtra 3 resultados e
  // continua carregando páginas de um recorte que já não existe.
  useEffect(() => { setLimite(RAZAO_PAGINA); }, [termo, movimentos.length]);

  const visiveis = filtrados.slice(0, limite);
  const restantes = filtrados.length - visiveis.length;
  const temSaldoAnterior = Math.abs(Number(conta.saldoAnterior) || 0) > 0.005;

  return (
    <section className="ctb-bloco ctb-bloco--neutro ctb-bloco--razao">
      <header className="ctb-bloco__head">
        <h3 className="ctb-bloco__titulo">
          {conta.codigo ? (
            <>
              <span className="ctb-bloco__cod">{conta.codigo}</span>
              <span className="ctb-bloco__nome">{conta.descricao}</span>
            </>
          ) : (
            <span className="ctb-bloco__nome">Movimentos do período</span>
          )}
          <span className="ctb-bloco__contagem">
            {movimentos.length} mov.
          </span>
        </h3>
        <input
          type="search"
          className="fis-input fis-input--sm ctb-bloco__busca"
          placeholder="Buscar histórico, conta, data…"
          aria-label={`Buscar movimentos${conta.codigo ? ` da conta ${conta.codigo}` : ''}`}
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
      </header>

      {termo && (
        <p className="ctb-bloco__hint">
          Filtro só de leitura: os saldos e os totais continuam sendo os do
          período inteiro, como vêm do razão.
        </p>
      )}

      <div className="ctb-bloco__corpo ui-scroll-y">
        <div className="ctb-cards">
          <CabecalhoCards
            colunas={['Data', 'Histórico · conta', 'Comp.', 'Débito', 'Crédito', 'Saldo', '']}
            gridColunas={COLUNAS_RAZAO}
          />

          {temSaldoAnterior && (
            <div className="ctb-razao-saldo-ant" style={{ gridTemplateColumns: COLUNAS_RAZAO }}>
              <span className="ctb-razao-saldo-ant__rot">Saldo anterior ao período</span>
              <span className={classeSaldo(conta.saldoAnterior)}>{formatMoeda(conta.saldoAnterior)}</span>
            </div>
          )}

          {filtrados.length === 0 ? (
            <p className="fis-empty">
              {termo ? 'Nada encontrado nesta busca.' : 'Nenhum lançamento no período.'}
            </p>
          ) : (
            visiveis.map((m, i) => {
              const lado = ladoPartida(m);
              const contaEhBanco = ehContaBanco(m.contaCodigo);
              const destaque = contaEhBanco
                ? (lado === 'debito' ? 'entrada' : lado === 'credito' ? 'saida' : 'neutro')
                : (lado === 'debito' ? 'entrada' : lado === 'credito' ? 'saida' : 'neutro');
              const contaLbl = labelContaRazao(m.contaCodigo, planoContas);
              const deb = Number(m.debito) || 0;
              const cred = Number(m.credito) || 0;
              const aberta = origem?.abertaId === m.lancamentoId;
              return (
                <CardLancamento
                  key={`${m.data}-${m.contaCodigo}-${i}`}
                  data={formatDataBadge(m.data)}
                  dataTitulo={formatDataPt(m.data)}
                  titulo={m.historico}
                  subtitulo={formato === 'sintetico' ? null : (
                    <SubProcedencia procedencia={m.procedencia} formatDoc={formatDocumentoRel} />
                  )}
                  colunas={[
                    <span key="comp" className="ctb-card__comp">{m.competencia}</span>,
                    <span key="deb" className={deb > 0 ? 'ctb-card__num ctb-card__num--debito' : 'ctb-card__num ctb-card__num--zero'}>
                      {deb > 0 ? formatMoeda(deb) : '—'}
                    </span>,
                    <span key="cred" className={cred > 0 ? 'ctb-card__num ctb-card__num--credito' : 'ctb-card__num ctb-card__num--zero'}>
                      {cred > 0 ? formatMoeda(cred) : '—'}
                    </span>,
                  ]}
                  valor={formatMoeda(m.saldo)}
                  natureza={destaque}
                  clicavel={Boolean(m.lancamentoId)}
                  aberto={aberta}
                  onToggle={() => origem.alternar(m.lancamentoId)}
                  gridColunas={COLUNAS_RAZAO}
                >
                  <LancamentoOrigemPanel
                    dados={origem?.porLancamento[m.lancamentoId]}
                    carregando={origem?.carregandoId === m.lancamentoId}
                    erro={origem?.erro}
                  />
                </CardLancamento>
              );
            })
          )}

          {conta.codigo && movimentos.length > 0 && (
            <div className="ctb-razao-total-card" style={{ gridTemplateColumns: COLUNAS_RAZAO }}>
              <span className="ctb-razao-saldo-ant__rot">Totais da conta</span>
              <span className="ctb-card__num ctb-card__num--debito">{formatMoeda(conta.debito)}</span>
              <span className="ctb-card__num ctb-card__num--credito">{formatMoeda(conta.credito)}</span>
              <span className={classeSaldo(conta.saldo)}>{formatMoeda(conta.saldo)}</span>
            </div>
          )}
        </div>
      </div>

      {restantes > 0 && (
        <footer className="ctb-bloco__rodape">
          <span className="ctb-bloco__mostrando">
            mostrando {visiveis.length} de {filtrados.length}
            {termo ? ` (filtrados de ${movimentos.length})` : ''}
          </span>
          <button
            type="button"
            className="fis-btn fis-btn--sm"
            onClick={() => setLimite((v) => v + RAZAO_PAGINA)}
          >
            Carregar mais {Math.min(RAZAO_PAGINA, restantes)}
          </button>
          {restantes > RAZAO_PAGINA && (
            <button
              type="button"
              className="fis-btn fis-btn--sm fis-btn--ghost"
              onClick={() => setLimite(filtrados.length)}
            >
              Mostrar todos ({filtrados.length})
            </button>
          )}
        </footer>
      )}
    </section>
  );
}

export default function RelatoriosPanel({ empresaId, ano, mesOperacao, planoContas = [] }) {
  const [tipo, setTipo] = useState('balancete');
  const [formato, setFormato] = useState('entidade');
  const [periodoModo, setPeriodoModo] = useState('mes');
  const [anoRelatorio, setAnoRelatorio] = useState(Number(ano));
  const [anoInicio, setAnoInicio] = useState(Math.max(2000, Number(ano) - 4));
  const [anoFim, setAnoFim] = useState(Number(ano));
  const [mesIni, setMesIni] = useState(mesOperacao);
  const [mesFim, setMesFim] = useState(mesOperacao);
  const [contaRazao, setContaRazao] = useState('');
  const [dados, setDados] = useState(null);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState('');
  const [pdfBusy, setPdfBusy] = useState(false);
  const [visualizacao, setVisualizacao] = useState('html');
  const [pdfPreviewHtml, setPdfPreviewHtml] = useState('');
  const [previewEpoch, setPreviewEpoch] = useState(0);
  const [pdfPreviewBusy, setPdfPreviewBusy] = useState(false);

  // Mesmo painel de auditoria da tela de Lançamentos: a linha do Razão abre
  // o documento que a originou, no mesmo formato.
  const origemLanc = useLancamentoOrigem(empresaId);

  useEffect(() => {
    try { setFormato(localStorage.getItem(FORMATO_STORAGE) || 'entidade'); } catch { /* ignore */ }
  }, []);

  const escolherFormato = (id) => {
    setFormato(id);
    try { localStorage.setItem(FORMATO_STORAGE, id); } catch { /* ignore */ }
  };

  useEffect(() => {
    setMesIni(mesOperacao);
    setMesFim(mesOperacao);
  }, [mesOperacao]);

  useEffect(() => {
    setAnoRelatorio(Number(ano));
    setAnoFim(Number(ano));
  }, [ano]);

  const anosDisponiveis = Array.from({ length: 15 }, (_, i) => Number(ano) - i);

  const periodoParams = useCallback(() => {
    if (periodoModo === 'multi_ano') {
      return { ano: anoInicio, anoInicio, anoFim, mes: 'todos', formato };
    }
    if (periodoModo === 'ano') {
      return { ano: anoRelatorio, mes: 'todos', formato };
    }
    if (periodoModo === 'intervalo') {
      return { ano: anoRelatorio, mes: mesIni, mesFim, formato };
    }
    return { ano: anoRelatorio, mes: mesIni, formato };
  }, [periodoModo, anoRelatorio, anoInicio, anoFim, mesIni, mesFim, formato]);

  const carregar = useCallback(async ({ force = false } = {}) => {
    if (!empresaId) return;
    setLoading(true);
    setErro('');
    try {
      const p = periodoParams();
      const opts = { force };
      let r;
      if (tipo === 'balancete') {
        r = await contabilService.getContabilidadeBalanceteDominio(Number(empresaId), p, opts);
      } else if (tipo === 'dre') {
        r = await contabilService.getContabilidadeDre(Number(empresaId), p, opts);
      } else if (tipo === 'balanco') {
        r = await contabilService.getContabilidadeBalanco(Number(empresaId), p, opts);
      } else {
        r = await contabilService.getContabilidadeRazao(Number(empresaId), {
          ...p,
          conta: contaRazao || undefined,
        }, opts);
      }
      setDados(r);
    } catch (e) {
      setErro(e.message || 'Erro ao carregar relatório.');
      setDados(null);
    } finally {
      setLoading(false);
    }
  }, [empresaId, tipo, periodoParams, contaRazao]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const gerarPreviewPdf = useCallback(async () => {
    if (!empresaId) return;
    setPdfPreviewBusy(true);
    setErro('');
    try {
      const p = periodoParams();
      const rel = await contabilService.getContabilidadeRelatorioHtml(
        Number(empresaId),
        tipo,
        { ...p, conta: contaRazao || undefined, modelo: MODELO_RELATORIO },
      );
      setPdfPreviewHtml(rel?.html || '');
      setPreviewEpoch((e) => e + 1);
    } catch (e) {
      setErro(e.message || 'Erro ao gerar a prévia do PDF.');
      setPdfPreviewHtml('');
    } finally {
      setPdfPreviewBusy(false);
    }
  }, [empresaId, periodoParams, tipo, contaRazao]);

  useEffect(() => {
    if (visualizacao === 'pdf') gerarPreviewPdf();
  }, [visualizacao, gerarPreviewPdf]);

  const atualizarVisualizacao = async () => {
    if (visualizacao === 'pdf') {
      await gerarPreviewPdf();
      return;
    }
    await carregar({ force: true });
  };

  // A tela padrão é HTML/JSX + CSS. O PDF real fica disponível como uma
  // segunda visualização e para download.
  const baixarPdf = async () => {
    if (!empresaId || pdfBusy) return;
    setPdfBusy(true);
    setErro('');
    try {
      const p = periodoParams();
      const { blob } = await contabilService.gerarContabilidadeRelatorioPdf(
        Number(empresaId),
        tipo,
        { ...p, conta: contaRazao || undefined, modelo: MODELO_RELATORIO },
      );
      const periodoPdf = periodoModo === 'ano'
        ? { modo: 'ano', ano: anoRelatorio, mesIni: 1, mesFim: 12 }
        : periodoModo === 'multi_ano'
          ? { modo: 'multi_ano', anoInicio, anoFim, mesIni: 1, mesFim: 12 }
        : periodoModo === 'intervalo'
          ? { modo: 'intervalo', ano: anoRelatorio, mesIni, mesFim }
        : { modo: 'mes', ano: anoRelatorio, mesIni };
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = nomeArquivoContabil(
        tipo,
        dados?.empresa || { razao_social: 'empresa' },
        periodoPdf,
      );
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e.message || 'Erro ao gerar PDF.');
    } finally {
      setPdfBusy(false);
    }
  };

  const periodoLabel = dados?.periodo?.label || dados?.periodo?.labelCurto || '';

  const renderConteudo = () => {
    if (loading) {
      return <HubLoadingCentro text="Carregando relatório…" compact />;
    }
    if (erro) {
      return <p className="ctb-extrato-feedback ctb-extrato-feedback--err">{erro}</p>;
    }
    if (!dados) {
      return <p className="fis-empty">Selecione o período e aguarde o carregamento.</p>;
    }
    const resultadoExibido = tipo === 'dre'
      ? (dados.totais?.resultadoLiquido ?? dados.resultado)
      : dados.resultado;

    return (
      <>
          {resultadoExibido != null && (
            <p className="ctb-relatorios__resultado">
              Resultado do período:{' '}
              <strong className={`ctb-valor ctb-valor--${polaridadeValor(resultadoExibido)}`}>
                {formatValorComSinal(resultadoExibido)}
              </strong>
            </p>
          )}

          {tipo === 'balancete' && (
            <>
            <table className="ctb-lanc-table ctb-demo-table">
              <thead>
                  <tr>
                    <th>Código</th>
                    <th>Descrição</th>
                    <th>Saldo ant.</th>
                    <th>Débito</th>
                    <th>Crédito</th>
                    <th>Saldo atual</th>
                  </tr>
              </thead>
              <tbody>
                {(dados.linhas || []).length === 0 ? (
                  <tr><td colSpan={6} className="fis-empty">Sem movimento no período.</td></tr>
                ) : (
                  dados.linhas.map((ln, i) => (
                    <Fragment key={ln.id ?? `${ln.codigo}-${i}`}>
                    <tr
                      className={`${ln.analitica ? 'ctb-demo-row--analitica' : 'ctb-demo-row--sint'} ctb-demo-row--nivel-${Math.min(4, Math.max(1, Number(ln.nivel) || 1))}`}
                    >
                        <>
                          <td className="ctb-plano-codigo">{ln.codigo}</td>
                          <td className="ctb-demo-desc" style={{ '--ctb-tree-depth': Math.max(0, (Number(ln.nivel) || 1) - 1) }}><span className="ctb-demo-desc__nome">{ln.descricao}</span>{ln.observacao && <small className="ctb-relatorio-observacao">Obs.: {ln.observacao}</small>}</td>
                          <td className={classeSaldo(ln.saldoAnterior)}>{ln.saldoAnteriorFmt}</td>
                          <td className="ctb-valor ctb-valor--debito">{formatMoeda(ln.debito)}</td>
                          <td className="ctb-valor ctb-valor--credito">{formatMoeda(ln.credito)}</td>
                          <td className={classeSaldo(ln.saldoAtual)}>{ln.saldoAtualFmt}</td>
                        </>
                    </tr>
                    <LinhasEntidadesRel
                      linha={ln}
                      formato={dados.formato}
                      colunas={6}
                    />
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
            </>
          )}

          {tipo === 'dre' && (
            <table className="ctb-lanc-table ctb-demo-table">
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th style={{ textAlign: 'right' }}>Valor</th>
                </tr>
              </thead>
              <tbody>
                {(dados.linhas || []).length === 0 ? (
                  <tr><td colSpan={2} className="fis-empty">Sem dados para o período.</td></tr>
                ) : (
                  (dados.linhas || []).map((ln, i) => (
                    <Fragment key={`${ln.tipo}-${ln.codigo || ln.descricao}-${i}`}>
                    <tr className={`ctb-demo-dre--${ln.tipo} ctb-demo-dre--nivel-${Math.min(4, Math.max(1, (Number(ln.nivel) || 0) + 1))}${ln.destaque ? ' ctb-demo-dre--destaque' : ''}`}>
                      <td
                        className="ctb-demo-desc"
                        style={{ '--ctb-dre-depth': Math.max(0, Number(ln.nivel) || 0) }}
                      >
                        <span className="ctb-demo-desc__nome">{ln.descricao}</span>
                        {ln.observacao && <small className="ctb-relatorio-observacao">Obs.: {ln.observacao}</small>}
                      </td>
                      <td className={ln.valor == null ? '' : `ctb-valor ctb-valor--${polaridadeValor(ln.valor)}`}>
                        {ln.valor != null ? formatValorComSinal(ln.valor) : ''}
                      </td>
                    </tr>
                    {ln.tipo === 'conta' && (
                      <LinhasEntidadesRel
                        linha={ln}
                        formato={dados.formato}
                        colunas={2}
                        exigirAnalitica={false}
                      />
                    )}
                    </Fragment>
                  ))
                )}
              </tbody>
            </table>
          )}

          {tipo === 'balanco' && (
            <>
              <p className="ctb-plano-aviso-hint" style={{ marginBottom: 12 }}>
                Balanço patrimonial (A / P / PL) — árvore aberta. O balancete inclui também contas de resultado (3 e 4).
              </p>
              <div>
                {[['A'], ['P', 'PL']].map((tiposCol) => {
                  const titulos = { A: 'ATIVO', P: 'PASSIVO', PL: 'PATRIMÔNIO LÍQUIDO' };
                  const linhasCol = (dados.linhas || []).filter((ln) => tiposCol.includes(ln.tipo));
                  if (!linhasCol.length) return null;
                  return (
                    <div key={tiposCol.join('-')} className="ctb-balanco-col">
                      {tiposCol.map((tipoConta) => {
                        const linhasSec = (dados.linhas || []).filter((ln) => ln.tipo === tipoConta);
                        if (!linhasSec.length) return null;
                        return (
                          <div key={tipoConta} className="ctb-balanco-secao">
                            <h3 className="ctb-panel__section-title">{titulos[tipoConta]}</h3>
                            <table className="ctb-lanc-table ctb-demo-table">
                              <thead>
                                <tr>
                                    <>
                                      <th>Código</th>
                                      <th>Classif.</th>
                                      <th>Descrição</th>
                                      <th>Saldo</th>
                                    </>
                                </tr>
                              </thead>
                              <tbody>
                                {linhasSec.map((ln, i) => {
                                  const classif = ln.classificacao || ln.codigo;
                                  return (
                                    <Fragment key={ln.id ?? `${ln.codigo}-${i}`}>
                                    <tr className={`${ln.analitica ? 'ctb-demo-row--analitica' : 'ctb-demo-row--sint'} ctb-demo-row--nivel-${Math.min(4, Math.max(1, Number(ln.nivel) || 1))}`}>
                                        <>
                                          <td className="ctb-plano-codigo">{ln.codigo}</td>
                                          <td className="ctb-plano-codigo">{String(ln.codigo || '').split('.').slice(0, -1).join('.')}</td>
                                          <td className="ctb-demo-desc" style={{ '--ctb-tree-depth': Math.max(0, (Number(ln.nivel) || 1) - 1) }}>
                                            <span className="ctb-demo-desc__nome">{ln.descricao}</span>
                                            {ln.observacao && <small className="ctb-relatorio-observacao">Obs.: {ln.observacao}</small>}
                                          </td>
                                          <td className={classeSaldo(ln.saldoAtual)}>{ln.saldoAtualFmt}</td>
                                        </>
                                    </tr>
                                    <LinhasEntidadesRel
                                      linha={ln}
                                      formato={dados.formato}
                                      colunas={4}
                                    />
                                    </Fragment>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
              {(dados.linhas || []).length === 0 && (
                <p className="fis-empty">Sem saldo patrimonial no período.</p>
              )}
              {dados.resultadoExercicio != null && Math.abs(dados.resultadoExercicio) > 0.005 && (
                <p className="ctb-plano-aviso-hint">
                  Resultado do exercício (contas 3/4, ainda no razão):{' '}
                  <strong className={`ctb-valor ctb-valor--${polaridadeValor(dados.resultadoExercicio)}`}>
                    {formatValorComSinal(dados.resultadoExercicio)}
                  </strong>
                </p>
              )}
              {dados.totais && (
                <div className="ctb-relatorios__totais">
                  <span>Total Ativo: <strong className={classeSaldo(dados.totais.ativo)}>{formatMoeda(dados.totais.ativo)}</strong></span>
                  <span>Passivo + PL: <strong className={classeSaldo(dados.totais.passivoMaisPl)}>{formatMoeda(dados.totais.passivoMaisPl)}</strong></span>
                  {Math.abs(dados.totais.diferenca || 0) > 0.02 && (
                    <span className="ctb-relatorios__diff">
                      Diferença: <strong>{formatValorComSinal(dados.totais.diferenca)}</strong>
                      {' '}(transferir resultado para Lucros acumulados / PL)
                    </span>
                  )}
                </div>
              )}
            </>
          )}

          {tipo === 'razao' && (
            <>
              <div className="ctb-lanc-legenda ctb-lanc-legenda--razao">
                <span className={`ctb-lanc-legenda__item${contaRazao && ehContaBanco(contaRazao) ? ' ctb-lanc-legenda__item--entrada' : ''}`}>
                  ● Débito na conta{contaRazao && ehContaBanco(contaRazao) ? ' · entrada no banco' : ''}
                </span>
                <span className={`ctb-lanc-legenda__item${contaRazao && ehContaBanco(contaRazao) ? ' ctb-lanc-legenda__item--saida' : ''}`}>
                  ● Crédito na conta{contaRazao && ehContaBanco(contaRazao) ? ' · saída do banco' : ''}
                </span>
                {!contaRazao && <span className="ctb-lanc-legenda__nota">Verde/vermelho somente nas contas bancárias.</span>}
              </div>
              {(dados.contas && dados.contas.length ? dados.contas : [{
                codigo: '',
                descricao: '',
                movimentos: dados.movimentos || [],
                debito: 0,
                credito: 0,
                saldoFmt: '',
              }]).map((conta) => (
                <RazaoContaBloco
                  key={conta.codigo || 'todas'}
                  conta={conta}
                  planoContas={planoContas}
                  formato={dados.formato}
                  origem={origemLanc}
                />
              ))}
            </>
          )}
      </>
    );
  };

  return (
    <div className="doc-wrap doc-wrap--embedded ctb-relatorios">
      <div className="doc-sticky">
        <div className="doc-toolbar">
          <span className="doc-toolbar__lab">Demonstrativo</span>
          <div className="doc-seg" role="group" aria-label="Tipo de demonstrativo">
            {TIPOS.map((t) => (
              <button key={t.id} type="button" className={tipo === t.id ? 'on' : ''} onClick={() => setTipo(t.id)}>
                {t.label}
              </button>
            ))}
          </div>

          <span className="doc-sep" aria-hidden />
          <span className="doc-toolbar__lab">Abertura</span>
          <div className="doc-seg" role="group" aria-label="Abertura do relatório">
            {FORMATOS.map((f) => (
              <button key={f.id} type="button" className={formato === f.id ? 'on' : ''} onClick={() => escolherFormato(f.id)}>
                {f.label}
              </button>
            ))}
          </div>

          <span className="doc-sep" aria-hidden />
          <span className="doc-toolbar__lab">Visualização</span>
          <div className="doc-seg" role="group" aria-label="Formato de visualização">
            <button type="button" className={visualizacao === 'html' ? 'on' : ''} onClick={() => setVisualizacao('html')}>
              Tela
            </button>
            <button type="button" className={visualizacao === 'pdf' ? 'on' : ''} onClick={() => setVisualizacao('pdf')}>
              Preview PDF
            </button>
          </div>

          <div className="doc-toolbar__acoes">
            <button
              type="button"
              className="doc-btn"
              disabled={loading || pdfPreviewBusy}
              onClick={atualizarVisualizacao}
            >
              {pdfPreviewBusy ? 'Atualizando PDF…' : 'Atualizar'}
            </button>
            <button type="button" className="doc-btn doc-btn--primary" disabled={pdfBusy} onClick={baixarPdf}>
              {pdfBusy ? 'Gerando PDF…' : 'Gerar PDF'}
            </button>
          </div>
        </div>

        <div className="doc-toolbar">
          <span className="doc-toolbar__lab">Período</span>
          <select className="doc-select" aria-label="Período" value={periodoModo} onChange={(e) => setPeriodoModo(e.target.value)}>
            <option value="mes">Mês único</option>
            <option value="intervalo">Intervalo de meses</option>
            <option value="ano">Ano inteiro</option>
            <option value="multi_ano">Vários anos</option>
          </select>

          {periodoModo !== 'multi_ano' && (
            <select className="doc-select" aria-label="Ano do relatório" value={anoRelatorio} onChange={(e) => setAnoRelatorio(Number(e.target.value))}>
              {anosDisponiveis.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
          {periodoModo === 'multi_ano' && (
            <>
              <span className="doc-toolbar__lab">De</span>
              <select className="doc-select" aria-label="Ano inicial" value={anoInicio} onChange={(e) => setAnoInicio(Number(e.target.value))}>
                {anosDisponiveis.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              <span className="doc-toolbar__lab">Até</span>
              <select className="doc-select" aria-label="Ano final" value={anoFim} onChange={(e) => setAnoFim(Number(e.target.value))}>
                {anosDisponiveis.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </>
          )}
          {periodoModo !== 'ano' && periodoModo !== 'multi_ano' && (
            <>
              <span className="doc-toolbar__lab">{periodoModo === 'intervalo' ? 'De' : 'Mês'}</span>
              <select className="doc-select" aria-label="Mês inicial" value={mesIni} onChange={(e) => setMesIni(Number(e.target.value))}>
                {MESES_CURTOS.map((m, i) => (
                  <option key={m} value={i + 1}>{m}/{anoRelatorio}</option>
                ))}
              </select>
            </>
          )}
          {periodoModo === 'intervalo' && (
            <>
              <span className="doc-toolbar__lab">Até</span>
              <select className="doc-select" aria-label="Mês final" value={mesFim} onChange={(e) => setMesFim(Number(e.target.value))}>
                {MESES_CURTOS.map((m, i) => (
                  <option key={m} value={i + 1}>{m}/{anoRelatorio}</option>
                ))}
              </select>
            </>
          )}

          {tipo === 'razao' && (
            <>
              <span className="doc-sep" aria-hidden />
              <span className="doc-toolbar__lab">Conta</span>
              <select className="doc-select ctb-relatorios__sel-conta" aria-label="Conta do razão" value={contaRazao} onChange={(e) => setContaRazao(e.target.value)}>
                <option value="">Todas as contas</option>
                {/* Vaga do referencial não tem lançamento — não filtra nada. */}
                {planoContas.filter((c) => c.analitica && !c.disponivel).map((c) => (
                  <option key={c.codigo} value={c.codigo}>{c.codigo} — {c.descricao}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      {visualizacao === 'pdf' ? (
        <div className="doc-scroll ctb-pdf-stage">
          {pdfPreviewBusy && !pdfPreviewHtml ? (
            <div className="ctb-relatorios__loading">Gerando prévia atualizada do PDF…</div>
          ) : pdfPreviewHtml ? (
            <DocumentPreviewFrame
              html={pdfPreviewHtml}
              remountKey={previewEpoch}
              className="ctb-pdf-frame"
              title={`Prévia PDF — ${TIPOS.find((t) => t.id === tipo)?.label || 'Relatório'}`}
            />
          ) : (
            <div className="fis-empty">{erro || 'Não foi possível exibir a prévia do PDF.'}</div>
          )}
        </div>
      ) : (
        <div className="ctb-relatorios__body ui-scroll-y">
          {dados && !loading && !erro && (
            <div className="ctb-relatorios__tela-head">
              <div>
                <h3>{TIPOS.find((t) => t.id === tipo)?.label || tipo}</h3>
                <p>{dados.empresa?.razao_social || dados.empresa?.nome || ''}</p>
              </div>
              <span>
                {dados.empresa?.cnpj ? `CNPJ ${dados.empresa.cnpj}` : ''}
                {periodoLabel ? `${dados.empresa?.cnpj ? ' · ' : ''}${periodoLabel}` : ''}
              </span>
            </div>
          )}
          {renderConteudo()}
        </div>
      )}
    </div>
  );
}
