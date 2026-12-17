'use client';

import { useEffect, useMemo, useState } from 'react';
import { formatCnpj } from '@/hooks/useFiscalPage';
import contabilService from '@/services/contabilService';
import '../../app/faturamento/faturamento.css';

const MESES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];
const MESES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

function formatMoeda(v) {
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatData(d) {
  if (!d) return null;
  const s = String(d).slice(0, 10);
  const [y, m, day] = s.split('-');
  if (!y) return null;
  return `${day}/${m}/${y}`;
}

function normalizarAnexos(lista) {
  if (!Array.isArray(lista)) return [];
  const out = [];
  for (const raw of lista) {
    const s = String(raw || '').replace(/[^IVX]/gi, '').toUpperCase();
    if (['I', 'II', 'III', 'IV', 'V'].includes(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

function mesVazio(mesNum, competencia) {
  return {
    mes: mesNum,
    competencia,
    notas: [],
    tomadas: [],
    total: 0,
    totalServico: 0,
    totalComercio: 0,
    iss: 0,
    canceladas: 0,
    qtdTomadas: 0,
    totalTomadas: 0,
    porAnexo: { I: 0, II: 0, outros: 0 },
  };
}

function agruparPorAnoMes(notas, zeradas = [], tomadas = []) {
  const anos = {};
  const ensureAno = (anoKey) => {
    if (!anos[anoKey]) {
      anos[anoKey] = {
        ano: anoKey, meses: {}, total: 0, totalServico: 0, totalComercio: 0,
        qtd: 0, iss: 0, canceladas: 0, qtdTomadas: 0, totalTomadas: 0,
      };
    }
    return anos[anoKey];
  };
  const ensureMes = (anoKey, mesNum, competencia) => {
    const ano = ensureAno(anoKey);
    if (!ano.meses[mesNum]) {
      ano.meses[mesNum] = mesVazio(mesNum, competencia);
    }
    return ano.meses[mesNum];
  };

  for (const n of notas || []) {
    const comp = String(n.competencia || '');
    const anoKey = comp.slice(0, 4) || '????';
    const mesNum = Number(comp.slice(4, 6)) || 0;
    const ativa = n.situacao !== 'cancelada';
    const mes = ensureMes(anoKey, mesNum, comp);
    mes.notas.push(n);
    if (ativa) {
      const v = Number(n.valorReceita != null ? n.valorReceita : n.valorServico) || 0;
      mes.total += v;
      anos[anoKey].total += v;
      if (ehComercioNota(n)) {
        mes.totalComercio += v;
        anos[anoKey].totalComercio += v;
      } else {
        mes.totalServico += v;
        anos[anoKey].totalServico += v;
      }
      mes.iss += Number(n.valorIss) || 0;
      anos[anoKey].iss += Number(n.valorIss) || 0;
      anos[anoKey].qtd += 1;
      const pa = n.porAnexo || {};
      mes.porAnexo.I += Number(pa.I) || 0;
      mes.porAnexo.II += Number(pa.II) || 0;
      mes.porAnexo.outros += Number(pa.outros) || 0;
    } else {
      mes.canceladas += 1;
      anos[anoKey].canceladas += 1;
    }
  }

  for (const n of tomadas || []) {
    const comp = String(n.competencia || '');
    const anoKey = comp.slice(0, 4) || '????';
    const mesNum = Number(comp.slice(4, 6)) || 0;
    if (!mesNum) continue;
    const mes = ensureMes(anoKey, mesNum, comp);
    mes.tomadas.push(n);
    if (n.situacao !== 'cancelada') {
      const v = Number(n.valorServico) || 0;
      mes.qtdTomadas += 1;
      mes.totalTomadas += v;
      anos[anoKey].qtdTomadas += 1;
      anos[anoKey].totalTomadas += v;
    } else {
      mes.canceladas += 1;
      anos[anoKey].canceladas += 1;
    }
  }

  for (const z of zeradas || []) {
    const comp = String(z.competencia || '');
    const anoKey = comp.slice(0, 4) || '????';
    const mesNum = Number(comp.slice(4, 6)) || 0;
    if (!mesNum) continue;
    const mes = ensureMes(anoKey, mesNum, comp);
    if (!mes.notas.length && !mes.tomadas.length) {
      mes.zerado = true;
      mes.origemImport = z.origem;
      mes.confirmadoEm = z.confirmadoEm;
    }
  }
  return Object.values(anos)
    .sort((a, b) => b.ano.localeCompare(a.ano))
    .map((a) => ({
      ...a,
      meses: Object.values(a.meses).sort((x, y) => y.mes - x.mes),
    }));
}

function ehComercioNota(n) {
  return n.familia === 'comercio'
    || n.origem === 'nfe'
    || n.origem === 'nfce'
    || n.origem === 'sat';
}

/** Valores separados no cabeçalho fechado: Serviço · Comércio · Tomadas · Total */
function TotaisCabecalho({ totalServico = 0, totalComercio = 0, totalTomadas = 0, total = 0 }) {
  const temSplit = totalServico > 0 || totalComercio > 0 || totalTomadas > 0;
  if (!temSplit) {
    return <span className="fat-ano__total">{formatMoeda(total)}</span>;
  }
  return (
    <span className="fat-totais-cab">
      <span className="fat-totais-cab__item fat-totais-cab__item--servico">
        <em>Serviço</em> {formatMoeda(totalServico)}
      </span>
      <span className="fat-totais-cab__item fat-totais-cab__item--comercio">
        <em>Comércio</em> {formatMoeda(totalComercio)}
      </span>
      <span className="fat-totais-cab__item fat-totais-cab__item--tomada">
        <em>Tomadas</em> {formatMoeda(totalTomadas)}
      </span>
      <span className="fat-totais-cab__item fat-totais-cab__item--total">
        <em>Total</em> {formatMoeda(total)}
      </span>
    </span>
  );
}

function NotaCard({ nota, onExcluir, onToggleTributacao, onAbrir }) {
  const data = formatData(nota.dataEmissao);
  const cancelada = nota.situacao === 'cancelada';
  const soContabil = !!nota.apenasContabil;
  const tomada = nota.sentido === 'tomada';
  const comercio = !tomada && ehComercioNota(nota);
  const contraparteNome = tomada
    ? (nota.prestadorNome || nota.contraparteNome || nota.tomadorNome)
    : nota.tomadorNome;
  const contraparteDoc = tomada
    ? (nota.prestadorDoc || nota.contraparteDoc || nota.tomadorDoc)
    : nota.tomadorDoc;
  return (
    <article
      className={`fat-nota fat-nota--clicavel ${cancelada ? 'fat-nota--cancelada' : ''} ${soContabil ? 'fat-nota--so-contabil' : ''}`}
      onClick={() => onAbrir?.(nota)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onAbrir?.(nota); } }}
      role="button"
      tabIndex={0}
      title="Clique para ver a nota"
    >
      <div className="fat-nota__top">
        <div className="fat-nota__meta">
          {nota.numeroNfse && <span className="fat-nota__num">Nº {nota.numeroNfse}</span>}
          {cancelada && <span className="fis-tag fat-tag--cancel">Cancelada</span>}
          {tomada ? (
            <span className="fis-tag fat-tag--tomada">Tomada</span>
          ) : comercio ? (
            <span className="fis-tag fat-tag--comercio">Comércio</span>
          ) : (
            <span className="fis-tag fat-tag--servico">Serviço</span>
          )}
          <span className={`fis-tag ${['xml', 'nfe', 'nfce', 'sat', 'adn'].includes(nota.origem) ? 'fis-tag--ok' : 'fis-tag--info'}`}>
            {nota.origem === 'sat' ? 'SAT'
              : nota.origem === 'nfce' ? 'NFC-e'
                : nota.origem === 'nfe' ? 'NF-e'
                  : nota.origem === 'adn' ? 'ADN'
                    : nota.origem === 'pgdas' ? 'PGDAS'
                      : nota.origem === 'xml' ? 'NFS-e'
                        : 'Manual'}
          </span>
          <span className="fis-tag fis-tag--info" title="Canal de ingestão registrado; não é o modelo fiscal do documento.">
            {nota.canalImportacaoRotulo || 'Canal não registrado'}
          </span>
          {nota.anexoPrincipal && (
            <span className="fis-tag fat-tag--anexo" title={nota.anexoMisto ? 'Receita mista I+II' : `Anexo ${nota.anexoPrincipal}`}>
              Anexo {nota.anexoPrincipal}{nota.anexoMisto ? ' · misto' : ''}
            </span>
          )}
          {soContabil && (
            <span
              className="fis-tag fat-tag--contabil fat-tag--fora-tipo"
              title={nota.motivoFiscal || 'Fora da base fiscal'}
            >
              {nota.tipoForaFatLabel || 'Fora do fat'}
            </span>
          )}
          {data && <span className="fat-nota__data">{tomada ? 'Recebida' : 'Emitida'} {data}</span>}
        </div>
        <div className="fat-nota__acoes" onClick={(e) => e.stopPropagation()}>
          {!cancelada && !tomada && onToggleTributacao && (
            <button
              type="button"
              className="fis-btn fis-btn--ghost fis-btn--sm"
              onClick={() => onToggleTributacao(nota)}
              title={soContabil ? 'Voltar a incluir na apuração' : 'Tirar da apuração (mantém na contabilidade)'}
            >
              {soContabil ? 'Tributar' : 'Não tributar'}
            </button>
          )}
          <button type="button" className="fis-btn fis-btn--ghost fis-btn--sm" onClick={() => onExcluir(nota.id)}>
            Excluir
          </button>
        </div>
      </div>
      {(contraparteNome || contraparteDoc) && (
        <p className="fat-nota__tomador">
          <strong>{tomada ? 'Prestador:' : 'Tomador:'}</strong>{' '}
          {contraparteNome || (contraparteDoc ? 'Nome não informado no XML' : '—')}
          {contraparteDoc && (
            <span className="fat-nota__doc">
              {String(contraparteDoc).length === 14 ? formatCnpj(contraparteDoc) : contraparteDoc}
            </span>
          )}
        </p>
      )}
      {nota.descricaoServico && (
        <p className="fat-nota__desc">{nota.descricaoServico}</p>
      )}
      <div className="fat-nota__valores">
        <span className="fat-nota__valor">{formatMoeda(nota.valorServico)}</span>
      </div>
    </article>
  );
}

function ListaNotasFlat({ notas, onExcluir, onToggleTributacao, onAbrir }) {
  return (
    <div className="fat-mes__notas">
      {notas.map((n) => (
        <NotaCard key={n.id} nota={n} onExcluir={onExcluir} onToggleTributacao={onToggleTributacao} onAbrir={onAbrir} />
      ))}
    </div>
  );
}

function ListaNotasPorAnexo({ notas, anexosCadastro, onExcluir, onToggleTributacao, onAbrir }) {
  const multi = anexosCadastro.includes('I') && anexosCadastro.includes('II');
  if (!multi) {
    return (
      <ListaNotasFlat
        notas={notas}
        onExcluir={onExcluir}
        onToggleTributacao={onToggleTributacao}
        onAbrir={onAbrir}
      />
    );
  }

  const grupos = { I: [], II: [], outros: [] };
  for (const n of notas) {
    if (n.anexoPrincipal === 'I' && !n.anexoMisto) grupos.I.push(n);
    else if (n.anexoPrincipal === 'II' && !n.anexoMisto) grupos.II.push(n);
    else if (n.anexoMisto) {
      grupos.I.push(n);
      grupos.II.push(n);
    } else grupos.outros.push(n);
  }

  const blocos = [
    { key: 'I', label: 'Anexo I — Comércio / revenda', lista: grupos.I },
    { key: 'II', label: 'Anexo II — Indústria / produção', lista: grupos.II },
    { key: 'outros', label: 'Sem CFOP / a classificar', lista: grupos.outros },
  ].filter((b) => b.lista.length > 0);

  return (
    <div className="fat-mes__anexos">
      {blocos.map((b) => {
        const total = b.lista.reduce((s, n) => {
          if (b.key === 'I' || b.key === 'II') {
            return s + (Number(n.porAnexo?.[b.key]) || (n.anexoPrincipal === b.key ? Number(n.valorServico) : 0) || 0);
          }
          return s + (Number(n.valorServico) || 0);
        }, 0);
        return (
          <div key={b.key} className="fat-anexo-bloco">
            <div className="fat-anexo-bloco__head">
              <span className="fat-anexo-bloco__nome">{b.label}</span>
              <span className="fat-anexo-bloco__total">{formatMoeda(total)}</span>
            </div>
            <ListaNotasFlat
              notas={b.lista}
              onExcluir={onExcluir}
              onToggleTributacao={onToggleTributacao}
              onAbrir={onAbrir}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Accordion Serviço / Comércio / Tomadas dentro do mês (igual preview XML). */
function ListaNotasPorTipo({ notas, tomadas, anexosCadastro, onExcluir, onToggleTributacao, onAbrir }) {
  const [tipoAberto, setTipoAberto] = useState(null);

  const grupos = useMemo(() => {
    const servico = [];
    const comercio = [];
    for (const n of notas || []) {
      if (ehComercioNota(n)) comercio.push(n);
      else servico.push(n);
    }
    const tom = tomadas || [];
    const totalAtivo = (lista, { usarReceita = true } = {}) => lista
      .filter((n) => n.situacao !== 'cancelada')
      .reduce((s, n) => {
        const v = usarReceita
          ? (Number(n.valorReceita != null ? n.valorReceita : n.valorServico) || 0)
          : (Number(n.valorServico) || 0);
        return s + v;
      }, 0);
    const qtdAtiva = (lista) => lista.filter((n) => n.situacao !== 'cancelada').length;
    const qtdCanc = (lista) => lista.filter((n) => n.situacao === 'cancelada').length;
    return [
      { key: 'servico', nome: 'Serviço', itens: servico, total: totalAtivo(servico), ativas: qtdAtiva(servico), canceladas: qtdCanc(servico) },
      { key: 'comercio', nome: 'Comércio', itens: comercio, total: totalAtivo(comercio), ativas: qtdAtiva(comercio), canceladas: qtdCanc(comercio) },
      { key: 'tomadas', nome: 'Tomadas', itens: tom, total: totalAtivo(tom, { usarReceita: false }), ativas: qtdAtiva(tom), canceladas: qtdCanc(tom) },
    ].filter((g) => g.itens.length > 0);
  }, [notas, tomadas]);

  useEffect(() => {
    if (!grupos.length) {
      setTipoAberto(null);
      return;
    }
    // Mantém o tipo aberto só se ainda existir; senão fica fechado (usuário abre).
    setTipoAberto((atual) => (atual && grupos.some((g) => g.key === atual) ? atual : null));
  }, [grupos]);

  if (!grupos.length) return null;

  // Um único tipo → lista direta (sem accordion extra)
  if (grupos.length === 1) {
    const g = grupos[0];
    if (g.key === 'comercio') {
      return (
        <ListaNotasPorAnexo
          notas={g.itens}
          anexosCadastro={anexosCadastro}
          onExcluir={onExcluir}
          onToggleTributacao={onToggleTributacao}
          onAbrir={onAbrir}
        />
      );
    }
    return (
      <ListaNotasFlat
        notas={g.itens}
        onExcluir={onExcluir}
        onToggleTributacao={onToggleTributacao}
        onAbrir={onAbrir}
      />
    );
  }

  return (
    <div className="fat-mes__tipos">
      {grupos.map((g) => {
        const aberto = tipoAberto === g.key;
        return (
          <div
            key={g.key}
            className={`fat-mes fat-tipo-bloco fat-tipo-bloco--${g.key}${aberto ? ' fat-mes--open' : ''}`}
          >
            <button
              type="button"
              className="fat-mes__head"
              onClick={() => setTipoAberto((atual) => (atual === g.key ? null : g.key))}
            >
              <span className="fat-mes__chevron">{aberto ? '▼' : '▶'}</span>
              <span className="fat-mes__nome">{g.nome}</span>
              <span className="fat-mes__qtd">
                {g.ativas} ativa{g.ativas === 1 ? '' : 's'}
                {g.canceladas > 0 ? ` · ${g.canceladas} canc.` : ''}
              </span>
              <span className="fat-mes__total">{formatMoeda(g.total)}</span>
            </button>
            {aberto && (
              g.key === 'comercio' ? (
                <ListaNotasPorAnexo
                  notas={g.itens}
                  anexosCadastro={anexosCadastro}
                  onExcluir={onExcluir}
                  onToggleTributacao={onToggleTributacao}
                  onAbrir={onAbrir}
                />
              ) : (
                <ListaNotasFlat
                  notas={g.itens}
                  onExcluir={onExcluir}
                  onToggleTributacao={onToggleTributacao}
                  onAbrir={onAbrir}
                />
              )
            )}
          </div>
        );
      })}
    </div>
  );
}

function formatDoc(doc) {
  if (!doc) return '—';
  const d = String(doc).replace(/\D/g, '');
  if (d.length === 14) return formatCnpj(d);
  if (d.length === 11) {
    return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  }
  return String(doc);
}

function formatCep(cep) {
  const d = String(cep || '').replace(/\D/g, '');
  if (d.length === 8) return d.replace(/(\d{5})(\d{3})/, '$1-$2');
  return cep || '—';
}

function montarEnderecoLinha(dp, prefix) {
  if (!dp) return null;
  const logr = dp[`${prefix}Logradouro`];
  const num = dp[`${prefix}Numero`];
  const cpl = dp[`${prefix}Complemento`];
  const bairro = dp[`${prefix}Bairro`];
  const mun = dp[`${prefix}Municipio`];
  const uf = dp[`${prefix}Uf`];
  const cep = dp[`${prefix}Cep`];
  const parts = [];
  if (logr) parts.push(num ? `${logr}, ${num}` : logr);
  if (cpl) parts.push(cpl);
  if (bairro) parts.push(bairro);
  if (mun || uf) parts.push([mun, uf].filter(Boolean).join('/') );
  if (cep) parts.push(`CEP ${formatCep(cep)}`);
  return parts.length ? parts.join(' · ') : null;
}

function CampoDetalhe({ label, children, wide }) {
  if (children == null || children === '' || children === '—') return null;
  return (
    <div className={wide ? 'fat-nota-detalhe__wide' : undefined}>
      <span>{label}</span>
      <b>{children}</b>
    </div>
  );
}

function NotaDetalheModal({ empresaId, notaResumo, onClose }) {
  const [nota, setNota] = useState(notaResumo);
  const [loading, setLoading] = useState(true);
  const [erro, setErro] = useState('');
  const [mostrarXml, setMostrarXml] = useState(false);
  const [chaveCopiada, setChaveCopiada] = useState(false);

  async function copiarChave(chave) {
    if (!chave) return;
    try {
      await navigator.clipboard.writeText(String(chave));
      setChaveCopiada(true);
      setTimeout(() => setChaveCopiada(false), 2000);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = String(chave);
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setChaveCopiada(true);
        setTimeout(() => setChaveCopiada(false), 2000);
      } catch {
        /* ignore */
      }
    }
  }

  useEffect(() => {
    let cancel = false;
    (async () => {
      setLoading(true);
      setErro('');
      try {
        const det = await contabilService.buscarNotaFaturamento(empresaId, notaResumo.id);
        if (!cancel) setNota(det);
      } catch (e) {
        if (!cancel) {
          setErro(e.message || 'Não foi possível carregar o detalhe.');
          setNota(notaResumo);
        }
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => { cancel = true; };
  }, [empresaId, notaResumo]);

  const dp = nota?.dadosParseados || {};
  const itens = nota?.itens || dp.itens || [];
  const data = formatData(nota?.dataEmissao);
  const tomada = nota?.sentido === 'tomada' || nota?.tipoKey === 'tomada';
  const comercio = nota?.tipoKey === 'comercio'
    || (!tomada && ehComercioNota(nota || {}));
  const tipoKey = tomada ? 'tomada' : comercio ? 'comercio' : 'servico';
  // Rótulos curtos e claros no modal
  const tipoLabel = tomada
    ? 'Tomador'
    : (comercio ? 'Comércio' : 'Prestação de serviço');
  const docLabel = nota?.origem === 'sat' ? 'CF-e SAT'
    : nota?.origem === 'nfce' ? 'NFC-e'
      : nota?.origem === 'nfe' ? 'NF-e'
        : nota?.origem === 'adn' ? 'NFS-e (ADN)'
          : nota?.origem === 'xml' ? 'NFS-e'
            : (nota?.origem || 'Documento').toUpperCase();
  const prestadorNome = nota?.prestadorNome || dp.razaoPrestador || dp.fantasiaPrestador;
  const prestadorDoc = nota?.prestadorDoc || dp.cnpjPrestador;
  const endPrest = montarEnderecoLinha(dp, 'prestador')
    || [dp.prestadorMunicipio, dp.prestadorUf].filter(Boolean).join('/')
    || null;
  const endTom = montarEnderecoLinha(dp, 'tomador');
  const ehMercadoria = comercio || dp.layoutDetectado === 'nfe' || dp.layoutDetectado === 'nfce' || dp.layoutDetectado === 'sat';
  const numeroTitulo = `${docLabel} ${nota?.numeroNfse ? `Nº ${nota.numeroNfse}` : (nota?.id ? `#${nota.id}` : '')}${dp.serie ? ` · Série ${dp.serie}` : ''}`;

  return (
    <div className="fat-modal-overlay" onClick={onClose}>
      <div className="fat-modal fat-modal--wide fat-modal--shell fat-modal--danfe" onClick={(e) => e.stopPropagation()}>
        <div className="fat-modal__header">
          <div>
            <h3 className="fat-modal__title fat-modal__title--com-tipo">
              <span className={`fat-tipo-pill fat-tipo-pill--${tipoKey}`}>
                {tipoLabel}
              </span>
              <span className="fat-modal__title-num">{numeroTitulo}</span>
            </h3>
            <div className="fat-nota-detalhe__tipo-row fat-nota-detalhe__tipo-row--meta">
              {nota?.situacao === 'cancelada' && (
                <span className="fis-tag fat-tag--cancel">Cancelada</span>
              )}
              {nota?.apenasContabil && (
                <span className="fis-tag fat-tag--contabil">Só contábil</span>
              )}
              {nota?.anexoPrincipal && (
                <span className="fis-tag fat-tag--anexo">Anexo {nota.anexoPrincipal}</span>
              )}
            </div>
            <p className="fat-modal__subtitle">
              {data ? `${tomada ? 'Recebida' : 'Emitida'} ${data}` : 'Sem data'}
              {nota?.competencia ? ` · Competência ${nota.competencia.slice(4, 6)}/${nota.competencia.slice(0, 4)}` : ''}
              {dp.naturezaOperacao ? ` · ${dp.naturezaOperacao}` : ''}
            </p>
          </div>
          <button type="button" className="fat-modal__close" onClick={onClose} aria-label="Fechar">×</button>
        </div>
        <div className="fat-modal__body ui-scroll-y">
          {loading && <p className="fat-modal__sub">Carregando detalhe…</p>}
          {erro && <p className="fat-modal__erro">{erro}</p>}

          <div className="fat-nota-detalhe fat-nota-detalhe--danfe">
            <div className="fat-danfe-parties">
              <section className="fat-danfe-card fat-danfe-party">
                <h4>Prestador / Emitente</h4>
                <p className="fat-danfe-party__nome">{prestadorNome || '—'}</p>
                <p className="fat-danfe-party__doc">{formatDoc(prestadorDoc)}</p>
                {endPrest && <p className="fat-danfe-party__end">{endPrest}</p>}
                {(dp.imPrestador || dp.iePrestador) && (
                  <p className="fat-danfe-party__meta">
                    {dp.imPrestador ? `IM ${dp.imPrestador}` : ''}
                    {dp.imPrestador && dp.iePrestador ? ' · ' : ''}
                    {dp.iePrestador ? `IE ${dp.iePrestador}` : ''}
                  </p>
                )}
              </section>
              <section className="fat-danfe-card fat-danfe-party">
                <h4>{tomada ? 'Tomador (esta empresa)' : 'Tomador / Destinatário'}</h4>
                <p className="fat-danfe-party__nome">{nota?.tomadorNome || '—'}</p>
                <p className="fat-danfe-party__doc">{formatDoc(nota?.tomadorDoc)}</p>
                {endTom && <p className="fat-danfe-party__end">{endTom}</p>}
                {dp.ieTomador && (
                  <p className="fat-danfe-party__meta">IE {dp.ieTomador}</p>
                )}
              </section>
            </div>

            <section className="fat-danfe-card">
              <h4>Valores</h4>
              <div className="fat-nota-detalhe__grid">
                <CampoDetalhe label="Valor total">{formatMoeda(nota?.valorServico)}</CampoDetalhe>
                <CampoDetalhe label="Valor líquido">
                  {nota?.valorLiquido != null ? formatMoeda(nota.valorLiquido) : null}
                </CampoDetalhe>
                {ehMercadoria && (
                  <>
                    <CampoDetalhe label="Produtos (vProd)">
                      {dp.vProd != null ? formatMoeda(dp.vProd) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Desconto">
                      {dp.vDesc != null && dp.vDesc > 0 ? formatMoeda(dp.vDesc) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Frete">
                      {dp.vFrete != null && dp.vFrete > 0 ? formatMoeda(dp.vFrete) : null}
                    </CampoDetalhe>
                  </>
                )}
              </div>
            </section>

            <section className="fat-danfe-card">
              <h4>{ehMercadoria ? 'Impostos e modelo' : 'ISS e serviço'}</h4>
              <div className="fat-nota-detalhe__grid">
                {!ehMercadoria && (
                  <>
                    <CampoDetalhe label="ISS">
                      {nota?.valorIss != null ? formatMoeda(nota.valorIss) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Alíquota ISS">
                      {nota?.aliquotaIss != null
                        ? `${Number(nota.aliquotaIss).toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`
                        : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Código do serviço">{nota?.codigoServico}</CampoDetalhe>
                    <CampoDetalhe label="ISS retido">
                      {dp.issRetido === true ? 'Sim' : dp.issRetido === false ? 'Não' : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Código de verificação">{dp.codigoVerificacao}</CampoDetalhe>
                  </>
                )}
                {ehMercadoria && (
                  <>
                    <CampoDetalhe label="ICMS">
                      {dp.vICMS != null ? formatMoeda(dp.vICMS) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="IPI">
                      {dp.vIPI != null && dp.vIPI > 0 ? formatMoeda(dp.vIPI) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="PIS">
                      {dp.vPIS != null && dp.vPIS > 0 ? formatMoeda(dp.vPIS) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="COFINS">
                      {dp.vCOFINS != null && dp.vCOFINS > 0 ? formatMoeda(dp.vCOFINS) : null}
                    </CampoDetalhe>
                    <CampoDetalhe label="Modelo">{dp.modelo}</CampoDetalhe>
                    <CampoDetalhe label="Tipo NF">
                      {dp.tpNF === '0' ? '0 — Entrada' : dp.tpNF === '1' ? '1 — Saída' : dp.tpNF}
                    </CampoDetalhe>
                  </>
                )}
                {nota?.porAnexo && (nota.porAnexo.I > 0 || nota.porAnexo.II > 0) && (
                  <CampoDetalhe label="Por anexo (CFOP)" wide>
                    {[
                      nota.porAnexo.I > 0 ? `I ${formatMoeda(nota.porAnexo.I)}` : null,
                      nota.porAnexo.II > 0 ? `II ${formatMoeda(nota.porAnexo.II)}` : null,
                    ].filter(Boolean).join(' · ')}
                  </CampoDetalhe>
                )}
              </div>
            </section>

            <section className="fat-danfe-card">
              <h4>Identificação</h4>
              <div className="fat-nota-detalhe__grid">
                <CampoDetalhe label="Status SEFAZ / portal">
                  {dp.cStat || dp.statusOriginal || dp.xMotivo
                    ? [dp.cStat || dp.statusOriginal, dp.xMotivo].filter(Boolean).join(' — ')
                    : (nota?.situacao === 'cancelada' ? 'Cancelada' : 'Ativa')}
                </CampoDetalhe>
                <CampoDetalhe label="Layout XML">{dp.layoutDetectado}</CampoDetalhe>
                {nota?.motivoFiscal && (
                  <CampoDetalhe label="Motivo fiscal" wide>{nota.motivoFiscal}</CampoDetalhe>
                )}
              </div>
              {nota?.chaveAcesso && (
                <div className="fat-danfe-chave">
                  <span className="fat-danfe-chave__label">Chave de acesso</span>
                  <div className="fat-danfe-chave__row">
                    <code className="fat-nota-detalhe__chave">{nota.chaveAcesso}</code>
                    <button
                      type="button"
                      className="fis-btn fis-btn--ghost fis-btn--sm"
                      onClick={() => copiarChave(nota.chaveAcesso)}
                    >
                      {chaveCopiada ? 'Copiado!' : 'Copiar'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {nota?.descricaoServico && (
              <section className="fat-danfe-card">
                <h4>{ehMercadoria ? 'Natureza da operação' : 'Discriminação do serviço'}</h4>
                <p className="fat-danfe-desc">{nota.descricaoServico}</p>
              </section>
            )}

            {itens.length > 0 && (
              <section className="fat-danfe-card fat-nota-detalhe__itens">
                <h4>Itens / produtos ({itens.length})</h4>
                <div className="fat-nota-itens-scroll">
                  <table className="fat-nota-itens-table">
                    <thead>
                      <tr>
                        {ehMercadoria && <th>#</th>}
                        {ehMercadoria && <th>NCM</th>}
                        <th>CFOP</th>
                        <th>Descrição</th>
                        {ehMercadoria && <th className="r">Qtd</th>}
                        {ehMercadoria && <th>Un</th>}
                        {ehMercadoria && <th className="r">Unit.</th>}
                        <th className="r">Valor</th>
                        {ehMercadoria && <th>Anexo</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {itens.map((it, idx) => {
                        const suf = String(it.cfop || '').slice(-3);
                        const anLabel = ['101', '105', '106', '151', '401', '501', '505', '551', '601', '605', '651'].includes(suf) ? 'II'
                          : ['102', '104', '108', '152', '202', '403', '404', '405', '407', '502', '504', '508', '552', '602', '604', '608', '652'].includes(suf) ? 'I' : '—';
                        return (
                          <tr key={idx}>
                            {ehMercadoria && <td>{it.nItem || idx + 1}</td>}
                            {ehMercadoria && <td>{it.ncm || '—'}</td>}
                            <td>{it.cfop || '—'}</td>
                            <td>{it.xProd || '—'}</td>
                            {ehMercadoria && (
                              <td className="r">
                                {it.qCom != null
                                  ? Number(it.qCom).toLocaleString('pt-BR', { maximumFractionDigits: 4 })
                                  : '—'}
                              </td>
                            )}
                            {ehMercadoria && <td>{it.uCom || '—'}</td>}
                            {ehMercadoria && (
                              <td className="r">{it.vUnCom != null ? formatMoeda(it.vUnCom) : '—'}</td>
                            )}
                            <td className="r">{formatMoeda(it.valor)}</td>
                            {ehMercadoria && <td>{anLabel}</td>}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {nota?.temXml && (
              <section className="fat-danfe-card fat-nota-detalhe__xml">
                <h4>XML</h4>
                <button type="button" className="fis-btn fis-btn--ghost fis-btn--sm" onClick={() => setMostrarXml((v) => !v)}>
                  {mostrarXml ? 'Ocultar XML bruto' : 'Ver XML bruto'}
                </button>
                {mostrarXml && nota.xmlConteudo && (
                  <pre className="fat-nota-xml">{nota.xmlConteudo}</pre>
                )}
                {mostrarXml && !nota.xmlConteudo && !loading && (
                  <p className="fat-modal__sub">XML não disponível nesta nota.</p>
                )}
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function MesBloco({ mes, ano, aberto, onToggle, onExcluir, onToggleTributacao, onAbrir, anexosCadastro }) {
  const mesKey = `${ano}-${mes.mes}`;
  const label = MESES[mes.mes - 1] || MESES_CURTO[mes.mes - 1] || mes.mes;
  const temTomadas = (mes.tomadas || []).length > 0;
  const zerado = !!mes.zerado && mes.notas.length === 0 && !temTomadas;
  const confirmado = formatData(mes.confirmadoEm);
  const multi = anexosCadastro.includes('I') && anexosCadastro.includes('II');
  const ativasEmitidas = mes.notas.filter((n) => n.situacao !== 'cancelada').length;
  return (
    <div className={`fat-mes ${aberto ? 'fat-mes--open' : ''} ${zerado ? 'fat-mes--zerado' : ''}`}>
      <button type="button" className="fat-mes__head" onClick={() => onToggle(mesKey)}>
        <span className="fat-mes__chevron">{aberto ? '▼' : '▶'}</span>
        <span className="fat-mes__nome">{label}</span>
        {zerado ? (
          <span className="fat-mes__qtd">
            <span className="fis-tag fis-tag--info">Sem faturamento · importado</span>
          </span>
        ) : (
          <span className="fat-mes__qtd">
            {ativasEmitidas} ativa{ativasEmitidas !== 1 ? 's' : ''}
            {mes.canceladas > 0 ? ` · ${mes.canceladas} cancelada${mes.canceladas > 1 ? 's' : ''}` : ''}
            {mes.qtdTomadas > 0 ? ` · ${mes.qtdTomadas} tomada${mes.qtdTomadas > 1 ? 's' : ''}` : ''}
            {multi && (mes.porAnexo?.I > 0 || mes.porAnexo?.II > 0) && (
              <span className="fat-mes__split">
                {' · '}
                {mes.porAnexo.I > 0 ? `I ${formatMoeda(mes.porAnexo.I)}` : ''}
                {mes.porAnexo.I > 0 && mes.porAnexo.II > 0 ? ' · ' : ''}
                {mes.porAnexo.II > 0 ? `II ${formatMoeda(mes.porAnexo.II)}` : ''}
              </span>
            )}
          </span>
        )}
        {!zerado && (
          <TotaisCabecalho
            totalServico={mes.totalServico}
            totalComercio={mes.totalComercio}
            totalTomadas={mes.totalTomadas}
            total={mes.total}
          />
        )}
        {zerado && <span className="fat-mes__total">{formatMoeda(0)}</span>}
      </button>
      {aberto && (
        zerado ? (
          <div className="fat-mes__zerado-info">
            Nenhuma nota emitida neste mês. Importação <strong>zerada</strong> registrada
            {mes.origemImport ? ` (${mes.origemImport})` : ''}
            {confirmado ? ` em ${confirmado}` : ''} — a consulta ao emissor nacional é a prova de
            ausência de faturamento. Este mês já está <strong>apurável</strong>.
          </div>
        ) : (
          <ListaNotasPorTipo
            notas={mes.notas}
            tomadas={mes.tomadas}
            anexosCadastro={anexosCadastro}
            onExcluir={onExcluir}
            onToggleTributacao={onToggleTributacao}
            onAbrir={onAbrir}
          />
        )
      )}
    </div>
  );
}

function ForaFaturamentoSecao({ porTipo, onExcluir, onToggleTributacao, onAbrir }) {
  const grupos = (porTipo || []).filter((g) => g?.qtd > 0 && Array.isArray(g.notas) && g.notas.length);
  if (!grupos.length) return null;
  const qtdTotal = grupos.reduce((s, g) => s + (g.qtd || 0), 0);
  const valorTotal = grupos.reduce((s, g) => s + (Number(g.total) || 0), 0);
  return (
    <section className="fat-fora-bloco" aria-label="Fora do faturamento">
      <h3 className="fat-fora-bloco__titulo">Fora do faturamento</h3>
      <p className="fat-fora-bloco__sub">
        Histórico para auditoria — não entra na receita ({qtdTotal} nota(s) · {formatMoeda(valorTotal)}).
        Separado por tipo para bater item a item.
      </p>
      {grupos.map((g) => (
        <div key={g.tipo} className="fat-fora-grupo">
          <div className="fat-fora-grupo__head">
            <span className="fat-fora-grupo__nome">
              {g.label || g.tipo}
              {' '}
              ({g.qtd})
            </span>
            <span className="fat-fora-grupo__tot">{formatMoeda(g.total)}</span>
          </div>
          <ListaNotasFlat
            notas={g.notas}
            onExcluir={onExcluir}
            onToggleTributacao={onToggleTributacao}
            onAbrir={onAbrir}
          />
        </div>
      ))}
    </section>
  );
}

export default function FaturamentoHistorico({
  notas,
  tomadas,
  importacoesZeradas,
  foraFatPorTipo,
  filtroAno,
  filtroMes,
  onExcluir,
  onToggleTributacao,
  empresaId,
  anexosSimples,
}) {
  const anexosCadastro = useMemo(() => normalizarAnexos(anexosSimples), [anexosSimples]);
  const grupos = useMemo(
    () => agruparPorAnoMes(notas, importacoesZeradas, tomadas),
    [notas, importacoesZeradas, tomadas],
  );
  const [anoAberto, setAnoAberto] = useState(null);
  const [mesAberto, setMesAberto] = useState(null);
  const [notaModal, setNotaModal] = useState(null);

  const mesUnico = filtroAno !== 'todos' && filtroMes !== 'todos';
  const anoUnico = filtroAno !== 'todos' && filtroMes === 'todos';
  const temFora = Array.isArray(foraFatPorTipo) && foraFatPorTipo.some((g) => g?.qtd > 0);

  useEffect(() => {
    if (!grupos.length) {
      setAnoAberto(null);
      setMesAberto(null);
      return;
    }
    // Filtro mês a mês: conteúdo direto (sem accordion). Demais casos começam fechados.
    if (mesUnico) {
      const a = String(filtroAno);
      const m = Number(filtroMes);
      setAnoAberto(a);
      setMesAberto(`${a}-${m}`);
      return;
    }
    setAnoAberto(anoUnico ? String(filtroAno) : null);
    setMesAberto(null);
  }, [grupos, filtroAno, filtroMes, mesUnico, anoUnico]);

  function toggleAno(ano) {
    setAnoAberto((atual) => (atual === ano ? null : ano));
    setMesAberto(null); // abre o ano com meses fechados — usuário escolhe o mês
  }

  function toggleMes(mesKey) {
    setMesAberto((atual) => (atual === mesKey ? null : mesKey));
  }

  if (!notas?.length && !tomadas?.length && !importacoesZeradas?.length && !temFora) return null;

  const propsLista = {
    onExcluir,
    onToggleTributacao,
    onAbrir: setNotaModal,
    anexosCadastro,
  };

  const modal = notaModal && empresaId ? (
    <NotaDetalheModal empresaId={empresaId} notaResumo={notaModal} onClose={() => setNotaModal(null)} />
  ) : null;

  const secaoFora = (
    <ForaFaturamentoSecao
      porTipo={foraFatPorTipo}
      onExcluir={onExcluir}
      onToggleTributacao={onToggleTributacao}
      onAbrir={setNotaModal}
    />
  );

  if (mesUnico && grupos[0]?.meses[0]) {
    const mes = grupos[0].meses.find((m) => m.mes === Number(filtroMes)) || grupos[0].meses[0];
    const mesZerado = !!mes.zerado && mes.notas.length === 0 && !(mes.tomadas || []).length;
    const confirmado = formatData(mes.confirmadoEm);
    const ativas = mes.notas.filter((n) => n.situacao !== 'cancelada').length;
    return (
      <>
        <div className="fat-historico">
          <div className="fat-historico__mes-direto">
            <h3 className="fat-historico__mes-titulo">
              {MESES[mes.mes - 1]} / {filtroAno}
            </h3>
            <span className="fat-historico__mes-resumo">
              {mesZerado
                ? 'Sem faturamento · importado'
                : `${ativas} ativas · ${formatMoeda(mes.total)}${mes.qtdTomadas ? ` · ${mes.qtdTomadas} tomada(s)` : ''}`}
            </span>
          </div>
          {mesZerado ? (
            <div className="fat-mes__zerado-info">
              Nenhuma nota emitida neste mês. Importação <strong>zerada</strong> registrada
              {mes.origemImport ? ` (${mes.origemImport})` : ''}
              {confirmado ? ` em ${confirmado}` : ''} — a consulta ao emissor nacional é a prova de
              ausência de faturamento. Este mês já está <strong>apurável</strong>.
            </div>
          ) : (
            <ListaNotasPorTipo
              notas={mes.notas}
              tomadas={mes.tomadas}
              {...propsLista}
            />
          )}
          {secaoFora}
        </div>
        {modal}
      </>
    );
  }

  if (!grupos.length && temFora) {
    return (
      <>
        <div className="fat-historico">{secaoFora}</div>
        {modal}
      </>
    );
  }

  return (
    <>
      <div className="fat-historico">
        {grupos.map((g) => {
          const anoOpen = anoAberto === g.ano || (anoUnico && String(filtroAno) === g.ano);
          return (
            <div key={g.ano} className={`fat-ano ${anoOpen ? 'fat-ano--open' : ''}`}>
              {!anoUnico && (
                <button type="button" className="fat-ano__head" onClick={() => toggleAno(g.ano)}>
                  <span className="fat-ano__chevron">{anoOpen ? '▼' : '▶'}</span>
                  <span className="fat-ano__nome">{g.ano}</span>
                  <span className="fat-ano__qtd">
                    {g.qtd} ativas · {g.meses.length} meses
                    {g.canceladas > 0 ? ` · ${g.canceladas} canceladas` : ''}
                    {g.qtdTomadas > 0 ? ` · ${g.qtdTomadas} tomadas` : ''}
                  </span>
                  <TotaisCabecalho
                    totalServico={g.totalServico}
                    totalComercio={g.totalComercio}
                    totalTomadas={g.totalTomadas}
                    total={g.total}
                  />
                </button>
              )}
              {anoUnico && (
                <div className="fat-ano__head fat-ano__head--static">
                  <span className="fat-ano__nome">Ano {g.ano}</span>
                  <span className="fat-ano__qtd">
                    {g.qtd} ativas · {g.meses.length} meses
                    {g.canceladas > 0 ? ` · ${g.canceladas} canceladas` : ''}
                    {g.qtdTomadas > 0 ? ` · ${g.qtdTomadas} tomadas` : ''}
                  </span>
                  <TotaisCabecalho
                    totalServico={g.totalServico}
                    totalComercio={g.totalComercio}
                    totalTomadas={g.totalTomadas}
                    total={g.total}
                  />
                </div>
              )}
              {anoOpen && (
                <div className="fat-ano__meses">
                  {g.meses.map((m) => (
                    <MesBloco
                      key={`${g.ano}-${m.mes}`}
                      mes={m}
                      ano={g.ano}
                      aberto={mesAberto === `${g.ano}-${m.mes}`}
                      onToggle={toggleMes}
                      {...propsLista}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {secaoFora}
      </div>
      {modal}
    </>
  );
}
