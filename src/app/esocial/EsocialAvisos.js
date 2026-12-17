'use client';

import { useCallback, useEffect, useState } from 'react';
import contabilService from '@/services/contabilService';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';

/**
 * Avisos do eSocial (resolução de pendências). Lista os erros e alertas que o eSocial
 * devolveu nos eventos da empresa e como resolver cada um. Só leitura; não chama o eSocial.
 */

function fmtComp(c) {
  const [a, m] = String(c || '').split('-');
  return a && m ? `${m}/${a}` : c;
}

function fmtData(d) {
  if (!d) return '';
  try { return new Date(d).toLocaleDateString('pt-BR'); } catch { return ''; }
}

export default function EsocialAvisos({ empresaId }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro('');
    try {
      setDados(await contabilService.getEsocialAvisos(empresaId));
    } catch (e) {
      setErro(e?.message || 'Erro ao carregar os avisos.');
    } finally {
      setCarregando(false);
    }
  }, [empresaId]);

  useEffect(() => { carregar(); }, [carregar]);

  const avisos = dados?.avisos || [];

  return (
    <div className="eso-folha eso-avisos">
      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">Avisos do eSocial</span>
        <FiscalToolbarActions>
          {dados && (
            <span className="eso-folha__cota">
              {dados.totalErros} erro(s) · {dados.totalAlertas} aviso(s)
            </span>
          )}
          <button type="button" className="fis-btn fis-btn--ghost" onClick={carregar} disabled={carregando}>
            Atualizar
          </button>
        </FiscalToolbarActions>
      </FiscalToolbar>

      {carregando && !dados ? (
        <HubLoadingCentro text="Carregando avisos…" />
      ) : erro ? (
        <p className="eso-erro" role="alert">{erro}</p>
      ) : !avisos.length ? (
        <p className="eso-avisos__vazio">Nenhum aviso. Tudo o que foi enviado passou sem ressalva.</p>
      ) : (
        <ul className="eso-avisos__lista">
          {avisos.map((a) => (
            <li key={`${a.codigo}-${a.mensagem}`} className={`eso-avisos__item eso-avisos__item--${a.tipo}`}>
              <div className="eso-avisos__topo">
                <span className={`ui-badge ${a.tipo === 'erro' ? 'ui-badge--erro' : 'ui-badge--warn'}`}>
                  {a.tipo === 'erro' ? 'Erro' : 'Aviso'}{a.codigo != null ? ` ${a.codigo}` : ''}
                </span>
                <span className="eso-avisos__meta">
                  {a.eventos.join(', ')}
                  {a.competencias.length ? ` · ${a.competencias.map(fmtComp).join(', ')}` : ''}
                  {a.ultimaVez ? ` · última vez ${fmtData(a.ultimaVez)}` : ''}
                </span>
              </div>
              <p className="eso-avisos__msg">{a.mensagem}</p>
              {a.comoResolver ? (
                <div className="eso-avisos__resolver">
                  <strong>Como resolver:</strong> {a.comoResolver.resumo}
                  <ul>
                    {a.comoResolver.passos.map((p) => <li key={p}>{p}</li>)}
                  </ul>
                  <small>Por onde: {a.comoResolver.via}</small>
                </div>
              ) : (
                <div className="eso-avisos__resolver eso-avisos__resolver--novo">
                  <strong>Como resolver:</strong> aviso novo, ainda sem receita — vamos analisar juntos.
                  {a.acaoSugerida ? <small>Sugestão do eSocial: {a.acaoSugerida}</small> : null}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
