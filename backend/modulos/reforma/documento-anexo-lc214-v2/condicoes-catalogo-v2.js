/**
 * Condições legais do artigo (catálogo v2) — checklist de comprovação no Anexo LC 214.
 * Multi-bloco (ex. 252): só o bloco do CNAE/perfil — não mistura locação com construção.
 */
'use strict';

const { carregarCatalogo } = require('./tese-catalogo-v2');

function onlyDigits(v) {
  return String(v || '').replace(/\D/g, '');
}

function romanoDaLinha(texto) {
  const m = String(texto || '').match(/^([IVXLC]+)\s*[-–.]/i);
  return m ? m[1].toUpperCase() : null;
}

/** Bloco do catálogo onde o CNAE aparece (entra/dúvida/excluído). */
function blocoPorCnae(sess, cnae) {
  const dig = onlyDigits(cnae).slice(0, 7);
  if (!dig || !sess) return null;
  for (const b of sess.blocos || []) {
    for (const status of ['entra', 'duvida', 'excluido']) {
      for (const row of b[status] || []) {
        if (onlyDigits(row.cnae).slice(0, 7) === dig) return b;
      }
    }
  }
  return null;
}

function blocoPorPerfil(sess, perfilId) {
  if (!perfilId || !sess) return null;
  return (sess.blocos || []).find((b) => b.id === perfilId) || null;
}

/** Inciso do caput ligado ao bloco (252 I–V). */
function incisoDoBloco(bloco) {
  if (!bloco) return null;
  const id = String(bloco.id || '');
  if (/locacao/i.test(id)) return 'III';
  if (/alienacao/i.test(id)) return 'I';
  if (/corretagem|admin/i.test(id)) return 'IV';
  if (/construcao/i.test(id)) return 'V';
  const tit = String(bloco.titulo_pdf || bloco.rotulo || '');
  const m = tit.match(/252\s*([IVXLC]+)\b/i) || tit.match(/\b([IVXLC]+)\s*\/\s*261/i);
  return m ? m[1].toUpperCase() : null;
}

function condicoesDoMotor(_artigoNum, _perfilId) {
  // PDF v2: sem fallback no motor antigo (PERFIS). Só catálogo v2.
  return null;
}

/**
 * @param {string|number} artigoNum
 * @param {{ perfilId?: string, cnae?: string }} [opts]
 */
function condicoesDoArtigo(artigoNum, opts = {}) {
  const cat = carregarCatalogo();
  const n = onlyDigits(artigoNum);
  if (!n) return null;

  const sess = cat.sessoes?.[n];
  if (!sess) {
    if (n === '16' || n === '14' || n === '18') {
      const sr = cat.sessoes?.sem_redutor_atividade;
      return {
        titulo: 'Por que não há redutor setorial (alíquota-padrão)',
        itens: [
          {
            id: 'art16',
            texto: 'Art. 16: a alíquota é a mesma para todas as operações com bens ou serviços, ressalvadas as hipóteses tipificadas na LC 214.',
          },
          {
            id: 'tipificacao',
            texto: 'Ausência de tipificação em regime diferenciado (127, 129, 130, 252, 273…) = fator 1 — conclusão positiva, não buraco.',
          },
          {
            id: 'camada',
            texto: 'Redutor de produto (NCM) ou NBS é outra camada e não transforma a atividade em redutor setorial.',
          },
        ],
        naoImpede: [],
        excecao: sr?.lei_tese || null,
        passos: [],
        sessao: 'sem_redutor_atividade',
        blocoId: null,
        inciso: null,
        fonte: 'residual',
      };
    }
    return condicoesDoMotor(n, opts.perfilId);
  }

  const seen = new Set();
  const itens = [];
  const push = (c, extra = {}) => {
    const texto = String(c?.texto || '').trim();
    if (!texto) return;
    const key = `${extra.blocoId || ''}|${c.id || ''}|${texto}`;
    if (seen.has(key)) return;
    seen.add(key);
    itens.push({
      id: c.id || null,
      texto,
      autoFlag: c.auto_flag_sugerido || c.autoFlag || null,
      ...extra,
    });
  };

  // Sessão com vários blocos (252): só o bloco do cliente
  const multi = (sess.blocos || []).length > 1;
  let blocoAlvo = null;
  if (multi) {
    blocoAlvo = blocoPorPerfil(sess, opts.perfilId) || blocoPorCnae(sess, opts.cnae);
  }

  for (const c of sess.condicoes || []) push(c, { fonte: 'sessao' });

  let tituloBloco = null;
  const blocosFonte = blocoAlvo ? [blocoAlvo] : (sess.blocos || []);
  for (const b of blocosFonte) {
    if (!tituloBloco && b.titulo_pdf) tituloBloco = b.titulo_pdf;
    for (const c of b.condicoes || []) {
      push(c, { fonte: 'bloco', blocoId: b.id || null, tituloBloco: b.titulo_pdf || null });
    }
  }

  if (!itens.length && !sess.nao_impede?.length && !sess.excecao) {
    return condicoesDoMotor(n, opts.perfilId);
  }

  const titulo = tituloBloco
    || (sess.fator != null && Number(sess.fator) < 1
      ? `Condições para usar o redutor (art. ${n})`
      : `Condições do regime (art. ${n})`);

  return {
    titulo,
    itens,
    naoImpede: Array.isArray(sess.nao_impede) ? sess.nao_impede.map(String) : [],
    excecao: sess.excecao ? String(sess.excecao) : null,
    // `sess.metodo.passos` é o rito interno do estudo, não tarefa do contador:
    // o relato do método agora sai em "Como chegamos até aqui" (como-chegamos-v2).
    passos: [],
    sessao: String(sess.sessao || n),
    blocoId: blocoAlvo?.id || null,
    inciso: incisoDoBloco(blocoAlvo),
    fator: sess.fator != null ? Number(sess.fator) : (blocoAlvo?.fator != null ? Number(blocoAlvo.fator) : null),
    fonte: 'catalogo',
  };
}

/**
 * Índices das linhas da lei = zona de condição.
 * 127: §1º I/II + a–e.
 * 273: §2º exclusões.
 * 252 multi: só o inciso do bloco do cliente (V construção ≠ III locação).
 */
function indicesZonaCondicao(blocos, artigoNum, opts = {}) {
  const n = onlyDigits(artigoNum);
  const out = new Set();
  const incisoAlvo = opts.inciso ? String(opts.inciso).toUpperCase() : null;

  // Regime imobiliário: não marcar §1 (regras de locação) se o cliente é outro inciso
  if (n === '252' || n === '261') {
    if (!incisoAlvo) return out;
    for (let i = 0; i < (blocos || []).length; i++) {
      const b = blocos[i];
      if (b.tipo === 'inciso' && romanoDaLinha(b.texto) === incisoAlvo) {
        out.add(i);
      }
    }
    return out;
  }

  let zona = null;

  for (let i = 0; i < (blocos || []).length; i++) {
    const b = blocos[i];
    if (b.tipo === 'nota') continue;

    if (b.tipo === 'paragrafo') {
      if (/^§\s*1\b/i.test(b.texto) || /^Par[aá]grafo\s+[uú]nico/i.test(b.texto)) {
        zona = 's1';
        out.add(i);
      } else if (/^§\s*2\b/i.test(b.texto)) {
        zona = (n === '273' || n === '277') ? 'exc' : 's2';
        if (zona === 'exc') out.add(i);
      } else if (/^§\s*3\b/i.test(b.texto)) {
        zona = 's3';
      } else {
        zona = null;
      }
      continue;
    }

    if (zona === 's1' && (b.tipo === 'inciso' || b.tipo === 'alinea')) {
      out.add(i);
      continue;
    }
    if (zona === 'exc' && (b.tipo === 'inciso' || b.tipo === 'alinea')) {
      out.add(i);
      continue;
    }
    if (zona == null && b.tipo === 'alinea') {
      out.add(i);
    }
  }

  return out;
}

module.exports = {
  condicoesDoArtigo,
  condicoesDoMotor,
  indicesZonaCondicao,
  blocoPorCnae,
  blocoPorPerfil,
  incisoDoBloco,
};
