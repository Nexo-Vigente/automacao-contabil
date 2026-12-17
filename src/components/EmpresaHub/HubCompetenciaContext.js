'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import contabilService from '@/services/contabilService';
import { invalidateCarteiras } from '@/services/cacheRegistry';
import { useAuth } from '@/contexts/AuthContext';
import { competenciaReferencia } from '@/components/Fiscal/CarteiraRail';

const HubCompetenciaContext = createContext(null);

/** Mapeia regime do cartão para o parâmetro `regime` da API carteira-ano. */
function regimeParaCarteira(regimeKey) {
  if (regimeKey === 'simples_nacional') return 'sn';
  if (regimeKey === 'lucro_presumido' || regimeKey === 'lucro_real') return 'lp';
  return null;
}

/**
 * Carrega mesesStatus da carteira fiscal no nível do hub — bolinhas visíveis em qualquer aba.
 */
export function HubCompetenciaProvider({ empresaId, regimeKey, cartoes = [], children }) {
  const { token, loading: authLoading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const regime = regimeParaCarteira(regimeKey);

  const [railRef, setRailRef] = useState(null);
  const [recorte, setRecorte] = useState('mes');
  const [carteiras, setCarteiras] = useState({});
  const regimesCarteira = [...new Set(cartoes.map((c) => regimeParaCarteira(c.regime_tributario)).filter(Boolean).concat(regime ? [regime] : []))].sort().join(',');
  const ativoRef = useRef(true);
  const cargaRef = useRef(0);

  const mesUrl = searchParams.get('mes');
  const anoUrl = searchParams.get('ano');
  const mesAtivo = Number(mesUrl) || railRef?.mes || competenciaReferencia().mes;
  const railAno = Number(anoUrl) || railRef?.ano || competenciaReferencia().ano;

  const carteiraAtual = carteiras[regime];
  const mesesStatus = carteiraAtual?.ano === railAno && carteiraAtual?.token === token
    ? carteiraAtual.linhas.find((r) => String(r.empresaId) === String(empresaId))?.mesesStatus || null
    : null;
  const conclusoesPorEmpresa = useMemo(() => {
    const concluidas = {};
    Object.values(carteiras).forEach((carteira) => {
      if (carteira.ano !== railAno || carteira.token !== token) return;
      carteira.linhas.forEach((row) => {
        if (row.mesesStatus?.[mesAtivo - 1] === 'ok') concluidas[row.empresaId] = true;
      });
    });
    return concluidas;
  }, [carteiras, railAno, mesAtivo, token]);

  const carregar = useCallback(({ force = false, usarCachePrimeiro = true } = {}) => {
    const carga = ++cargaRef.current;
    if (authLoading || !token) {
      setRailRef(null);
      setCarteiras({});
      return undefined;
    }
    const ref = { ...competenciaReferencia(), ano: railAno };
    return Promise.all(regimesCarteira.split(',').filter(Boolean).map((regimeCarga) => {
      const opts = { regime: regimeCarga, refMes: ref.mes, refAno: ref.ano };
      const aplicar = (data) => {
        if (!ativoRef.current || carga !== cargaRef.current) return;
        setRailRef(data?.ref || ref);
        setCarteiras((prev) => ({ ...prev, [regimeCarga]: { ano: ref.ano, token, linhas: data?.linhas || [] } }));
      };
      const cached = usarCachePrimeiro && !force ? contabilService.getCarteiraAnoCache(ref.ano, opts) : null;
      if (cached) aplicar(cached);
      else aplicar(null);
      return contabilService.getCarteiraAno(ref.ano, {
        ...opts, force: force || !cached, onRevalidate: aplicar,
      }).then(aplicar).catch(() => aplicar(null));
    }));
  }, [authLoading, token, railAno, regimesCarteira]);

  /** Invalida cache da carteira e recarrega mesesStatus (bolinhas) sem F5. */
  const recarregar = useCallback(() => {
    invalidateCarteiras(contabilService);
    return carregar({ force: true, usarCachePrimeiro: false });
  }, [carregar]);

  /**
   * Fonte única da competência do Hub. Preserva a aba/empresa e qualquer
   * deep-link vigente; os módulos embarcados não mantêm um segundo mês local.
   */
  const selecionarCompetencia = useCallback(({ mes, ano } = {}) => {
    const novoMes = Number(mes ?? mesAtivo);
    const novoAno = Number(ano ?? railAno);
    if (!Number.isInteger(novoMes) || novoMes < 1 || novoMes > 12) return;
    if (!Number.isInteger(novoAno) || novoAno < 1990 || novoAno > 2200) return;
    const params = new URLSearchParams(searchParams.toString());
    params.set('mes', String(novoMes));
    params.set('ano', String(novoAno));
    router.replace(`/empresas-hub?${params.toString()}`, { scroll: false });
  }, [mesAtivo, railAno, router, searchParams]);

  useEffect(() => {
    ativoRef.current = true;
    carregar({ force: false, usarCachePrimeiro: true });

    return () => { ativoRef.current = false; };
  }, [carregar]);

  const value = useMemo(
    () => ({
      regime,
      mesesStatus,
      conclusoesPorEmpresa,
      railAno,
      mesAtivo,
      temBolinhas: !!(regime && mesesStatus?.length),
      recarregar,
      selecionarCompetencia,
      recorte,
      setRecorte,
    }),
    [regime, mesesStatus, conclusoesPorEmpresa, railRef?.ano, railAno, mesAtivo, recarregar, selecionarCompetencia, recorte],
  );

  return (
    <HubCompetenciaContext.Provider value={value}>
      {children}
    </HubCompetenciaContext.Provider>
  );
}

export function useHubCompetencia() {
  return useContext(HubCompetenciaContext);
}
