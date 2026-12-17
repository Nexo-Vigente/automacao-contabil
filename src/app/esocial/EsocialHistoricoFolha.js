'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import contabilService from '@/services/contabilService';
import { formatMoney } from '@/lib/esocialConstants';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';
import { FiscalToolbar, FiscalToolbarActions } from '@/components/Fiscal/FiscalToolbar';

/**
 * Histórico de folha — busca no eSocial o S-5011 da EMPRESA (totalizador
 * gerado no fechamento S-1299), mês a mês, para montar a folha dos 12 meses do PGDAS-D.
 * 1 acesso = 1 mês resolvido. Só leitura, gratuito, só em Produção, nunca do dia 1 ao 7,
 * 10 acessos/dia por empresa.
 */

const SITUACAO = {
  nao_consultado: 'Ainda não consultado',
  pendente: 'Na fila',
  encontrado: 'Fechado — falta baixar',
  baixado: 'eSocial (S-5011)',
  sem_fechamento: 'Sem fechamento no eSocial',
  erro: 'Erro',
};

function compPadrao() {
  // Folha do PGDAS-D: 12 meses até o mês anterior ao atual (ex.: em 12/2026 → 11/2025 a 11/2026).
  const hoje = new Date();
  const fim = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
  const ini = new Date(fim.getFullYear() - 1, fim.getMonth(), 1);
  const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return { ini: f(ini), fim: f(fim) };
}

function compLabel(c) {
  const m = String(c || '').match(/^(\d{4})-(\d{2})$/);
  return m ? `${m[2]}/${m[1]}` : c || '—';
}

function mesesEntre(ini, fim) {
  const out = [];
  const m1 = String(ini || '').match(/^(\d{4})-(\d{2})$/);
  const m2 = String(fim || '').match(/^(\d{4})-(\d{2})$/);
  if (!m1 || !m2) return out;
  let a = +m1[1];
  let m = +m1[2];
  while (a < +m2[1] || (a === +m2[1] && m <= +m2[2])) {
    out.push(`${a}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
    if (out.length > 60) break;
  }
  return out;
}

export default function EsocialHistoricoFolha({ empresaId, modoOperacao }) {
  const padrao = compPadrao();
  const [ini, setIni] = useState(padrao.ini);
  const [fim, setFim] = useState(padrao.fim);
  const [dados, setDados] = useState(null);
  const [carregando, setCarregando] = useState(true);
  const [iniciando, setIniciando] = useState(false);
  const [confirmar, setConfirmar] = useState(false);
  const [confirmarPgdas, setConfirmarPgdas] = useState(false);
  const [levando, setLevando] = useState(false);
  const periodoCarregado = useRef(false);
  const estavaRodando = useRef(false);

  const carregar = useCallback(async ({ silencioso = false } = {}) => {
    if (!silencioso) setCarregando(true);
    try {
      const r = await contabilService.getEsocialHistoricoFolha(empresaId, { ini, fim });
      setDados(r);
      if (estavaRodando.current && !r?.emExecucao) {
        const res = r?.resumo || {};
        const comErro = (r?.meses || []).find((m) => m.status === 'erro' || (m.mensagem && m.status !== 'baixado'));
        if (comErro) notificarToast(comErro.mensagem || 'A consulta parou com erro.', 'erro');
        else if (res.naFila || res.aBaixar) notificarToast(`Limite de 10 acessos do dia atingido: ${res.prontos} de ${res.total} meses prontos. Continue amanhã.`, 'erro');
        else notificarToast('Histórico de folha concluído.');
      }
      estavaRodando.current = !!r?.emExecucao;
    } catch (e) {
      if (!silencioso) notificarToast(e.message || 'Não foi possível carregar o histórico de folha.', 'erro');
    } finally {
      if (!silencioso) setCarregando(false);
    }
  }, [empresaId, ini, fim]);

  // Primeira carga sem período: adota o período já salvo da empresa.
  useEffect(() => {
    if (periodoCarregado.current) return;
    periodoCarregado.current = true;
    contabilService.getEsocialHistoricoFolha(empresaId, {}).then((r) => {
      if (r?.competenciaIni && r?.competenciaFim) {
        setIni(r.competenciaIni);
        setFim(r.competenciaFim);
      }
    }).catch(() => {});
  }, [empresaId]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    if (!dados?.emExecucao) return undefined;
    const t = setInterval(() => carregar({ silencioso: true }), 4000);
    return () => clearInterval(t);
  }, [dados?.emExecucao, carregar]);

  async function iniciar() {
    setIniciando(true);
    try {
      const r = await contabilService.consultarEsocialHistoricoFolha(empresaId, {
        competenciaIni: ini, competenciaFim: fim, modoOperacao,
      });
      setDados(r);
      estavaRodando.current = true;
      setConfirmar(false);
      notificarToast('Consulta iniciada. Cada mês aparece na tabela assim que o eSocial responde.');
    } catch (e) {
      setConfirmar(false);
      notificarToast(e.message || 'Não foi possível iniciar a consulta.', 'erro');
    } finally {
      setIniciando(false);
    }
  }

  const meses = dados?.meses || [];
  const baixados = meses.filter((m) => m.status === 'baixado');

  async function levarParaPgdas() {
    setLevando(true);
    try {
      const linhas = baixados.map((m) => ({ pa: Number(m.competencia.replace('-', '')), valor: m.baseTotal || 0 }));
      await contabilService.salvarPgdasFolhaHistorico(empresaId, linhas, Number(fim.slice(0, 4)));
      setConfirmarPgdas(false);
      notificarToast(`${linhas.length} meses gravados em Simples Nacional → Folha / Pró-labore.`);
    } catch (e) {
      setConfirmarPgdas(false);
      notificarToast(e.message || 'Não foi possível gravar a folha no PGDAS.', 'erro');
    } finally {
      setLevando(false);
    }
  }

  const sandbox = modoOperacao !== 'producao';
  const resumo = dados?.resumo || {};
  const periodoSalvo = dados?.competenciaIni === ini && dados?.competenciaFim === fim;
  const faltam = (resumo.naFila || 0) + (resumo.aBaixar || 0) + (resumo.erros || 0);
  const rotuloBotao = periodoSalvo && faltam > 0 && (resumo.prontos || 0) > 0 ? 'Continuar consulta' : 'Consultar histórico';
  const esgotado = (dados?.acessosHoje ?? 0) >= (dados?.limiteDiario ?? 10);
  const bloqueado = sandbox || !!dados?.bloqueadoAte || dados?.emExecucao || esgotado || !ini || !fim || ini > fim;
  const listaMeses = meses.length ? meses : mesesEntre(ini, fim).map((c) => ({ competencia: c, status: 'nao_consultado' }));
  const total = (campo) => baixados.reduce((a, m) => a + (m[campo] || 0), 0);

  return (
    <div className="eso-historico eso-folha">
      <ConfirmModal
        open={confirmar}
        title="Consultar histórico de folha no eSocial?"
        message={`Vamos buscar no eSocial o fechamento (S-5011) da empresa de ${compLabel(ini)} a ${compLabel(fim)}, mês a mês.`}
        detail="É só leitura e gratuito — nada é enviado. Cada mês gasta 1 dos 10 acessos diários da empresa, e mais 1 para baixar os valores. Se o limite acabar, você continua amanhã de onde parou."
        confirmLabel="Consultar"
        cancelLabel="Cancelar"
        variant="primary"
        loading={iniciando}
        onConfirm={iniciar}
        onCancel={() => setConfirmar(false)}
      />
      <ConfirmModal
        open={confirmarPgdas}
        title="Levar a folha para o PGDAS?"
        message={`Grava ${baixados.length} meses baixados do eSocial em Simples Nacional → Folha / Pró-labore.`}
        detail="Se algum desses meses já tiver valor lançado à mão, ele é substituído pelo valor do eSocial. Meses sem fechamento não são gravados."
        confirmLabel="Gravar no PGDAS"
        cancelLabel="Cancelar"
        variant="primary"
        loading={levando}
        onConfirm={levarParaPgdas}
        onCancel={() => setConfirmarPgdas(false)}
      />

      <FiscalToolbar className="sn-view-toolbar">
        <span className="sn-view-toolbar__title">Histórico de folha</span>
        <label className="eso-folha__periodo">
          <span>De</span>
          <input className="ui-input" type="month" value={ini} onChange={(e) => setIni(e.target.value)} />
        </label>
        <label className="eso-folha__periodo">
          <span>Até</span>
          <input className="ui-input" type="month" value={fim} max={dados?.ultimaCompetenciaPossivel || undefined} onChange={(e) => setFim(e.target.value)} />
        </label>
        <FiscalToolbarActions>
          <span className="eso-folha__cota">
            Acessos hoje: {dados?.acessosHoje ?? 0}/{dados?.limiteDiario ?? 10}
          </span>
          <button
            type="button"
            className="fis-btn fis-btn--ghost"
            disabled={!baixados.length || levando}
            onClick={() => setConfirmarPgdas(true)}
          >
            Levar para o PGDAS
          </button>
          <button
            type="button"
            className="fis-btn"
            disabled={bloqueado || iniciando}
            onClick={() => setConfirmar(true)}
          >
            {dados?.emExecucao ? 'Consultando…' : rotuloBotao}
          </button>
        </FiscalToolbarActions>
      </FiscalToolbar>

      {sandbox && (
        <p className="eso-folha__aviso">Troque o Modo para <strong>Produção</strong> para consultar. A consulta é só de leitura e não envia nada.</p>
      )}
      {!sandbox && dados?.bloqueadoAte && (
        <p className="eso-folha__aviso">O eSocial não libera esta consulta do dia 1 ao dia 7. Disponível a partir de <strong>{dados.bloqueadoAte}</strong>.</p>
      )}
      {!sandbox && !dados?.bloqueadoAte && esgotado && !dados?.emExecucao && faltam > 0 && (
        <p className="eso-folha__aviso">Os 10 acessos de hoje desta empresa já foram usados. Continue amanhã — a consulta retoma de onde parou.</p>
      )}

      {carregando && !dados ? (
        <HubLoadingCentro text="Carregando histórico de folha…" />
      ) : (
        <section className="sn-view-card eso-folha__socio">
          <header className="eso-folha__socio-head">
            <strong>Folha da empresa no eSocial</strong>
            <span className="eso-folha__cpf">Base de INSS do fechamento de cada mês (S-5011) — valor da folha para o PGDAS-D</span>
            {resumo.total > 0 && (
              <span className={`eso-folha__status eso-folha__status--${dados?.emExecucao ? 'em_andamento' : faltam ? 'limite' : 'concluido'}`}>
                {dados?.emExecucao ? 'Consultando… · ' : ''}{resumo.prontos}/{resumo.total} meses prontos
                {resumo.aBaixar ? ` · ${resumo.aBaixar} a baixar` : ''}
              </span>
            )}
          </header>
          <div className="eso-table-wrap">
            <table className="eso-table eso-folha__tabela">
              <thead>
                <tr>
                  <th>Competência</th>
                  <th className="eso-folha__num">Sócios (pró-labore)</th>
                  <th className="eso-folha__num">Empregados</th>
                  <th className="eso-folha__num">Folha total</th>
                  <th className="eso-folha__num">INSS descontado</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {listaMeses.map((m) => {
                  const ok = m.status === 'baixado';
                  const situacao = m.status === 'sem_fechamento' && m.plataforma
                    ? 'Enviado pelo Nexo Automação Contábil — falta fechar'
                    : SITUACAO[m.status] || m.status;
                  return (
                    <tr key={m.competencia} className={ok ? '' : 'eso-folha__vazio'}>
                      <td>{compLabel(m.competencia)}</td>
                      <td className="eso-folha__num">{ok ? formatMoney(m.baseSocios) : m.status === 'sem_fechamento' ? formatMoney(0) : '—'}</td>
                      <td className="eso-folha__num">{ok ? formatMoney(m.baseEmpregados) : m.status === 'sem_fechamento' ? formatMoney(0) : '—'}</td>
                      <td className="eso-folha__num"><strong>{ok ? formatMoney(m.baseTotal) : m.status === 'sem_fechamento' ? formatMoney(0) : '—'}</strong></td>
                      <td className="eso-folha__num">{ok ? formatMoney(m.inssSegurados) : '—'}</td>
                      <td title={m.mensagem || undefined}>
                        {situacao}
                        {m.mensagem ? <span className="eso-folha__msg"> — {m.mensagem}</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total do período</td>
                  <td className="eso-folha__num">{formatMoney(total('baseSocios'))}</td>
                  <td className="eso-folha__num">{formatMoney(total('baseEmpregados'))}</td>
                  <td className="eso-folha__num">{formatMoney(total('baseTotal'))}</td>
                  <td className="eso-folha__num">{formatMoney(total('inssSegurados'))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="eso-folha__msg">
            &quot;Sem fechamento no eSocial&quot; = a competência não foi fechada (S-1299) ou não existe folha nesse mês. Confira no portal antes de declarar zero.
          </p>
        </section>
      )}
    </div>
  );
}
