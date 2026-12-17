/**
 * Roteador da Auditoria — recebe o arquivo, lê (leitor único) e escolhe o validador.
 *
 * Com `tipoEsperado`: usa aquele validador. Se o documento parece ser de OUTRO tipo
 * conhecido, barra com mensagem clara ("parece <outro>, não <esperado>"); senão deixa
 * o próprio validador conferir e dar a mensagem específica dele.
 * Sem `tipoEsperado` (upload manual "descobrir"): tenta os validadores em ordem até um
 * `reconhece()` — não é DAS? tenta recibo; não é recibo? tenta declaração; …
 *
 * Migração incremental: começa só com pgdas-recibo (passo 1). Cada tipo novo é um
 * item a mais em VALIDADORES; o código antigo segue vivo até o novo passar com PDF real.
 */
const leitor = require('./leitor');

const VALIDADORES = [
  require('./validadores/pgdas-recibo'),
  require('./validadores/pgdas-declaracao'),
  require('./validadores/das-sn'),
  require('./validadores/das-mei'),
  require('./validadores/iss'),
  require('./validadores/mit'),
  require('./validadores/efd'),
  require('./validadores/parcelamento'),
  require('./validadores/esocial'),
];

const PORTIPO = Object.fromEntries(VALIDADORES.map((v) => [v.tipo, v]));

function descobrirTipo(texto, filename, exceto = null) {
  for (const v of VALIDADORES) {
    if (v.tipo === exceto) continue;
    if (v.reconhece(texto, filename)) return v.tipo;
  }
  return null;
}

function resultadoErro(erro, metodo, camadas) {
  return {
    valido: false,
    erros: [erro],
    avisos: [],
    extraido: { metodoExtracao: metodo, camadasExtracao: camadas || [] },
    metodo,
    validadoEm: new Date().toISOString(),
  };
}

/**
 * @param {object} opts
 * @param {Buffer} opts.buf
 * @param {string} opts.filename
 * @param {string} [opts.tipoEsperado] — ex.: 'pgdas_recibo'. Ausente = descobrir.
 * @param {{cnpj:string}} opts.empresa
 * @param {string} opts.competencia — AAAAMM
 */
async function validar({ buf, filename, tipoEsperado, empresa, competencia, esperado = null }) {
  const inicio = Date.now();
  const { texto, metodo, camadas } = await leitor.ler(buf, filename);
  const legivel = String(texto || '').length > leitor.MIN_TEXTO;
  // buf/esperado no ctx: validadores LP conferem valores da apuração e leem o próprio buf.
  const ctx = { buf, texto, filename, empresa, competencia, esperado, metodo, camadas };

  if (tipoEsperado) {
    const v = PORTIPO[tipoEsperado];
    if (!v) throw new Error(`Validador de auditoria desconhecido: ${tipoEsperado}`);
    // Validadores com autoBarraTipo conferem o tipo internamente (barragem preservada
    // da lógica antiga) — o roteador não pré-barra pra manter fidelidade total.
    // Os demais: só barra quando há texto pra classificar E identificamos outro tipo conhecido.
    if (!v.autoBarraTipo && legivel && !v.reconhece(texto, filename)) {
      const outro = descobrirTipo(texto, filename, v.tipo);
      if (outro) {
        return resultadoErro(
          `Este PDF parece ${PORTIPO[outro].label}, não ${v.label}. Envie no campo correto.`,
          metodo,
          camadas
        );
      }
      // Não identificou outro tipo conhecido — deixa o validador dar a mensagem específica.
    }
    const resultado = await v.validar(ctx);
    return {
      ...resultado,
      diagnostico: {
        metodoExtracao: metodo,
        camadasExtracao: camadas || [],
        textoCaracteres: String(texto || '').length,
        duracaoMs: Date.now() - inicio,
        tipoEsperado,
        tipoReconhecido: v.reconhece(texto, filename) ? v.tipo : null,
      },
    };
  }

  // Modo descobrir (sem tipo esperado).
  if (!legivel) {
    return resultadoErro(
      'Não foi possível ler o arquivo (texto ou OCR). Baixe novamente o comprovante — não use foto ou print.',
      metodo,
      camadas
    );
  }
  const tipo = descobrirTipo(texto, filename);
  if (!tipo) {
    return resultadoErro('Não foi possível reconhecer o tipo do documento.', metodo, camadas);
  }
  const resultado = await PORTIPO[tipo].validar(ctx);
  return {
    ...resultado,
    diagnostico: {
      metodoExtracao: metodo,
      camadasExtracao: camadas || [],
      textoCaracteres: String(texto || '').length,
      duracaoMs: Date.now() - inicio,
      tipoEsperado: null,
      tipoReconhecido: tipo,
    },
  };
}

module.exports = { validar, descobrirTipo, VALIDADORES, PORTIPO };
