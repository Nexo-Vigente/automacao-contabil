'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import contabilService from '@/services/contabilService';
import { formatCnpj } from '@/hooks/useFiscalPage';
import './CarteiraRail.css';

export const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
export const MESES_NOMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

/** Competência de referência da rotina mensal: o mês anterior ao atual. */
export function competenciaReferencia() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return { ano: d.getFullYear(), mes: d.getMonth() + 1 };
}

export function labelCompetencia(ref) {
  if (!ref) return '';
  return `${MESES_NOMES[ref.mes - 1]}/${ref.ano}`;
}

/** Vencimento do DAS: dia 20 do mês seguinte à competência. */
export function vencimentoDas(ref) {
  if (!ref) return '';
  const mes = ref.mes === 12 ? 1 : ref.mes + 1;
  const ano = ref.mes === 12 ? ref.ano + 1 : ref.ano;
  return `20/${String(mes).padStart(2, '0')}/${ano}`;
}

/** Próxima empresa com pendência na competência de referência (circular). */
export function proximaPendente(linhas, selectedId) {
  if (!Array.isArray(linhas) || !linhas.length) return null;
  const atual = linhas.findIndex((r) => String(r.empresaId) === String(selectedId));
  for (let k = 1; k <= linhas.length; k += 1) {
    const candidato = linhas[(atual + k) % linhas.length];
    if (!candidato.mesRefPronto && String(candidato.empresaId) !== String(selectedId)) {
      return candidato;
    }
  }
  return null;
}

/** Tipos pendentes da competência de referência (labels prontos pra exibir). */
export function tiposPendentes(row) {
  if (!row) return [];
  return (row.tiposAplicaveis || [])
    .filter((t) => {
      const ob = row.obrigacoes?.[t];
      return ob?.aplica && !ob?.feito;
    })
    .map((t) => row.obrigacoes?.[t]?.label || t.toUpperCase());
}

function nomeExibicao(row) {
  return row.nomeFantasia || row.razaoSocial || '—';
}

function certificadoEtiquetaLabel(cert) {
  if (!cert?.configurado) return null;
  if (cert.expirado) return 'Certificado expirado';
  if (cert.validoAte) {
    const d = new Date(cert.validoAte).toLocaleDateString('pt-BR', {
      month: '2-digit',
      year: 'numeric',
    });
    return `Certificado até ${d}`;
  }
  return 'Certificado ativo';
}

function certificadoEtiquetaCor(cert) {
  if (cert?.expirado || cert?.venceEmBreve) return 'cert-warn';
  return 'cert';
}

function mesclarEnrich(lista, enrichMap) {
  if (!enrichMap || !lista?.length) return lista;
  return lista.map((row) => {
    const ex = enrichMap[row.empresaId];
    if (!ex) return row;
    return {
      ...row,
      certificado: ex.certificado ?? row.certificado,
      etiquetas: ex.etiquetas ?? row.etiquetas,
      anexos: ex.anexos ?? row.anexos,
    };
  });
}

const DOT_CLASSE = {
  ok: 'ctr-dot--ok',
  atual: 'ctr-dot--now',
  atraso: 'ctr-dot--late',
  futuro: '',
};

const RAIL_STORAGE_KEY = 'ctr-carteira-rail-expanded';

function ChevronIcon({ direction = 'left' }) {
  const d = direction === 'left' ? 'M15 18l-6-6 6-6' : 'M9 18l6-6-6-6';
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** Envolve a coluna da carteira com botão para ocultar/mostrar (útil em compartilhamento de tela). */
export function RailCollapseWrap({ children }) {
  const [expanded, setExpanded] = useState(true);

  useEffect(() => {
    try {
      const stored = localStorage.getItem(RAIL_STORAGE_KEY);
      if (stored !== null) setExpanded(stored === 'true');
    } catch (_) {}
  }, []);

  function toggle() {
    setExpanded((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RAIL_STORAGE_KEY, String(next));
      } catch (_) {}
      return next;
    });
  }

  return (
    <div className={`ctr-rail-wrap${expanded ? '' : ' ctr-rail-wrap--collapsed'}`}>
      <div className="ctr-rail-wrap__panel" aria-hidden={!expanded}>
        {children}
      </div>
      <button
        type="button"
        className="ctr-rail__toggle"
        onClick={toggle}
        aria-label={expanded ? 'Ocultar carteira de empresas' : 'Mostrar carteira de empresas'}
        title={expanded ? 'Ocultar carteira (ideal para compartilhar tela)' : 'Mostrar carteira'}
      >
        <ChevronIcon direction={expanded ? 'left' : 'right'} />
      </button>
    </div>
  );
}

const DOT_TEXTO = {
  ok: 'entregue',
  atual: 'pendente — competência atual',
  atraso: 'em atraso',
  futuro: 'ainda não venceu',
};

function badgeInfo(row) {
  if (row.mesRefPronto) return { classe: 'ctr-badge--ok', texto: 'em dia' };
  return {
    classe: row.mesRefPendente ? 'ctr-badge--warn' : 'ctr-badge--late',
    texto: 'pendente',
  };
}

/** Skeleton de carregamento — padronizado entre os módulos (fiscal e contábil). */
export function CarteiraRailSkeleton({ count = 4 }) {
  return (
    <div className="ctr-rail__lista" aria-busy="true" aria-label="Carregando carteira">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="ctr-card ctr-card--skel" aria-hidden="true">
          <span className="ctr-skel ctr-skel--tag" />
          <span className="ctr-skel ctr-skel--title" />
          <span className="ctr-skel ctr-skel--meta" />
          <span className="ctr-skel ctr-skel--timeline" />
        </div>
      ))}
    </div>
  );
}

/**
 * Carteira fixa do módulo fiscal (SN ou LP): lista as empresas do regime com o
 * status mês a mês do ano da competência de referência. A competência ativa é
 * deduzida da data atual (mês anterior) — sem seleção manual de período.
 */
function CarteiraRailLista({
  linhas,
  loading,
  erro,
  ref,
  selectedId,
  onSelect,
}) {
  if (erro) return <p className="ctr-rail__msg ctr-rail__msg--erro">{erro}</p>;

  if (loading && !linhas.length) {
    return <CarteiraRailSkeleton />;
  }

  if (!erro && !linhas.length) {
    return <p className="ctr-rail__msg">Nenhuma empresa deste regime na carteira.</p>;
  }

  return (
    <div className="ctr-rail__lista">
      {linhas.map((row) => {
        const ativa = String(row.empresaId) === String(selectedId);
        const badge = badgeInfo(row);
        const faltam = tiposPendentes(row);
        const certLabel = certificadoEtiquetaLabel(row.certificado);
        const certCor = certificadoEtiquetaCor(row.certificado);
        const etiquetasManuais = row.etiquetas || [];
        return (
          <button
            key={row.empresaId}
            type="button"
            className={`ctr-card${ativa ? ' ctr-card--ativa' : ''}`}
            onClick={() => onSelect?.(row)}
          >
            {(row.municipio || certLabel || etiquetasManuais.length > 0) && (
              <span className="ctr-card__tags">
                {row.municipio && (
                  <span className="ctr-etiqueta ctr-etiqueta--rosa" title="Prefeitura">
                    {String(row.municipio).toUpperCase()}
                  </span>
                )}
                {certLabel && (
                  <span className={`ctr-etiqueta ctr-etiqueta--${certCor}`} title="Certificado A1">
                    {certLabel}
                  </span>
                )}
                {etiquetasManuais.slice(0, 2).map((et) => (
                  <span
                    key={et.id}
                    className={`ctr-etiqueta ctr-etiqueta--${et.cor || 'cinza'}`}
                  >
                    {et.nome}
                  </span>
                ))}
              </span>
            )}
            <span className="ctr-card__top">
              <span className="ctr-card__nome">{nomeExibicao(row)}</span>
              <span className={`ctr-badge ${badge.classe}`}>{badge.texto}</span>
            </span>
            <span className="ctr-card__meta">{formatCnpj(row.cnpj)}</span>
            <div className="ctr-timeline" aria-label={`Entregas ${ref.ano} por mês`}>
              {row.mesesStatus.map((st, idx) => {
                const mesNum = idx + 1;
                const ehRef = mesNum === ref.mes;
                return (
                  <div
                    key={idx}
                    className={`ctr-timeline__col${ehRef ? ' ctr-timeline__col--ref' : ''}`}
                  >
                    <span
                      className={`ctr-dot ${DOT_CLASSE[st]}`}
                      title={`${MESES_CURTOS[idx]}/${ref.ano} — ${DOT_TEXTO[st]}`}
                    />
                    <span className="ctr-timeline__mes">{MESES_CURTOS[idx]}</span>
                  </div>
                );
              })}
            </div>
            {faltam.length > 0 && (
              <span className="ctr-chips">
                {faltam.map((t) => (
                  <span key={t} className="ctr-chip ctr-chip--pend">
                    {t} ○
                  </span>
                ))}
              </span>
            )}
            {row.pendenciasAno > 0 && (
              <span className="ctr-chips">
                <span
                  className="ctr-chip ctr-chip--ano"
                  title="Competências anteriores no ano ainda não fechadas"
                >
                  {row.pendenciasAno} no ano
                </span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default function CarteiraRail({
  regime = 'sn',
  selectedId = null,
  onSelect = null,
  refreshKey = 0,
  onData = null,
  embedded = false,
}) {
  const ref = useMemo(() => competenciaReferencia(), []);
  const cacheInicial = contabilService.getCarteiraAnoCache(ref.ano, { regime, refMes: ref.mes });
  const [linhas, setLinhas] = useState(() => cacheInicial?.linhas || []);
  const [resumo, setResumo] = useState(() => cacheInicial?.resumo || null);
  const [loading, setLoading] = useState(() => !cacheInicial);
  const [erro, setErro] = useState('');

  const onDataRef = useRef(onData);
  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

  const carregar = useCallback(async (force = false) => {
    const aplicar = (data) => {
      const lns = data?.linhas || [];
      const res = data?.resumo || null;
      setLinhas(lns);
      setResumo(res);
      onDataRef.current?.({ linhas: lns, resumo: res, ref });
    };
    // Se já temos cache, não mostra skeleton — atualiza em silêncio (stale-while-revalidate)
    const temCache = !!contabilService.getCarteiraAnoCache(ref.ano, { regime, refMes: ref.mes });
    if (!temCache) setLoading(true);
    setErro('');
    try {
      const data = await contabilService.getCarteiraAno(ref.ano, {
        regime,
        refMes: ref.mes,
        refAno: ref.ano,
        force,
        onRevalidate: aplicar,
      });
      aplicar(data);
    } catch (e) {
      if (!contabilService.getCarteiraAnoCache(ref.ano, { regime, refMes: ref.mes })) {
        setLinhas([]);
        setResumo(null);
      }
      setErro(e.message || 'Erro ao carregar a carteira.');
    } finally {
      setLoading(false);
    }
  }, [regime, ref]);

  useEffect(() => {
    carregar(refreshKey > 0);
  }, [carregar, refreshKey]);

  const lista = (
    <CarteiraRailLista
      linhas={linhas}
      loading={loading}
      erro={erro}
      ref={ref}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  );

  if (embedded) {
    return lista;
  }

  return (
    <RailCollapseWrap>
      <aside className="ctr-rail" aria-label="Carteira de empresas do mês">
        <div className="ctr-rail__chrome">
          <div className="ctr-rail__head">
            <div>
              <p className="ctr-rail__titulo">Carteira do mês</p>
              <p className="ctr-rail__competencia">Competência {labelCompetencia(ref)}</p>
            </div>
            <button
              type="button"
              className="ctr-rail__refresh"
              title="Atualizar carteira"
              aria-label="Atualizar carteira"
              onClick={carregar}
              disabled={loading}
            >
              ↻
            </button>
          </div>

          {resumo && (
            <p className="ctr-rail__resumo">
              <strong>{resumo.total}</strong> empresa{resumo.total !== 1 ? 's' : ''} ·{' '}
              <strong className="ctr-ok">{resumo.completas}</strong> em dia no mês ·{' '}
              <strong className="ctr-pend">{resumo.pendentes}</strong> pendente{resumo.pendentes !== 1 ? 's' : ''} no mês
            </p>
          )}
        </div>

        {lista}

        <div className="ctr-legenda">
          <span><span className="ctr-dot ctr-dot--ok" /> entregue</span>
          <span><span className="ctr-dot ctr-dot--now" /> competência</span>
          <span><span className="ctr-dot ctr-dot--late" /> atraso no ano</span>
          <span><span className="ctr-dot" /> futuro</span>
          <span className="ctr-legenda__ref">
            Badge <strong>em dia</strong> = {MESES_CURTOS[ref.mes - 1]} ok · chip <strong>no ano</strong> = meses anteriores
          </span>
        </div>
      </aside>
    </RailCollapseWrap>
  );
}
