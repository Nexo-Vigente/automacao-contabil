'use client';

/**
 * Transcript — renderiza a resposta do Consultor (modos Normal e Detalhado).
 *
 * Normal:    ferramentas agrupadas quando repetidas (ex.: faturamento × N empresas).
 * Detalhado: mesma sequência; logs abertos (comando + saída).
 *
 * Durante streaming: uma coluna cronologica (texto fixo -> tool -> texto -> tool...).
 */

import Markdown from './Markdown';
import BlocoFerramenta from './BlocoFerramenta';
import BlocoFerramentaGrupo from './BlocoFerramentaGrupo';
import BlocoDocumento from './BlocoDocumento';
import BlocoConfirmacao from './BlocoConfirmacao';
import BlocoErro from './BlocoErro';
import { criarPassoErro, pareceErroMarkdown, extrairErroMarkdown } from './consultor-erro';
import RodapeMeta from './RodapeMeta';
import { agruparPassosTranscript, ehFerramentaAgrupavel } from './transcript-grupo';
import { ferramentaExecutando, textoEscrevendoVisivel } from './consultor-fase';
import AcoesMensagem from './AcoesMensagem';
import PipelinePesquisa from './PipelinePesquisa';
import { textoMensagemAssistente } from './consultor-voz';
import { useMinimoVisivel } from './use-minimo-visivel';
import {
  pareceDumpFerramenta,
  pareceNarracaoInterna,
  pareceNarracaoParcial,
  limparNarracaoInterna,
} from './transcript-narracao';

function ferramentaEmGrupoVisivel(passos, executando) {
  if (!executando?.nome) return false;
  return ehFerramentaAgrupavel(executando.nome);
}

function avisoCortou(cortou) {
  if (!cortou) return null;
  if (cortou === 'max_tokens') {
    return 'A resposta pode estar incompleta — atingiu o limite de tamanho.';
  }
  if (cortou === 'orcamento') {
    return 'A pesquisa atingiu o limite de tokens; a resposta foi concluída com o que já foi consultado.';
  }
  if (cortou === 'tool_use') {
    return 'A pesquisa atingiu o limite de passos; a resposta foi concluída com o que já foi consultado.';
  }
  return null;
}

function classeBlocoTexto(p, i, { streaming, idxTextoLive, idxResposta }) {
  const aoVivo = streaming && i === idxTextoLive;
  const ehRespostaFinal = p.tipo === 'resposta' || (!streaming && i === idxResposta);
  if (ehRespostaFinal) {
    return aoVivo ? 'cons-resposta cons-resposta--vivo' : 'cons-resposta';
  }
  return aoVivo ? 'cons-narracao cons-narracao--vivo' : 'cons-narracao';
}

function ehGeracaoDocumento(nome) {
  return nome === 'gerar_estudo' || nome === 'gerar_documento';
}

function indiceRespostaFinal(passos, streaming) {
  if (streaming) return -1;
  for (let i = passos.length - 1; i >= 0; i -= 1) {
    if (passos[i].tipo === 'resposta') return i;
  }
  for (let i = passos.length - 1; i >= 0; i -= 1) {
    if (passos[i].tipo === 'texto') return i;
  }
  return -1;
}

/** Ultimo segmento de texto enquanto ainda esta chegando (evita duplicar na narracao). */
function indiceTextoAoVivo(passos, streaming) {
  if (!streaming) return -1;
  for (let i = passos.length - 1; i >= 0; i -= 1) {
    if (passos[i].tipo === 'texto') return i;
  }
  return -1;
}

const ETAPAS_PDF = [
  { id: 'preparando', rotulo: 'Preparando' },
  { id: 'montando', rotulo: 'Montando conte\u00fado' },
  { id: 'gerando', rotulo: 'Gerando PDF' },
  { id: 'salvando', rotulo: 'Salvando' },
];

const ETAPAS_XLSX = [
  { id: 'preparando', rotulo: 'Preparando' },
  { id: 'montando', rotulo: 'Montando planilha' },
  { id: 'salvando', rotulo: 'Salvando' },
];

function etapasProgresso(status) {
  if (/planilha|xlsx|excel/i.test(String(status?.texto || ''))) return ETAPAS_XLSX;
  return ETAPAS_PDF;
}

function statusAtual(passos) {
  return [...passos].reverse().find((p) => p.tipo === 'status') || null;
}

function temDocumentoGerado(passos) {
  return passos.some((p) => p.tipo === 'documento');
}

/** Converte passos legados (documento_erro, sessao_expirada) para o card padronizado. */
function normalizarErro(p) {
  if (p.tipo === 'erro') return p;
  if (p.tipo === 'documento_erro') {
    return criarPassoErro(p.mensagem, {
      codigo: 'documento',
      ferramenta: p.ferramenta,
      dica: 'Voc\u00ea pode tentar de novo. Se persistir, troque para um modelo mais capaz (Sonnet).',
    });
  }
  if (p.tipo === 'sessao_expirada') {
    return criarPassoErro(p.markdown, { codigo: 'sessao' });
  }
  return null;
}

function coletarErros(passos, streaming) {
  const diretos = passos.map(normalizarErro).filter(Boolean);
  if (diretos.length) return diretos;

  if (streaming) return [];

  const erros = [];
  const idxResposta = indiceRespostaFinal(passos, false);
  const resposta = idxResposta >= 0 ? passos[idxResposta] : null;
  if (resposta && pareceErroMarkdown(resposta.markdown)) {
    erros.push(criarPassoErro(extrairErroMarkdown(resposta.markdown)));
  }

  const ultimaDoc = [...passos].reverse().find(
    (p) => p.tipo === 'ferramenta'
      && (p.nome === 'gerar_estudo' || p.nome === 'gerar_documento')
      && p.saida
      && /^(Erro|Nao consegui)/i.test(String(p.saida).trim()),
  );
  if (ultimaDoc && !erros.some((e) => e.codigo === 'documento')) {
    erros.push(criarPassoErro(ultimaDoc.saida, {
      codigo: 'documento',
      ferramenta: ultimaDoc.nome,
      dica: 'Voc\u00ea pode tentar de novo. Se persistir, verifique o Chrome/Puppeteer no servidor.',
    }));
  }

  return erros;
}

/** Barra de progresso da geracao de PDF/planilha (somente export de documento). */
function ProgressoPdf({ status }) {
  const pct = Math.min(100, Math.max(5, status?.pct || 5));
  const etapaAtual = status?.etapa || 'preparando';
  const ETAPAS = etapasProgresso(status);
  const idxAtual = ETAPAS.findIndex((e) => e.id === etapaAtual);
  return (
    <div className="cons-pdf-prog" aria-live="polite">
      <div className="cons-pdf-prog__topo">
        <span className="cons-pdf-prog__spin" />
        <span className="cons-pdf-prog__txt">{status?.texto || 'Gerando o PDF\u2026'}</span>
        <span className="cons-pdf-prog__pct">{Math.round(pct)}%</span>
      </div>
      <div className="cons-pdf-prog__bar">
        <div className="cons-pdf-prog__fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="cons-pdf-prog__etapas">
        {ETAPAS.map((e, i) => {
          const estado = i < idxAtual ? 'ok' : i === idxAtual ? 'ativa' : 'pendente';
          return (
            <span key={e.id} className={`cons-pdf-prog__etapa cons-pdf-prog__etapa--${estado}`}>
              {estado === 'ok' ? '\u2713' : '\u2022'} {e.rotulo}
            </span>
          );
        })}
      </div>
    </div>
  );
}

export default function Transcript({
  passos = [],
  meta = null,
  modo = 'normal',
  streaming = false,
  inicioMs = null,
  onCitarLei,
  authToken,
  onRegerar,
  onConfirmarAcao,
  onCancelarAcao,
}) {
  // Os índices precisam ser contados na MESMA lista que vira bloco na tela:
  // "status" (ex.: "Continuando pesquisa…") e erros saem antes, e contar na lista
  // completa desalinhava o texto ao vivo, que só aparecia no fim.
  const passosTela = passos.filter((p) => p.tipo !== 'status' && p.tipo !== 'documento_erro' && p.tipo !== 'erro' && p.tipo !== 'sessao_expirada');
  const idxResposta = indiceRespostaFinal(passosTela, streaming);
  const idxTextoLive = indiceTextoAoVivo(passosTela, streaming);
  const respostaEscrevendo = streaming && textoEscrevendoVisivel(passosTela, streaming);
  const detalhado = modo === 'detalhado';
  const blocos = agruparPassosTranscript(passosTela, -1, -1);
  const executando = streaming ? ferramentaExecutando(passos) : null;
  const erros = coletarErros(passos, streaming);
  const status = statusAtual(passos);
  const temErroDoc = passos.some((p) => p.tipo === 'erro' || p.tipo === 'documento_erro')
    || erros.some((e) => e.codigo === 'documento');
  const gerandoPdf = streaming
    && !temDocumentoGerado(passos)
    && !temErroDoc
    && (
      (status && status.pct != null)
      || (executando && (executando.nome === 'gerar_estudo' || executando.nome === 'gerar_documento'))
    );
  const textoAcoes = textoMensagemAssistente(passos);
  const mostrarExecutandoRodape = detalhado
    && executando
    && !gerandoPdf
    && !ferramentaEmGrupoVisivel(passos, executando);

  const mostrarBarraPdf = useMinimoVisivel(gerandoPdf);

  return (
    <div className="cons-transcript">
      {!detalhado && <PipelinePesquisa passos={passos} streaming={streaming} respostaNaTela={respostaEscrevendo} />}

      {blocos.map((bloco) => {
        if (bloco.tipo === 'grupo') {
          if (!detalhado) return null;
          return (
            <BlocoFerramentaGrupo
              key={`grupo-${bloco.filhos[0].indice}-${modo}`}
              nome={bloco.nome}
              filhos={bloco.filhos}
              detalhado={detalhado}
              compacto={!detalhado}
            />
          );
        }

        const { passo: p, indice: i } = bloco;

        if (p.tipo === 'sessao_expirada' || p.tipo === 'erro') {
          return (
            <BlocoErro
              key={i}
              passo={normalizarErro(p)}
              onRetry={onRegerar}
            />
          );
        }

        if (p.tipo === 'ferramenta') {
          if (!detalhado) return null;
          if (gerandoPdf && ehGeracaoDocumento(p.nome)) return null;
          return (
            <BlocoFerramenta
              key={`${i}-${modo}`}
              passo={p}
              executando={p.saida == null}
              abertoInicial={detalhado}
              compacto={!detalhado}
            />
          );
        }

        if (p.tipo === 'documento') {
          return (
            <BlocoDocumento
              key={`doc-${p.id || i}`}
              passo={p}
              authToken={authToken}
            />
          );
        }

        if (p.tipo === 'confirmacao') {
          return (
            <BlocoConfirmacao
              key={`conf-${p.id || i}`}
              passo={p}
              disabled={streaming}
              onConfirmar={onConfirmarAcao}
              onCancelar={onCancelarAcao}
            />
          );
        }

        if (!(p.markdown || '').trim()) return null;
        // Modo normal: passos "texto" intermediários ficam escondidos; o texto que está
        // sendo escrito depois da última consulta já é a resposta e aparece ao vivo.
        const respostaAoVivo = !detalhado && respostaEscrevendo && i === idxTextoLive;
        if (!detalhado && p.tipo === 'texto' && !respostaAoVivo) return null;
        const markdownLimpo = limparNarracaoInterna(p.markdown);
        if (!(markdownLimpo || '').trim()) return null;
        if (!detalhado && streaming && (pareceNarracaoParcial(p.markdown) || pareceNarracaoInterna(markdownLimpo))) {
          return null;
        }
        const oculto = !detalhado && (pareceNarracaoInterna(markdownLimpo) || pareceNarracaoParcial(markdownLimpo));
        if (oculto) return null;
        if (!detalhado && pareceDumpFerramenta(markdownLimpo)) return null;

        return (
          <div key={i} className={respostaAoVivo ? 'cons-resposta cons-resposta--vivo' : classeBlocoTexto(p, i, { streaming, idxTextoLive, idxResposta })}>
            <Markdown texto={markdownLimpo} onCitarLei={onCitarLei} />
          </div>
        );
      })}

      {erros.map((p, i) => (
        <BlocoErro
          key={`erro-${p.codigo}-${i}`}
          passo={p}
          onRetry={onRegerar}
        />
      ))}

      {mostrarBarraPdf && <ProgressoPdf status={status} />}

      {mostrarExecutandoRodape && (
        <div className="cons-ferr cons-ferr--compacto cons-ferr--executando" aria-live="polite">
          <div className="cons-ferr__linha cons-ferr__linha--estatico">
            <span className="cons-ferr__marca cons-ferr__marca--rodando" />
            <span className="cons-ferr__rotulo">{executando.rotulo || 'executando\u2026'}</span>
          </div>
        </div>
      )}

      {!streaming && <RodapeMeta streaming={false} meta={meta} inicioMs={inicioMs} />}

      {!streaming && avisoCortou(meta?.cortou) && (
        <p className="cons-cortou" role="status">{avisoCortou(meta.cortou)}</p>
      )}

      <AcoesMensagem texto={textoAcoes} streaming={streaming} />
    </div>
  );
}
