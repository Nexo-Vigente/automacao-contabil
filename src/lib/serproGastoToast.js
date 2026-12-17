/**
 * Toast de custo Serpro após cada ação que bateu na Receita (produção).
 * Lê headers X-Serpro-* anexados pelo backend e usa notificarToast.
 */
import { notificarToast } from '@/components/Toast/Toast';

const METODO_LABEL = {
  Consultar: 'Consultar',
  Emitir: 'Emitir',
  Declarar: 'Declarar',
  Apoiar: 'Apoiar',
  Monitorar: 'Monitorar',
};

/** Fallback se o header vier sem `detalhe` (deploy antigo). */
const CUSTO_REF_FALLBACK = {
  Consultar: 0.24,
  Emitir: 0.32,
  Declarar: 0.40,
  Apoiar: 0,
  Monitorar: 0,
};

/** Rótulo amigável da ação a partir da rota (origem) do backend. */
export function rotuloAcaoSerpro(origem) {
  const o = String(origem || '').toLowerCase();
  if (/prolabore-historico|esocial.*historico/.test(o)) return 'sincronizar lista e-Social (DCTFWeb)';
  if (/dctf-folha|dctfweb-folha|esocial.*dctf/.test(o)) return 'DCTFWeb da folha (pró-labore)';
  if (/transmitir-dctfweb|transmitir-dctf/.test(o)) return 'transmitir DCTFWeb';
  if (/gerar-guia|gerarguia|guia-dctf/.test(o)) return 'emitir guia DARF';
  if (/sincronizar-mit|mit.*sync|transmitir-mit|encerrar.*mit/.test(o)) return 'MIT (apuração LP)';
  if (/sincronizar.*pgdas|pgdas.*sincron|declarar|transmitir.*pgdas/.test(o)) return 'PGDAS / DAS';
  if (/situacao|sitfis/.test(o)) return 'situação fiscal';
  if (/caixa-postal/.test(o)) return 'caixa postal e-CAC';
  if (/mei|pgmei|das-mei/.test(o)) return 'DAS MEI';
  if (/serpro|fiscal|apuracao|auditoria/.test(o)) return 'consulta à Receita';
  return 'consulta à Receita';
}

function formatBRL(custo) {
  return Number(custo || 0).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  });
}

/** Linhas separadas por método: "17× Consultar · R$ 0,24 cada = R$ 4,08" */
function formatarDetalheSeparado(detalhe, porMetodo = {}) {
  const linhas = Array.isArray(detalhe) && detalhe.length
    ? detalhe
    : Object.entries(porMetodo)
      .filter(([, n]) => Number(n) > 0)
      .map(([metodo, qtd]) => {
        const unitario = CUSTO_REF_FALLBACK[metodo] != null ? CUSTO_REF_FALLBACK[metodo] : 0;
        const n = Number(qtd) || 0;
        return { metodo, qtd: n, unitario, subtotal: unitario * n };
      });

  return linhas
    .filter((l) => l.qtd > 0)
    .map((l) => {
      const label = METODO_LABEL[l.metodo] || l.metodo;
      const qtd = Number(l.qtd) || 0;
      const unit = formatBRL(l.unitario);
      const sub = formatBRL(l.subtotal);
      if (Number(l.unitario) <= 0) {
        return `${qtd}× ${label} · R$ 0`;
      }
      return `${qtd}× ${label} · ${unit} cada = ${sub}`;
    });
}

/**
 * Monta a mensagem do toast com valores separados por tipo de chamada.
 * Ex.: "Gastou R$ 4,08 — sincronizar lista e-Social (DCTFWeb).\n17× Consultar · R$ 0,24 cada = R$ 4,08"
 */
export function montarMensagemGastoSerpro({ custo, chamadas, porMetodo, detalhe, origem }) {
  const reais = formatBRL(custo);
  const acao = rotuloAcaoSerpro(origem);
  const linhas = formatarDetalheSeparado(detalhe, porMetodo);
  const n = Number(chamadas) || 0;
  if (!linhas.length) {
    return `Gastou ${reais} nesta ação (${n} chamada${n === 1 ? '' : 's'}) — ${acao}.`;
  }
  return `Gastou ${reais} — ${acao}.\n${linhas.join('\n')}`;
}

function decodeResumoHeader(raw) {
  if (!raw || typeof window === 'undefined') return null;
  try {
    const b64 = String(raw).replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    return JSON.parse(bin);
  } catch {
    return null;
  }
}

/**
 * Lê headers da Response do fetch e dispara toast + evento da badge.
 * @param {Response} response
 */
export function notificarGastoSerproDaResposta(response) {
  if (typeof window === 'undefined' || !response?.headers) return;
  const custoRaw = response.headers.get('X-Serpro-Custo');
  if (custoRaw == null || custoRaw === '') return;
  const custo = Number(custoRaw);
  if (!(custo > 0)) return;

  const resumo = decodeResumoHeader(response.headers.get('X-Serpro-Resumo')) || {
    custo,
    chamadas: Number(response.headers.get('X-Serpro-Chamadas') || 0),
    porMetodo: {},
    detalhe: [],
    origem: null,
  };

  const msg = montarMensagemGastoSerpro(resumo);
  notificarToast(msg, 'serpro');
  window.dispatchEvent(new CustomEvent('serpro-consumo-changed', { detail: resumo }));
}
