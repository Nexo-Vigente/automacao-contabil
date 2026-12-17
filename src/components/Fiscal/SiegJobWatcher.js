'use client';

/**
 * Observa sessões SIEG vivas e dispara toast ao terminar o job,
 * mesmo com Faturamento/SIEG desmontado.
 * Só polia jobIds que o modal/lote NÃO estão acompanhando (siegJobPollRegistry).
 */
import { useEffect } from 'react';
import {
  notificarFimLoteSieg,
  notificarFimSieg,
} from '@/lib/siegFimToast';
import { siegJobSendoPolled } from '@/lib/siegJobPollRegistry';
import {
  loteSiegAtivo,
  ouvirSiegLote,
  publicarSiegLote,
  statusTerminalSieg,
  ultimoSiegLote,
} from '@/lib/siegLoteServidor';
import {
  limparSiegUnitSessao,
  listarSiegUnitSessoesVivas,
  salvarSiegUnitSessao,
  slugTenantSiegUnit,
} from '@/lib/siegUnitSessao';
import contabilService from '@/services/contabilService';

const POLL_MS = 2500;

function nomeDaSessaoUnit(sessao) {
  return sessao?.empresaNome || `Empresa #${sessao?.empresaId}`;
}

function resumoDoProgresso(p) {
  const r = p?.resumo || p || {};
  return {
    ...r,
    baixados: p?.baixados ?? r.baixados ?? 0,
    salvos: r.salvos ?? p?.salvos ?? 0,
    duplicadas: r.duplicadas ?? 0,
    falhas: p?.falhas ?? r.falhas ?? 0,
    erros: Array.isArray(r.erros) && r.erros.length ? r.erros : (p?.erros || []),
    etapaV2: p?.etapaV2 ?? r.etapaV2 ?? null,
    codigoErro: p?.codigoErro ?? r.codigoErro ?? null,
    mensagemErro: p?.etapa ?? r.mensagemErro ?? null,
  };
}

async function tickUnitario(slug) {
  const sessoes = listarSiegUnitSessoesVivas(slug);
  for (const sessao of sessoes) {
    const jobId = sessao.jobId;
    const empresaId = sessao.empresaId;
    if (!jobId || !empresaId) continue;
    if (siegJobSendoPolled(jobId)) continue;

    try {
      const p = await contabilService.progressoSieg(empresaId, jobId);
      if (p.estado === 'rodando') continue;
      const resumoFinal = resumoDoProgresso(p);
      notificarFimSieg({
        jobId,
        empresaNome: nomeDaSessaoUnit(sessao),
        resumo: resumoFinal,
        estado: p.estado,
      });
      const baseLog = Array.isArray(sessao.linhasBaseCorrecao) ? sessao.linhasBaseCorrecao : [];
      const linhasJob = p.linhas || [];
      const linhasMescladas = baseLog.length ? [...baseLog, ...linhasJob] : linhasJob;
      // Mantém resultado + log até o usuário abrir e clicar "Novo período".
      salvarSiegUnitSessao(slug, empresaId, {
        etapa: 'concluido',
        jobId,
        jobEstado: p.estado || 'concluido',
        iniciadoEm: sessao.iniciadoEm || p.iniciadoEm || Date.now(),
        pedido: sessao.pedido,
        progresso: { ...p, linhas: linhasMescladas },
        resumo: p.resumo || resumoFinal,
        linhas: linhasMescladas,
        linhasBaseCorrecao: [],
        empresaNome: nomeDaSessaoUnit(sessao),
      });
    } catch (e) {
      if (e?.status === 404) {
        notificarFimSieg({
          jobId,
          empresaNome: nomeDaSessaoUnit(sessao),
          resumo: {},
          estado: '404',
        });
        limparSiegUnitSessao(slug, empresaId);
      }
      // outros erros: tenta de novo no próximo tick
    }
  }
}

/**
 * O lote roda no servidor. O watcher só lê o estado, publica para os
 * chips "· em andamento" e dispara os toasts de fim (dedupe por jobId / lote),
 * em qualquer tela da plataforma.
 */
const TOAST_JANELA_MS = 30 * 60 * 1000;

function tickLoteResultados(lote) {
  if (!lote) return;
  const agora = lote.agora || Date.now();
  for (const [id, r] of Object.entries(lote.resultados || {})) {
    if (!r?.jobId || !r.concluidoEm || !statusTerminalSieg(r.status)) continue;
    if (agora - r.concluidoEm > TOAST_JANELA_MS) continue;
    notificarFimSieg({
      jobId: r.jobId,
      empresaNome: lote.nomes?.[id] || `Empresa #${id}`,
      resumo: { ...(r.resumo || {}), baixados: r.baixadas, salvos: r.entraram, duplicadas: r.jaExistiam, falhas: r.erros },
      estado: r.status === 'interrompida' ? 'interrompido' : (r.jobEstado || 'concluido'),
    });
  }
  if (!loteSiegAtivo(lote) && lote.concluidoEm && agora - lote.concluidoEm <= TOAST_JANELA_MS) {
    const ids = lote.filaIds || [];
    let ok = 0;
    let erro = 0;
    for (const id of ids) {
      const st = lote.resultados?.[String(id)]?.status;
      if (st === 'ok') ok += 1;
      else if (statusTerminalSieg(st)) erro += 1;
    }
    notificarFimLoteSieg({ loteKey: `servidor-${lote.id}`, total: ids.length, okCount: ok, erroCount: erro });
  }
}

async function tickLote() {
  const { lote } = await contabilService.getSiegLoteAtual();
  const anterior = ultimoSiegLote();
  // Painel aberto num lote do histórico: não troca o que ele mostra no chip.
  if (loteSiegAtivo(lote) || !anterior || anterior.id === lote?.id || loteSiegAtivo(anterior)) {
    publicarSiegLote(lote || null);
  }
  tickLoteResultados(lote);
  return loteSiegAtivo(lote);
}

export default function SiegJobWatcher() {
  useEffect(() => {
    let vivo = true;
    let busy = false;
    let proximoLote = 0;
    let esperaLote = 4000;

    const tick = async () => {
      if (!vivo || busy) return;
      busy = true;
      try {
        await tickUnitario(slugTenantSiegUnit());
        if (vivo && Date.now() >= proximoLote) {
          try {
            const ativo = await tickLote();
            esperaLote = ativo ? 4000 : 30000;
          } catch {
            // sem módulo/sem sessão: tenta bem mais tarde, sem martelar o servidor
            esperaLote = 5 * 60 * 1000;
          }
          proximoLote = Date.now() + esperaLote;
        }
      } catch {
        /* ignore — próximo tick */
      } finally {
        busy = false;
      }
    };

    tick();
    const id = setInterval(tick, POLL_MS);
    // Lote iniciado/parado no painel: volta a acompanhar de perto.
    const parar = ouvirSiegLote((lote) => {
      if (loteSiegAtivo(lote)) proximoLote = Math.min(proximoLote, Date.now() + 4000);
    });
    return () => {
      vivo = false;
      clearInterval(id);
      parar();
    };
  }, []);

  return null;
}
