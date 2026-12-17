/**
 * Motor LC 214 — v3. API pública.
 *
 * Isolado de propósito: não importa nada do motor legado e nada do legado o importa.
 * A ligação com o PDF acontece depois, por decisão explícita.
 *
 * Uso:
 *   const motor = require('./motor-v3');
 *   const m = motor.iniciar();                       // carrega e indexa a base
 *   const r = m.classificarItem({ item, empresa, documento, valor });
 *   r.parcela.estado                                 // confirmado | condicionado | ...
 *   r.parcela.tratamento.fator                       // null quando não pode calcular
 *   r.parcela.justificativa.exigencias               // o que a lei pediu e o que temos
 *   r.pedidosDeProva                                 // o que o contador precisa juntar
 *   r.trace                                          // como se chegou lá
 */
'use strict';

const carregar = require('./fonte/carregar');
const compilar = require('./fonte/compilar-norma');
const coberturaFonte = require('./fonte/cobertura');
const indices = require('./fonte/indices');
const coletor = require('./fatos/coletor');
const resolver = require('./nucleo/resolver');
const contrato = require('./contrato');
const politica = require('./politica');
const estado = require('./nucleo/estado');
const { constituicao } = require('./constituicao');
const metadadosPublicos = require('./metadados-publicos');
const evidenciaCnae = require('./fonte/evidencia-cnae');
const creditoCompras = require('./credito-compras');

let instancia = null;

/**
 * Carrega a base auditada, compila as normas e monta os índices.
 * Falha alto se a base estiver ausente, inválida ou não auditada.
 */
function iniciar({ recarregar = false } = {}) {
  if (instancia && !recarregar) return instancia;
  if (recarregar) { carregar.limparCache(); }

  const base = carregar.carregar();
  const normas = compilar.compilarTudo(base);
  // Falha antes de indexar: linha/bloco executável não pode desaparecer e cair
  // silenciosamente no residual. Dúvidas sem hipótese ficam pendências explícitas.
  const cobertura = coberturaFonte.exigir(base, normas);
  const idx = indices.construir(normas);
  const c = constituicao();
  const manifesto = metadadosPublicos.manifestoBase(base);

  instancia = {
    versaoBase: base.versao,
    normas,
    indices: idx,
    constituicao: c,
    manifesto,
    cobertura,

    /** Bloco enxuto e seguro que pode acompanhar um estudo externo. */
    metadadosPublicos(opcoes = {}) {
      // O chamador escolhe somente data de processamento/corte; identidade e
      // fontes pertencem à base efetivamente carregada.
      return metadadosPublicos.criar({ ...opcoes, manifesto });
    },

    /** Classifica um item de documento. */
    classificarItem({ item = {}, empresa = {}, documento = {}, valor, politicaId } = {}) {
      const factSet = coletor.coletar({ item, empresa, documento });
      const resultado = resolver.resolverItem({
        idx,
        factSet,
        valor: valor != null ? valor : item.valor,
        politicaId: politicaId || politica.PADRAO,
        unidade: {
          notaId: documento.id || null,
          itemId: item.id || null,
          familia: documento.familia || null,
        },
        identificacaoOperacional: item.identificacaoOperacional || null,
      });
      return Object.freeze({ ...resultado, estudo: metadadosPublicos.criar({ manifesto }) });
    },

    /**
     * Fotografia jurídica de um CNAE cadastral. Usa exatamente compilador,
     * índices, exclusões, precedência e residual do Motor V3. Não representa
     * uma operação confirmada; serve ao enquadramento geral do documento.
     */
    classificarAtividade({ cnae, competencia = '202701', descricao = null } = {}) {
      const codigo = String(cnae == null ? '' : cnae).replace(/\D/g, '').slice(0, 7);
      if (codigo.length !== 7) throw new Error('MOTOR_LC214_ATIVIDADE_CNAE_INVALIDO');
      const retorno = this.classificarItem({
        item: { id: `atividade:${codigo}`, cnae: codigo, descricao, valor: 1 },
        empresa: {},
        documento: { id: `cadastro:${codigo}`, competencia },
        valor: 1,
      });
      const parcela = retorno.parcela;
      const residual = parcela.norma.camada === 'regra_geral_residual';
      const ancora = (parcela.justificativa.ancoras || [])
        .find((item) => item.tipo === 'cnae') || null;
      const ancoraEscopo = ancora?.inciso || null;
      const incisoLegal = /^[IVXLC]+$/i.test(String(ancoraEscopo || ''))
        ? String(ancoraEscopo).toUpperCase() : null;
      const artigosAlternativos = (parcela.cenarios?.alternativas || [])
        .map((alternativa) => alternativa.artigo).filter(Boolean).map(String);
      const artigosNorma = [parcela.norma.artigoEnquadramento, parcela.norma.artigoEfeito]
        .filter(Boolean).map(String);
      const artigos = residual ? ['14', '16']
        : artigosNorma.length ? [...new Set(artigosNorma)] : [...new Set(artigosAlternativos)];
      const linha = !parcela.norma.artigo ? null : evidenciaCnae.localizar({
        base,
        cnae: codigo,
        artigo: parcela.norma.artigoEnquadramento || parcela.norma.artigo,
        inciso: ancoraEscopo,
        origem: ancora?.origem,
      });
      const status = residual ? 'sem_redutor'
        : parcela.estado === 'duvida' ? 'duvida'
          : parcela.tratamento.fator == null ? 'pendente'
            : ancora?.origem === 'duvida' ? 'duvida' : 'entra';
      return Object.freeze({
        cnae: codigo,
        status,
        fator: parcela.tratamento.fator,
        fatorCenario: parcela.tratamento.fator,
        artigo: residual ? '16' : parcela.norma.artigo,
        artigoEnquadramento: residual ? '16' : parcela.norma.artigoEnquadramento,
        artigoEfeito: residual ? '16' : parcela.norma.artigoEfeito,
        efeito: parcela.tratamento.efeito,
        artigos: Object.freeze(artigos),
        inciso: incisoLegal,
        blocoOperacional: incisoLegal ? null : ancoraEscopo,
        residual,
        concla: linha?.concla || linha?.nome_completo || descricao || null,
        item_lc116: linha?.item_lc116 || null,
        item_lc116_nome: linha?.item_lc116_nome || null,
        porque: linha?.tesev2 || linha?.porque || null,
        tesev2: linha?.tesev2 || null,
        linhaAuditada: linha,
        exigencias: parcela.justificativa.exigencias,
        pedidosDeProva: retorno.pedidosDeProva,
        parcela,
        trace: retorno.trace,
      });
    },

    /** Classifica e projeta o crédito das entradas sob o domínio jurídico do Motor V3. */
    classificarCreditoCompras(entrada = {}) {
      return creditoCompras.montarCreditoCompras(entrada);
    },

    /** Classifica um documento inteiro, item a item. */
    classificarDocumento({ itens = [], empresa = {}, documento = {}, politicaId } = {}) {
      const preparados = itens.map((item) => ({
        id: item.id || null,
        valor: item.valor,
        identificacaoOperacional: item.identificacaoOperacional || null,
        factSet: coletor.coletar({ item, empresa, documento }),
      }));
      return resolver.resolverDocumento({
        idx, itens: preparados, politicaId: politicaId || politica.PADRAO, documento,
        estudo: metadadosPublicos.criar({ manifesto }),
      });
    },

    /** Classifica vários documentos/competências e agrega somente resultados do próprio V3. */
    classificarPeriodo({ documentos = [], empresa = {}, politicaId } = {}) {
      if (!Array.isArray(documentos) || !documentos.length) {
        throw new Error('MOTOR_LC214_PERIODO_DOCUMENTOS_AUSENTES');
      }
      const parcelas = [];
      const provasPendentes = [];
      const trace = [];
      for (const [indice, entrada] of documentos.entries()) {
        if (!entrada || !Array.isArray(entrada.itens) || !entrada.itens.length) {
          throw new Error(`MOTOR_LC214_PERIODO_DOCUMENTO_INVALIDO: indice ${indice}`);
        }
        const retorno = this.classificarDocumento({
          itens: entrada.itens,
          empresa,
          documento: entrada.documento || {},
          politicaId,
        });
        const resolvida = retorno.resolucao || retorno;
        parcelas.push(...resolvida.parcelas);
        provasPendentes.push(...resolvida.provasPendentes);
        if (Array.isArray(retorno.trace)) trace.push(...retorno.trace);
      }
      return Object.freeze({
        resolucao: contrato.resolucao({
          unidade: { tipo: 'periodo_documental' },
          parcelas,
          provasPendentes,
          versaoBase: base.versao,
          estudo: metadadosPublicos.criar({ manifesto }),
        }),
        trace: Object.freeze(trace),
      });
    },

    /** Diagnóstico: o que a base carregou. */
    resumo() {
      const porCamada = {};
      for (const n of normas) porCamada[n.camada] = (porCamada[n.camada] || 0) + 1;
      return {
        versaoBase: base.versao,
        normas: normas.length,
        exigencias: normas.reduce((s, n) => s + n.exigencias.length, 0),
        ancoras: normas.reduce((s, n) => s + n.ancoras.length, 0),
        porCamada,
        indices: idx.tamanhos,
        fatosIndisponiveis: coletor.indisponiveis(),
        cobertura: {
          ...cobertura.totais,
          pendenciasExplicitas: cobertura.pendencias.length,
          perdas: cobertura.erros.length,
        },
      };
    },
  };
  return instancia;
}

module.exports = {
  iniciar,
  ESTADOS: estado.ORDEM,
  POLITICAS: politica.MODOS,
  VERSAO: metadadosPublicos.VERSAO_MOTOR,
  limparCache() { instancia = null; carregar.limparCache(); },
};
