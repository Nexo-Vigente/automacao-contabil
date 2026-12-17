'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import contabilService from '@/services/contabilService';
import { formatCnpj } from '@/hooks/useFiscalPage';
import {
  MESES_CURTOS,
  RailCollapseWrap,
  CarteiraRailSkeleton,
  competenciaReferencia,
  labelCompetencia,
} from '@/components/Fiscal/CarteiraRail';
import '@/components/Fiscal/CarteiraRail.css';

function nomeExibicao(emp) {
  return emp.nome_fantasia || emp.razao_social || '—';
}

function badgeContabil(pendencias) {
  if (!pendencias) return { classe: 'ctr-badge--ok', texto: 'em dia' };
  return {
    classe: pendencias > 2 ? 'ctr-badge--late' : 'ctr-badge--warn',
    texto: pendencias === 1 ? '1 pendência' : `${pendencias} pendências`,
  };
}

const DOT_CLASSE = {
  ok: 'ctr-dot--ok',
  atual: 'ctr-dot--now',
  atraso: 'ctr-dot--late',
  futuro: '',
};

const MESES_VAZIOS = Array(12).fill('futuro');

export default function ContabilidadeRail({
  ano,
  selectedId = null,
  onSelect = null,
  refreshKey = 0,
  onData = null,
}) {
  const ref = useMemo(() => competenciaReferencia(), []);

  // Init cache-first (memória) — ao voltar para a tela, já aparece sem flash de loading
  const empCache = contabilService.getEmpresasMemory();
  const enrichCache = empCache
    ? contabilService.getContabilidadeCarteiraAnoCache(Number(ano), empCache.map((e) => e.id), ref.mes)
    : null;

  const [empresas, setEmpresas] = useState(() => empCache || []);
  const [enrich, setEnrich] = useState(() => enrichCache?.empresas || {});
  const [loading, setLoading] = useState(() => !(empCache && enrichCache));
  const [erro, setErro] = useState('');

  const onDataRef = useRef(onData);
  useEffect(() => {
    onDataRef.current = onData;
  }, [onData]);

  const emitir = useCallback((arr, enrichMap) => {
    const linhas = arr.map((e) => {
      const info = enrichMap[e.id] || {};
      return {
        empresaId: e.id,
        nomeFantasia: e.nome_fantasia,
        razaoSocial: e.razao_social,
        cnpj: e.cnpj,
        municipio: e.municipio,
        uf: e.uf,
        regime: e.regime_tributario,
        pendencias: info.pendencias ?? 0,
        mesesStatus: info.mesesStatus || MESES_VAZIOS,
      };
    });
    const resumo = {
      total: linhas.length,
      pendentes: linhas.filter((r) => r.pendencias > 0).length,
      completas: linhas.filter((r) => !r.pendencias).length,
    };
    onDataRef.current?.({ linhas, resumo, ref });
  }, [ref]);

  const carregar = useCallback(async (force = false) => {
    const empMem = contabilService.getEmpresasMemory();
    const temCache =
      !!empMem &&
      !!contabilService.getContabilidadeCarteiraAnoCache(Number(ano), (empMem || []).map((e) => e.id), ref.mes);
    if (!temCache) setLoading(true);
    setErro('');
    try {
      const lista = await contabilService.getEmpresas({
        force,
        onRevalidate: (nova) => { if (Array.isArray(nova)) setEmpresas(nova); },
      });
      const arr = Array.isArray(lista) ? lista : lista?.empresas || [];
      setEmpresas(arr);
      const ids = arr.map((e) => e.id);
      if (ids.length) {
        const cart = await contabilService.getContabilidadeCarteiraAno(Number(ano), ids, ref.mes, {
          force,
          onRevalidate: (fresh) => { const m = fresh?.empresas || {}; setEnrich(m); emitir(arr, m); },
        });
        const m = cart?.empresas || {};
        setEnrich(m);
        emitir(arr, m);
      } else {
        setEnrich({});
        emitir([], {});
      }
    } catch (e) {
      if (!contabilService.getEmpresasMemory()) {
        setEmpresas([]);
        setEnrich({});
      }
      setErro(e.message || 'Erro ao carregar empresas.');
    } finally {
      setLoading(false);
    }
  }, [ano, ref, emitir]);

  useEffect(() => {
    carregar(refreshKey > 0);
  }, [carregar, refreshKey]);

  return (
    <RailCollapseWrap>
    <aside className="ctr-rail ctb-rail" aria-label="Carteira contábil">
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
            onClick={() => carregar(true)}
            disabled={loading}
          >
            ↻
          </button>
        </div>
        {!loading && empresas.length > 0 && (
          <p className="ctr-rail__resumo">
            <strong>{empresas.length}</strong> empresa{empresas.length !== 1 ? 's' : ''} · razão contábil
          </p>
        )}
      </div>

      {erro && <p className="ctr-rail__msg ctr-rail__msg--erro">{erro}</p>}
      {loading && !empresas.length && <CarteiraRailSkeleton />}
      {!loading && !erro && !empresas.length && (
        <p className="ctr-rail__msg">Nenhuma empresa na carteira.</p>
      )}

      {empresas.length > 0 && (
        <div className="ctr-rail__lista">
          {empresas.map((emp) => {
            const info = enrich[emp.id] || {};
            const pendencias = info.pendencias ?? 0;
            const badge = badgeContabil(pendencias);
            const mesesStatus = info.mesesStatus || MESES_VAZIOS;
            const ativa = String(emp.id) === String(selectedId);
            return (
              <button
                key={emp.id}
                type="button"
                className={`ctr-card${ativa ? ' ctr-card--ativa' : ''}`}
                onClick={() => onSelect?.({ empresaId: emp.id, ...emp })}
              >
                <span className="ctr-card__top">
                  <span className="ctr-card__nome">{nomeExibicao(emp)}</span>
                  <span className={`ctr-badge ${badge.classe}`}>{badge.texto}</span>
                </span>
                <span className="ctr-card__meta">{formatCnpj(emp.cnpj)}</span>
                <div className="ctr-timeline" aria-label={`Razão ${ano} por mês`}>
                  {mesesStatus.map((st, idx) => {
                    const mesNum = idx + 1;
                    const ehRef = mesNum === ref.mes;
                    return (
                      <div
                        key={idx}
                        className={`ctr-timeline__col${ehRef ? ' ctr-timeline__col--ref' : ''}`}
                      >
                        <span className={`ctr-dot ${DOT_CLASSE[st] || ''}`} title={MESES_CURTOS[idx]} />
                        <span className="ctr-timeline__mes">{MESES_CURTOS[idx]}</span>
                      </div>
                    );
                  })}
                </div>
                {pendencias > 0 && (
                  <span className="ctr-chips">
                    <span className="ctr-chip ctr-chip--pend">razão ○</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="ctr-legenda">
        <span><span className="ctr-dot ctr-dot--ok" /> fechado</span>
        <span><span className="ctr-dot ctr-dot--now" /> em andamento</span>
        <span><span className="ctr-dot ctr-dot--late" /> atraso</span>
        <span><span className="ctr-dot" /> futuro</span>
      </div>
    </aside>
    </RailCollapseWrap>
  );
}
