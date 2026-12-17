/**
 * Documento da Reforma Tributária por empresa — PDF "Carta + Análise" pronta para o cliente.
 *
 * ⚠️ LEGADO (2026-08-10) — NÃO usar para o PDF novo.
 * O hub / Gerar PDF usa `documento-v2/` (código novo + bases *_v2.json).
 * Este arquivo fica intacto só como referência de como o PDF antigo era montado.
 *
 * Conta a história da reforma, mostra como a empresa está HOJE (com dados reais do banco),
 * o que muda, a tese da competitividade e a recomendação — adaptado por regime:
 *   - Simples Nacional: DAS + tabela do Anexo + decisão normal × híbrido.
 *   - Lucro Presumido/Real: apuração (PIS/COFINS/ISS/IRPJ/CSLL) + o que muda (regime regular).
 *
 * Sem custo Serpro: usa apenas dados já no banco + o motor de simulação local.
 *
 * @module modulos/reforma/reforma-documento
 */
const path = require('path');
const fs = require('fs');
const puppeteer = require('puppeteer');
const { pool } = require('../../config/database');
const empresasService = require('../../services/empresas.service');
const reformaSim = require('./reforma-simulacao.service');
const reformaPerfil = require('./reforma-perfil.service');
const reformaEnq = require('./reforma-enquadramento.service');
const reformaReceita = require('./reforma-receita.service');
const reformaAnexoCfop = require('./reforma-anexo-cfop.service');
const reformaCodigoServico = require('./reforma-codigo-servico.service');
const reformaNcm = require('./reforma-ncm.service');
const reformaDiag = require('./reforma-auditoria-diagnostico.service');
const cnaeAnexoSimples = require('../../services/cnae-anexo-simples.service');
const { getEscritorioBranding } = require('../cps/escritorio-branding.service');
const docPdf = require('../cps/escritorio-documento-pdf.service');

// ---------- formatação ----------
/** Dinheiro com centavos — NUNCA Math.round em reais inteiros (sistema contábil). */
const fBRL = (n) => 'R$ ' + (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fBRL2 = (n) => (Number(n) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Custo anual do motor → mês com 2 casas (centavos). */
const dinheiroMes = (custoAnual) => (custoAnual == null ? null : reformaReceita.round2(Number(custoAnual) / 12));
const fPct = (n) => String(Number(n) || 0).replace('.', ',') + '%';
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const brNum = (s) => Number(String(s == null ? '' : s).replace(/\./g, '').replace(',', '.').replace('%', '')) || 0;
function fCnpj(c) {
  const d = String(c || '').replace(/\D/g, '');
  if (d.length !== 14) return c || '—';
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
function compLabel(c) {
  const s = String(c || '').replace(/\D/g, '').slice(0, 6);
  if (s.length !== 6) return '—';
  return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
}
function fFaixaAte(v) {
  const n = Number(String(v).replace(/\./g, '').replace(',', '.')) || 0;
  if (n >= 1e6) return 'R$ ' + (n / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
  if (n >= 1e3) return 'R$ ' + Math.round(n / 1e3) + ' mil';
  return fBRL(n);
}

function normalizarRegime(r) {
  const s = String(r || '').toLowerCase();
  if (s.includes('simples')) return 'simples';
  return 'regular'; // lucro presumido / real → regime regular
}

let _simplesTab = null;
function simplesTabela() {
  if (_simplesTab) return _simplesTab;
  const p = path.join(__dirname, '..', '..', 'data', 'regimes', 'simples_nacional_tabela.json');
  _simplesTab = JSON.parse(fs.readFileSync(p, 'utf8'));
  return _simplesTab;
}

// ---------- coleta de dados ----------
async function rbt12ePerfil(empresaId, periodoApuracao, opts = {}) {
  let pa = periodoApuracao;
  if (!pa) pa = await reformaReceita.resolverPeriodoApuracao(pool, empresaId);
  const rbt = await reformaReceita.calcularRbt12(pool, empresaId, pa);
  const naturezaCache = opts.naturezaCache || new Map();
  // Perfil na mesma janela do RBT12 — evita "receita que credita" > faturamento 12m
  const perfil = await reformaPerfil.calcularPerfilTomadores(pool, empresaId, {
    competencias: rbt.janela || [],
    naturezaCache,
  });
  return {
    rbt12: reformaReceita.round2(rbt.rbt12),
    rbt12Detalhe: rbt,
    pa: rbt.pa,
    fonteReceita: rbt.fonte,
    percB2Bderivado: perfil.percB2Bderivado,
    perfil,
    naturezaCache,
  };
}

async function configEmpresa(empresaId) {
  try {
    const r = await pool.query(
      'SELECT anexo, perc_b2b, perc_insumos, perc_b2b_manual, mes_referencia FROM empresa_reforma_config WHERE empresa_id=$1',
      [empresaId]
    );
    return r.rows[0] || null;
  } catch (_) {
    try {
      const r = await pool.query(
        'SELECT anexo, perc_b2b, perc_insumos, perc_b2b_manual FROM empresa_reforma_config WHERE empresa_id=$1',
        [empresaId]
      );
      return r.rows[0] || null;
    } catch (_) {
      const r = await pool.query(
        'SELECT anexo, perc_b2b, perc_insumos FROM empresa_reforma_config WHERE empresa_id=$1',
        [empresaId]
      );
      return r.rows[0] || null;
    }
  }
}

async function montarSimples(empresaId, cfg, empresa, opts = {}) {
  const { rbt12, perfil, pa, rbt12Detalhe, fonteReceita, naturezaCache } = await rbt12ePerfil(empresaId);
  const janelaRbt = rbt12Detalhe?.janela || [];
  const topTomadores = await reformaPerfil.listarTopTomadores(pool, empresaId, 10, {
    competencias: janelaRbt,
    naturezaCache: naturezaCache || new Map(),
  });
  const topFornecedores = await reformaPerfil.listarTopFornecedores(pool, empresaId, 10, {
    competencias: janelaRbt,
    naturezaCache: topTomadores.naturezaCache || naturezaCache || new Map(),
  });
  const creditoTomado = await reformaPerfil.estimarCreditoTomadoCompras(pool, empresaId, {
    competencias: janelaRbt,
    naturezaCache: topFornecedores.naturezaCache || topTomadores.naturezaCache || naturezaCache || new Map(),
  });
  const anexosCad = reformaAnexoCfop.anexosDoCadastro(empresa);
  const anexoCfg = cfg?.anexo ? reformaSim.normalizarAnexo(cfg.anexo) : null;
  // Config salva na Reforma só manda se for o único anexo; multi-anexo do cadastro prevalece
  const anexosCadastro = anexosCad.length > 1
    ? anexosCad
    : (anexoCfg ? [anexoCfg] : (anexosCad.length ? anexosCad : ['III']));

  const anexosRelatorio = reformaAnexoCfop.parseAnexosRelatorio(opts.anexoRelatorio);

  const { percB2B: percResolvido } = reformaPerfil.resolverPercB2B(cfg, perfil);
  const percB2B = percResolvido != null ? percResolvido : 0;
  const { percCredita: percCredResolvido } = reformaPerfil.resolverPercCredita(perfil);
  const percCredita = percCredResolvido != null ? percCredResolvido : 0;
  try {
    await reformaEnq.ensureIbgeCache();
  } catch (_) {
    /* sem referência: cai no prefixo genérico / nao_mapeado */
  }

  const mesKey = pa ? String(pa) : null;
  const compsAnalise = janelaRbt.length
    ? janelaRbt.map(String)
    : (mesKey ? [mesKey] : []);
  const tipoDoc = compsAnalise.length
    ? await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, compsAnalise)
    : { porFamilia: { I: 0, II: 0, servico: 0 }, total: 0 };
  // Se a janela RBT12 não trouxe serviço/mercadoria, tenta só o PA
  if (mesKey && !(tipoDoc.porFamilia.I || tipoDoc.porFamilia.II || tipoDoc.porFamilia.servico)) {
    const soPa = await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, [mesKey]);
    if (soPa.porFamilia.I || soPa.porFamilia.II || soPa.porFamilia.servico) {
      Object.assign(tipoDoc, soPa);
    }
  }

  const anexosViaveis = reformaAnexoCfop.filtrarAnexosPorTipoDocumento(anexosCadastro, tipoDoc.porFamilia);
  const mapaMes = mesKey
    ? await reformaReceita.mapaReceitaNotas(pool, empresaId, [mesKey])
    : {};
  let receitaMesReal = mesKey ? Number(mapaMes[mesKey]) || 0 : 0;
  if (!receitaMesReal && mesKey) {
    const pg = await reformaReceita.mapaReceitaPgdas(pool, empresaId, [mesKey]);
    receitaMesReal = Number(pg[mesKey]) || 0;
  }

 // Receita do PA por família (só informativo / auditoria — base mensal vem do)
  const tipoDocMesPa = mesKey
    ? await reformaAnexoCfop.analisarReceitaPorTipoDocumento(pool, empresaId, [mesKey])
    : tipoDoc;
  const famPa = {
    servico: Number(tipoDocMesPa.porFamilia?.servico) || 0,
    comercio: reformaReceita.round2(
      (Number(tipoDocMesPa.porFamilia?.I) || 0) + (Number(tipoDocMesPa.porFamilia?.II) || 0)
    ),
  };

  const refMes = reformaReceita.escolherCompetenciaReferencia({
    pa,
    rbt12,
    rbt12Detalhe,
    anexosCadastro,
    receitaPa: receitaMesReal,
    famPa,
 // Query do PDF > config salva > Automático
    competenciaOverride: (() => {
      const fromOpts = String(opts.competenciaReferencia || '').replace(/\D/g, '');
      if (/^\d{6}$/.test(fromOpts)) return fromOpts;
      const fromCfg = String(cfg?.mes_referencia || '').replace(/\D/g, '');
      return /^\d{6}$/.test(fromCfg) ? fromCfg : null;
    })(),
  });

  const faturamentoMes = refMes.faturamentoMes;
  const fonteFatMes = refMes.fonteFatMes;
  const labelFatMes = refMes.labelFatMes;
  const basesMesAnexo = refMes.bases || [];
  const notasSemFat = refMes.notasSemFat || [];
  const competencia = refMes.competencia
    ? compLabel(String(refMes.competencia))
    : null;

  const tipoDocMes = {
    porFamilia: refMes.porFamilia || { I: 0, II: 0, servico: 0 },
    total: faturamentoMes,
  };

  const remapOpts = {
    cnaesEmpresa: (() => {
      try {
        return (reformaEnq.classificarCnaes(empresa) || [])
          .map((a) => String(a.cnae || '').replace(/\D/g, ''))
          .filter(Boolean);
      } catch (_) {
        return [];
      }
    })(),
  };
  const remapAno = reformaAnexoCfop.remapearMercadoriaParaCadastro(tipoDoc.porFamilia, anexosCadastro, remapOpts);
  const remapMes = reformaAnexoCfop.remapearMercadoriaParaCadastro(tipoDocMes.porFamilia, anexosCadastro, remapOpts);
 // DAS e faturamento na base do último mês de cada família
  const porFamiliaDas = remapMes.porFamilia;

 //Emissão de serviço (NFS-e) por CNAE resolvido, calculada
 // ANTES do cruzamento/enquadramento — é o sinal que usa pra dizer qual CNAE
  // "ganha" o cabeçalho (quem de fato faturou), não só o CNAE principal do cadastro.
  // A tabela do PDF usa a janela **RBT12** (receita do ano, todas as notas mapeadas);
 // o mix de fatores continua na base **mês** (chip/DAS). Uma consulta só: carrega
  // a janela inteira e filtra o mês em memória.
  let aggServicoMes = null;
  let atividadesEmissaoServico = null;
  let auditoriaEmissaoServico = null;
  let avisoAuditoriaDiscriminacao = null;
  let auditoriaDiscriminacaoCodigo = null;
  const compRefServico = String(refMes.competencia || '').replace(/\D/g, '').slice(0, 6);
  const janelaServico = [...new Set([
    ...janelaRbt.map((c) => String(c || '').replace(/\D/g, '').slice(0, 6)),
    ...(compRefServico.length === 6 ? [compRefServico] : []),
  ].filter((c) => c.length === 6))].sort();
  if (janelaServico.length) {
    try {
      const rowsServJanela = await reformaCodigoServico.carregarNotasServicoJanela(pool, empresaId, janelaServico);
      if (rowsServJanela.length) {
        const compsComNota = [...new Set(
          rowsServJanela.map((r) => String(r.competencia || '').replace(/\D/g, '').slice(0, 6))
        )].filter((c) => c.length === 6).sort();
        const optsJanela = {
          competencias: compsComNota.length ? compsComNota : janelaServico,
          escopo: 'rbt12',
          cnaesEmpresa: remapOpts.cnaesEmpresa || [],
        };
        const aggServicoJanela = reformaCodigoServico.agregarReceitaServicoPorFator(rowsServJanela, empresa);
        if (aggServicoJanela.detalhes.length) {
          atividadesEmissaoServico = reformaCodigoServico.agregarReceitaServicoPorCnae(
            aggServicoJanela.detalhes, optsJanela,
          );
          // Base estável do módulo Auditoria (nota a nota) — derivada do mesmo agregado.
          auditoriaEmissaoServico = {
            notas: aggServicoJanela.detalhes.map((d) => ({
              notaId: d.notaId,
              competencia: d.competencia,
              codigo_servico: d.codigo_servico,
              cTribNac: d.cTribNac,
              itemLc116: d.itemLc116,
              cnaeResolvido: d.cnaeResolvido,
              fator: d.fator,
              perfilId: d.perfilId,
              status: d.status,
              confianca: d.confianca,
              desempate: d.desempate || null,
              valor: d.valor,
              cnaesMapa: d.cnaesMapa || [],
            })),
            porCnae: atividadesEmissaoServico.porCnae,
            totais: {
              escopo: atividadesEmissaoServico.escopo,
              competencias: atividadesEmissaoServico.competencias,
              valorTotal: atividadesEmissaoServico.valorTotal,
              valorResolvido: aggServicoJanela.valorResolvido,
              notasTotal: atividadesEmissaoServico.notasTotal,
              resolvidas: aggServicoJanela.resolvidas,
              semCodigo: aggServicoJanela.semCodigo,
              semMatch: aggServicoJanela.semMatch,
              ambiguas: aggServicoJanela.ambiguas,
            },
          };
        }
 // Discriminação × código (mesma janela RBT12; não altera classificação).
        auditoriaDiscriminacaoCodigo = reformaCodigoServico.auditarDiscriminacaoVsCodigo(rowsServJanela);
        avisoAuditoriaDiscriminacao = auditoriaDiscriminacaoCodigo.avisoTexto || null;
        if (compRefServico.length === 6) {
          const rowsServMes = rowsServJanela.filter(
            (r) => String(r.competencia || '').replace(/\D/g, '').slice(0, 6) === compRefServico
          );
          if (rowsServMes.length) {
            aggServicoMes = reformaCodigoServico.agregarReceitaServicoPorFator(rowsServMes, empresa);
          }
        }
      }
    } catch (err) {
 console.warn('[reforma] emissão por CNAE (RBT12) falhou', err?.message || err);
    }
  }

 //Mesma leitura para comércio — % de emissão por CNAE via CFOP na
  // janela RBT12. Usa os candidatos CRUS (classificarCnaes, sem cruzamento) — a atribuição
  // por natureza CFOP não depende de status ativo/órfão, e isso evita depender de
 // `atividadesCnae` (que só existe DEPOIS deste bloco,).
  let atividadesEmissaoComercio = null;
  let atividadesEmissaoComercioMes = null;
  const cnaesCrus = reformaEnq.classificarCnaes(empresa);
  if (janelaServico.length) {
    try {
      const comercio = await reformaAnexoCfop.agregarEmissaoComercioPorCnae(
        pool, empresaId, janelaServico, cnaesCrus,
      );
      if (comercio.valorTotal > 0) atividadesEmissaoComercio = comercio;
    } catch (err) {
 console.warn('[reforma] emissão comércio por CNAE falhou', err?.message || err);
    }
  }
 // Mix de fatores na base **mês** (chip/DAS), espelho
  if (compRefServico.length === 6) {
    try {
      const comercioMes = await reformaAnexoCfop.agregarEmissaoComercioPorCnae(
        pool, empresaId, [compRefServico], cnaesCrus,
      );
      if (comercioMes.valorTotal > 0) atividadesEmissaoComercioMes = comercioMes;
    } catch (err) {
 console.warn('[reforma] emissão comércio (mês) falhou', err?.message || err);
    }
  }

 // Motor global: receita REAL por CNAE (serviço resolvido + comércio CFOP),
  // reusando os agregados acima (RBT12) — vira o sinal que `cruzarAtividadesComNotas`/
  // `escolherEnquadramentoAtivo` usam pra não priorizar o CNAE principal cego quando
  // ele não é quem emitiu.
  const receitaPorCnaeEmissao = {};
  for (const linha of atividadesEmissaoServico?.porCnae || []) {
    if (!linha.cnae || linha.naoResolvido) continue;
    receitaPorCnaeEmissao[linha.cnae] = (receitaPorCnaeEmissao[linha.cnae] || 0) + (Number(linha.valor) || 0);
  }
  for (const linha of atividadesEmissaoComercio?.porCnae || []) {
    if (!linha.cnae || linha.naoResolvido) continue;
    receitaPorCnaeEmissao[linha.cnae] = (receitaPorCnaeEmissao[linha.cnae] || 0) + (Number(linha.valor) || 0);
  }

 //Nota primeiro — candidatos × notas (+ peso de emissão real) →
  // ativo/órfão; reco/simOpts do ativo com mais receita de verdade, não do cadastro cego.
  const cruzadosBrutos = reformaEnq.cruzarAtividadesComNotas(
    reformaEnq.classificarCnaes(empresa),
    porFamiliaDas,
    { receitaPorCnae: receitaPorCnaeEmissao },
  );
 // Art. 127 §1º II "d" — mista com atividade diversa → −30% fora
  const trava127 = reformaEnq.aplicarTravaArt127Mista(cruzadosBrutos);
  const atividadesCnae = trava127.atividades;
  const riscoArt127AtividadeDiversa = trava127.riscoArt127AtividadeDiversa;
  const art127Mista = trava127.art127Mista;
  const enquadramento = reformaEnq.escolherEnquadramentoAtivo(
    atividadesCnae,
    empresa,
    { overridePerfil: opts.overridePerfil || null },
  );
  const insumosDefault = reformaSim.defaultInsumosCreditaveis(
    enquadramento.perfilId,
    (anexosViaveis[0] || anexosCadastro[0]),
  );
  const percInsumos = cfg?.perc_insumos != null ? Number(cfg.perc_insumos) : insumosDefault;
  const percInsumosOrigem = cfg?.perc_insumos != null ? 'manual' : 'premissa_perfil';
  // Cenários III×IV continuam olhando o ano (quais anexos de serviço existem), não a média inventada
  const porFamiliaCenarios = remapAno.porFamilia;
  const avisosSeg = [...(remapMes.avisos || []), ...(remapAno.avisos || [])];
  // Dedup por tipo+anexoNota
  const avisosUnicos = [];
  const seenAv = new Set();
  for (const a of avisosSeg) {
    const k = typeof a === 'string' ? a : `${a.tipo}:${a.anexoNota}`;
    if (seenAv.has(k)) continue;
    seenAv.add(k);
    avisosUnicos.push(a);
  }

  const dasCalc = reformaAnexoCfop.calcularDasPorTipoDocumento({
    rbt12,
    faturamentoMes,
    anexosCadastro,
    porFamilia: porFamiliaDas,
    porFamiliaCenarios,
    anexosRelatorio,
  });
 // Só alarme duro (cfop_sem_cadastro). Info “5101 + Anexo I + preparo” não vira badge amarelo.
  const avisosAlarme = avisosUnicos.filter((a) => {
    if (typeof a === 'string') return true;
    return a.tipo === 'cfop_sem_cadastro' || a.severidade === 'alarme';
  });
  const avisoAuditoriaAnexo = avisosAlarme.length
    ? avisosAlarme.map((a) => (typeof a === 'string' ? a : a.texto)).join(' ')
    : null;

  let dasMes = dasCalc.dasMes;
  let aliquotaEfetiva = dasCalc.aliquotaEfetiva;
  let faixa = dasCalc.faixa;
  let anexo = dasCalc.anexoPrincipal || anexosViaveis[0] || anexosCadastro[0];
  if (!dasCalc.segregacaoOk && fonteFatMes === 'ultimo_mes_por_anexo') {
    anexo = anexosViaveis[0] || anexosCadastro[0];
    const ae = reformaSim.aliquotaEfetivaSimples(rbt12, anexo);
    aliquotaEfetiva = ae.aliquotaEfetiva;
    faixa = ae.faixa;
  }

  const anexosEfetivos = dasCalc.anexos?.length
    ? dasCalc.anexos
    : (anexosViaveis.length ? anexosViaveis : anexosCadastro);

  /** Partilha do DAS → composição (hoje) e o que vira IBS/CBS.
   * @param {string} anexoDas
   * @param {number} dasValor
 * @param {number} [receitaFatia] — base do teto de ISS (5% da receita da fatia)
   */
  function decompDas(anexoDas, dasValor, receitaFatia) {
    const an = reformaSim.normalizarAnexo(anexoDas) || String(anexoDas || '').toUpperCase();
    const rep = reformaSim.getParams().reparticao_das[an] || reformaSim.getParams().reparticao_das.I;
    const rt = reformaSim.getParams().reparticao_tributos[an] || reformaSim.getParams().reparticao_tributos.I;
    const baseIss = Number(receitaFatia) > 0
      ? Number(receitaFatia)
      : (faturamentoMes || reformaReceita.round2(rbt12 / 12));
    let iss = Math.min((rt.iss / 100) * dasValor, 0.05 * baseIss);
    let icms = (rt.icms / 100) * dasValor;
    let ipi = (rt.ipi / 100) * dasValor;
 // Se o lookup do anexo falhar (cai no I), serviço não pode ficar em ICMS
    if (['III', 'IV', 'V'].includes(an)) {
      if (icms > 0 && rt.icms === 0) {
        iss += icms;
        icms = 0;
      }
    } else if (['I', 'II'].includes(an)) {
      if (iss > 0 && rt.iss === 0) {
        icms += iss;
        iss = 0;
      }
    }
    iss = reformaReceita.round2(iss);
    icms = reformaReceita.round2(icms);
    ipi = reformaReceita.round2(ipi);
    const fedTotal = dasValor - iss - icms - ipi;
    const fedRep = rt.irpj + rt.csll + rt.cpp + rt.cofins + rt.pis;
    const k = fedRep > 0 ? fedTotal / fedRep : 0;
    const comp = {
      irpj: reformaReceita.round2(rt.irpj * k),
      csll: reformaReceita.round2(rt.csll * k),
      cpp: reformaReceita.round2(rt.cpp * k),
      cofins: reformaReceita.round2(rt.cofins * k),
      pis: reformaReceita.round2(rt.pis * k),
      icms,
      iss,
      ipi,
      total: dasValor,
    };
    // Centavos: soma das fatias da partilha = DAS (não 52,49 × 52,48)
    const chavesPartilha = ['irpj', 'csll', 'cofins', 'pis', 'cpp', 'icms', 'iss', 'ipi'];
    const somaPartilha = reformaReceita.round2(
      chavesPartilha.reduce((s, key) => s + (Number(comp[key]) || 0), 0)
    );
    const diffPartilha = reformaReceita.round2(dasValor - somaPartilha);
    if (diffPartilha !== 0) {
      const alvo = Number(comp.cpp) >= Number(comp.icms) ? 'cpp' : 'icms';
      comp[alvo] = reformaReceita.round2((Number(comp[alvo]) || 0) + diffPartilha);
    }
    const viraCbs = reformaReceita.round2(comp.cofins + comp.pis);
    const viraIbs = reformaReceita.round2(comp.icms + comp.iss);
    const decomp = {
      viraCbs,
      viraIbs,
      // Residual amarra o TOTAL do “O que muda” ao DAS
      permanece: reformaReceita.round2(dasValor - viraCbs - viraIbs),
      ipi: comp.ipi || 0,
      consumoPct: rep.consumo,
      ficaPct: rep.fica,
    };
    return { comp, decomp };
  }

  /** Garante ISS×ICMS por natureza do anexo (após soma ou partilha). */
  function ajustarMunicipalComp(comp, anexoDas) {
    if (!comp) return comp;
    const an = reformaSim.normalizarAnexo(anexoDas) || String(anexoDas || '').toUpperCase();
    const c = { ...comp };
    if (['III', 'IV', 'V'].includes(an) && Number(c.icms) > 0) {
      c.iss = reformaReceita.round2((Number(c.iss) || 0) + Number(c.icms));
      c.icms = 0;
    } else if (['I', 'II'].includes(an) && Number(c.iss) > 0) {
      c.icms = reformaReceita.round2((Number(c.icms) || 0) + Number(c.iss));
      c.iss = 0;
    }
    return c;
  }

  const { comp, decomp } = decompDas(anexo, dasMes);

  const anexosTabela = [];
  const anexosParaTabela = dasCalc.detalheAnexos?.length
    ? [...new Set(dasCalc.detalheAnexos.map((d) => d.anexo))]
    : [anexo];
  for (const an of anexosParaTabela) {
    const anexoObj = (simplesTabela().anexos || []).find((a) => a.anexo === an);
    const { faixa: fx } = reformaSim.aliquotaEfetivaSimples(rbt12, an);
    const det = (dasCalc.detalheAnexos || []).find((d) => d.anexo === an);
    anexosTabela.push({
      anexo: an,
      cenario: !!det?.cenario,
      dasCenario: det?.das,
      aliqCenario: det?.aliquotaEfetiva,
      receitaCenario: det?.receita,
      faixas: (anexoObj?.faixas || []).map((f) => ({
        faixa: f.faixa, ate: fFaixaAte(f.receita_bruta_12_meses_ate),
        aliq: f.aliquota_nominal, deduzir: f.valor_deduzir, atual: f.faixa === fx,
      })),
    });
  }
  const anexoTabela = anexosTabela[0]?.faixas || [];

  const simOptsBase = {
    receitaBruta12m: rbt12,
    receitaMesReferencia: faturamentoMes,
    percB2B,
    percCredita,
    percInsumosCreditaveis: percInsumos,
    fatorAliquota: enquadramento.fatorAliquota,
    creditoAdquirente: enquadramento.creditoAdquirente,
    hibridoCompetitivo: enquadramento.hibridoCompetitivo,
  };

  const sim = reformaSim.simular({
    ...simOptsBase,
    anexo,
    aliquotaEfetivaDAS: aliquotaEfetiva,
    dasMesReferencia: dasMes,
  });
  const l2033 = sim.anos.find((a) => a.ano === 2033) || sim.anos[sim.anos.length - 1];

 // Atividades já cruzadas (ativo/órfão); colunas só de ativos com fatores distintos
  const fatoresComReceita = reformaEnq.cenariosFatorComReceita(atividadesCnae, porFamiliaDas);
  let cenariosFatorHibrido = null;
  if (fatoresComReceita.length >= 2) {
    cenariosFatorHibrido = fatoresComReceita.map((a) => {
      const simF = reformaSim.simular({
        ...simOptsBase,
        fatorAliquota: a.fatorAliquota,
        creditoAdquirente: a.creditoAdquirente,
        hibridoCompetitivo: a.hibridoCompetitivo,
        anexo,
        aliquotaEfetivaDAS: aliquotaEfetiva,
        dasMesReferencia: dasMes,
      });
      return {
        perfilId: a.perfilId,
        perfilNome: a.perfilNome,
        cnae: a.cnae,
        fatorAliquota: a.fatorAliquota,
        reducaoPct: a.reducaoPct,
        simCompleta: simF,
        anos: simF.anos,
      };
    });
  }

 // Composição por fatia sempre que N≥2 (várias atividades no mesmo mês).
  // multiCenario só decide se fatias de serviço são alternativas (não somar) vs blend (somar).
  let cenariosPdf = null;
  let simTotaisCenario = null;
  let simPorFatorMes = null;
  const fatiasDetalhe = (dasCalc.detalheAnexos || []).filter(
    (d) => (Number(d.receita) || 0) > 0 || (Number(d.das) || 0) > 0
  );
  if (fatiasDetalhe.length > 1) {
    const reals = fatiasDetalhe.filter((d) => !d.cenario);
    const scenes = fatiasDetalhe.filter((d) => d.cenario);
    cenariosPdf = fatiasDetalhe.map((det) => {
      const an = det.anexo;
      const dasC = Number(det.das) || 0;
      const aliqC = Number(det.aliquotaEfetiva) || 0;
      const { comp: cComp0, decomp: cDecomp0 } = decompDas(an, dasC, det.receita);
      const cComp = ajustarMunicipalComp(cComp0, an);
      const cDecomp = {
        ...cDecomp0,
        viraIbs: reformaReceita.round2((Number(cComp.icms) || 0) + (Number(cComp.iss) || 0)),
      };
 // Fator da FATIA (match emissão via matchFatorParaAnexo) — não o
      // enquadramento principal cego. Com 1 só fator com receita, cai no de sempre.
      const fatorFatia = matchFatorParaAnexo(an, fatoresComReceita, enquadramento);
      const cSim = reformaSim.simular({
        ...simOptsBase,
        receitaMesReferencia: Number(det.receita) > 0 ? Number(det.receita) : faturamentoMes,
        fatorAliquota: fatorFatia.fatorAliquota,
        creditoAdquirente: fatorFatia.creditoAdquirente,
        hibridoCompetitivo: fatorFatia.hibridoCompetitivo,
        anexo: an,
        aliquotaEfetivaDAS: aliqC,
        dasMesReferencia: dasC,
      });
      const c2033 = cSim.anos.find((a) => a.ano === 2033) || cSim.anos[cSim.anos.length - 1];
      return {
        anexo: an,
        faixa: det.faixa,
        receita: det.receita,
        aliquotaEfetiva: aliqC,
        dasMes: dasC,
        cenario: !!det.cenario,
        comp: cComp,
        decomp: cDecomp,
        simCompleta: cSim,
        sim: {
          custoNormal: c2033?.custoNormal,
          custoHibridoRepassa: c2033?.custoHibridoRepassa,
          custoHibridoAbsorve: c2033?.custoHibridoAbsorve,
          creditoCliente: c2033?.creditoClienteHibrido,
          deltaRepassa: c2033?.deltaRepassa,
          ibsCbsRatePct: c2033?.ibsCbsRatePct,
          decisao: cSim.recomendacao?.decisao,
          motivo: cSim.recomendacao?.motivo,
          aliqRefTotal: cSim.aliquotaReferencia?.total,
          aliqEfetivaTotal: cSim.aliquotaReferencia?.efetivaAposFator?.total,
          fatorAliquota: fatorFatia.fatorAliquota,
          creditoAdquirente: fatorFatia.creditoAdquirente,
          anos: cSim.anos,
        },
      };
    });

    if (dasCalc.multiCenario && reals.length && scenes.length) {
      // Guia: mercadoria real + um cenário de serviço (II+III / II+IV)
      simTotaisCenario = scenes.map((sc) => {
        const fatias = [
          ...reals.map((r) => ({ anexo: r.anexo, dasMes: Number(r.das) || 0, receita: Number(r.receita) || 0 })),
          { anexo: sc.anexo, dasMes: Number(sc.das) || 0, receita: Number(sc.receita) || 0 },
        ];
        const sTot = reformaSim.simularFatias({
          ...simOptsBase,
          fatias: fatias.map((f) => ({ anexo: f.anexo, dasMes: f.dasMes })),
        });
        const p2033 = sTot.anos.find((a) => a.ano === 2033) || sTot.anos[sTot.anos.length - 1];
        const packs = fatias.map((f) => {
          const { comp: c0, decomp: d0 } = decompDas(f.anexo, f.dasMes, f.receita);
          const comp = ajustarMunicipalComp(c0, f.anexo);
          const viraCbs = reformaReceita.round2((Number(comp.cofins) || 0) + (Number(comp.pis) || 0));
          const viraIbs = reformaReceita.round2((Number(comp.icms) || 0) + (Number(comp.iss) || 0));
          const decomp = {
            ...d0,
            viraCbs,
            viraIbs,
            permanece: reformaReceita.round2((Number(f.dasMes) || 0) - viraCbs - viraIbs),
            ipi: Number(comp.ipi) || 0,
          };
          return { comp, decomp };
        });
        const anexosLabel = fatias.map((f) => f.anexo).join('+');
        const dasMesTotal = sTot.empresa.dasMesTotal;
        const decompGuia = (() => {
          const dSum = somarDecomp(packs.map((p) => p.decomp));
          const cbs = Number(dSum.viraCbs) || 0;
          const ibs = Number(dSum.viraIbs) || 0;
          return {
            ...dSum,
            permanece: reformaReceita.round2((Number(dasMesTotal) || 0) - cbs - ibs),
          };
        })();
        return {
          anexosLabel,
          anexoServico: sc.anexo,
          dasMesTotal,
          receitaTotal: reformaReceita.round2(fatias.reduce((s, f) => s + (Number(f.receita) || 0), 0)),
          fatias,
          comp: somarComp(packs.map((p) => p.comp)),
          decomp: decompGuia,
          simCompleta: sTot,
          sim: {
            custoNormal: p2033?.custoNormal,
            custoHibridoAbsorve: p2033?.custoHibridoAbsorve,
            custoHibridoRepassa: p2033?.custoHibridoRepassa,
            anos: sTot.anos,
          },
        };
      });
 //≥2 fatores LC 214 com receita → N tabelas no multiCenario.
 // Com III×V (Fator R), simular **cada** cenário de serviço + totais
      // I+III e I+V (antes só âncora III via escolherCenarioServicoParaFator).
      // Preferência (construção→IV / cabeçalho) só define a âncora do card 2033.
      if (fatoresComReceita.length >= 2) {
        const scenePref = escolherCenarioServicoParaFator(scenes, anexo, fatoresComReceita);
        let scenesOrd;
        if (scenePref?.sintetizadoPorConstrucao) {
 // IV sintetizado substitui III/V do cadastro (não empilha An. III ao lado).
          scenesOrd = [
            scenePref,
            ...scenes.filter((sc) => {
              const a = reformaSim.normalizarAnexo(sc.anexo);
              return a !== 'III' && a !== 'V' && a !== 'IV';
            }),
          ];
        } else {
          scenesOrd = scenePref
            ? [scenePref, ...scenes.filter((sc) => sc !== scenePref
              && reformaSim.normalizarAnexo(sc.anexo) !== reformaSim.normalizarAnexo(scenePref.anexo))]
            : scenes;
        }
        const packs = scenesOrd.map((sc) => {
          const fatiasFator = [
            ...reals.map((r) => ({ anexo: r.anexo, dasMes: Number(r.das) || 0, receita: Number(r.receita) || 0 })),
            { anexo: sc.anexo, dasMes: Number(sc.das) || 0, receita: Number(sc.receita) || 0 },
          ];
          return montarSimPorFatorMes({
            fatias: fatiasFator,
            fatoresComReceita,
            enquadramento,
            simOptsBase,
            anexosLabel: fatiasFator.map((f) => f.anexo).join('+'),
          });
        }).filter(Boolean);
        if (packs.length === 1) {
          simPorFatorMes = packs[0];
        } else if (packs.length > 1) {
          simPorFatorMes = fundirPacksPorFatorCenario(packs);
        }
      }
    } else if (!dasCalc.multiCenario && reals.length >= 2) {
      // Várias fatias no mesmo mês: um total de guia = soma das fatias
      const fatias = reals.map((r) => ({
        anexo: r.anexo, dasMes: Number(r.das) || 0, receita: Number(r.receita) || 0,
      }));
      const packs = fatias.map((f) => {
        const { comp: c0, decomp: d0 } = decompDas(f.anexo, f.dasMes, f.receita);
        const comp = ajustarMunicipalComp(c0, f.anexo);
        const viraCbs = reformaReceita.round2((Number(comp.cofins) || 0) + (Number(comp.pis) || 0));
        const viraIbs = reformaReceita.round2((Number(comp.icms) || 0) + (Number(comp.iss) || 0));
        const decomp = {
          ...d0,
          viraCbs,
          viraIbs,
          permanece: reformaReceita.round2((Number(f.dasMes) || 0) - viraCbs - viraIbs),
          ipi: Number(comp.ipi) || 0,
        };
        return { comp, decomp };
      });
      const anexosLabel = fatias.map((f) => f.anexo).join('+');
      const receitaTotal = reformaReceita.round2(fatias.reduce((s, f) => s + (Number(f.receita) || 0), 0));
      const dasMesTotal = reformaReceita.round2(fatias.reduce((s, f) => s + (Number(f.dasMes) || 0), 0));
      simTotaisCenario = [{
        anexosLabel,
        anexoServico: null,
        dasMesTotal,
        receitaTotal,
        fatias,
        comp: somarComp(packs.map((p) => p.comp)),
        decomp: (() => {
          const dSum = somarDecomp(packs.map((p) => p.decomp));
          const cbs = Number(dSum.viraCbs) || 0;
          const ibs = Number(dSum.viraIbs) || 0;
          return {
            ...dSum,
            permanece: reformaReceita.round2(dasMesTotal - cbs - ibs),
          };
        })(),
        simCompleta: null,
        sim: null,
        guiaBlend: true,
      }];
 // ≥2 fatores LC 214 → N tabelas (base = mês/chip) + total
      if (fatoresComReceita.length >= 2) {
        simPorFatorMes = montarSimPorFatorMes({
          fatias,
          fatoresComReceita,
          enquadramento,
          simOptsBase,
          anexosLabel,
        });
      }
    }
  }

 // Mix de fatores nas NFS-e (código serviço → CNAE), mesmo com 1 anexo.
 // `atividadesEmissaoServico`/`atividadesEmissaoComercio`/`aggServicoMes` já
  // vieram calculados mais acima (junto do cruzamento) — nada de reconsultar aqui.
  let mixCodigoServico = null;
  if (!simPorFatorMes && aggServicoMes) {
    try {
      const agg = aggServicoMes;
      mixCodigoServico = {
        resolvidas: agg.resolvidas,
        semCodigo: agg.semCodigo,
        semMatch: agg.semMatch,
        ambiguas: agg.ambiguas,
        valorResolvido: agg.valorResolvido,
        valorTotalServico: agg.valorTotalServico,
        porFator: agg.porFator.map((f) => ({
          fatorAliquota: f.fatorAliquota,
          perfilId: f.perfilId,
          baseMes: f.baseMes,
          notas: f.notas,
        })),
      };
      if (agg.porFator.length >= 2 && agg.valorResolvido > 0) {
          const anexoServ = (anexosEfetivos || []).find((a) => ['III', 'IV', 'V'].includes(a))
            || (anexosEfetivos || [])[0]
            || 'III';
          const detServ = (dasCalc.detalheAnexos || []).find(
            (d) => reformaSim.normalizarAnexo(d.anexo) === anexoServ && !d.cenario
          );
          const dasServTotal = Number(detServ?.das) || 0;
          const baseChipServ = Number(detServ?.receita) || agg.valorResolvido;
          // Rateia DAS do chip de serviço pelas bases resolvidas; se chip ≠ resolvido, usa proporção do resolvido
          const denom = agg.valorResolvido;
          const fatiasServ = agg.porFator.map((f) => {
            const peso = denom > 0 ? f.baseMes / denom : 0;
            const receita = baseChipServ > 0 && Math.abs(baseChipServ - denom) > 0.01
              ? reformaReceita.round2(baseChipServ * peso)
              : f.baseMes;
            return {
              anexo: anexoServ,
              receita,
              dasMes: reformaReceita.round2(dasServTotal * peso),
              fatorAliquota: f.fatorAliquota,
              perfilId: f.perfilId,
              perfilNome: f.perfilNome,
              temRedutor: f.temRedutor,
              reducaoPct: f.reducaoPct,
              creditoAdquirente: f.creditoAdquirente,
              hibridoCompetitivo: f.hibridoCompetitivo,
            };
          });
          simPorFatorMes = montarSimPorFatorMes({
            fatias: fatiasServ,
            fatoresComReceita: agg.porFator,
            enquadramento,
            simOptsBase,
            anexosLabel: anexoServ,
          });
          if (simPorFatorMes) {
            simPorFatorMes.origem = 'codigo_servico_nfse';
 // Enquadramento/atividadesCnae já nascem emissão-conscientes
            // (receitaPorCnaeEmissao acima) — não precisa mais reclassificar aqui.
          }
        }
    } catch (err) {
 console.warn('[reforma] mix codigo_servico falhou — fallback motor atual', err?.message || err);
    }
  }

 // Mix de fatores nas NF-e/NFC-e (mesmo 1 anexo) — espelho.
  // Anexo I só · comida (−40%) + bebidas (fator 1) → N tabelas + total.
  if (!simPorFatorMes && atividadesEmissaoComercioMes) {
    try {
      const agg = reformaAnexoCfop.agregarEmissaoComercioPorFator(atividadesEmissaoComercioMes.porCnae);
      if (agg.porFator.length >= 2 && agg.valorResolvido > 0) {
        const anexoMerc = (anexosEfetivos || []).find((a) => a === 'I' || a === 'II')
          || (anexosEfetivos || [])[0]
          || 'I';
        const detMerc = (dasCalc.detalheAnexos || []).find(
          (d) => reformaSim.normalizarAnexo(d.anexo) === anexoMerc && !d.cenario
        ) || (dasCalc.detalheAnexos || []).find(
          (d) => ['I', 'II'].includes(reformaSim.normalizarAnexo(d.anexo)) && !d.cenario
        );
        const dasMercTotal = Number(detMerc?.das) || 0;
        const baseChipMerc = Number(detMerc?.receita) || agg.valorResolvido;
        const denom = agg.valorResolvido;
        const fatiasMerc = agg.porFator.map((f) => {
          const peso = denom > 0 ? f.baseMes / denom : 0;
          const receita = baseChipMerc > 0 && Math.abs(baseChipMerc - denom) > 0.01
            ? reformaReceita.round2(baseChipMerc * peso)
            : f.baseMes;
          return {
            anexo: anexoMerc,
            receita,
            dasMes: reformaReceita.round2(dasMercTotal * peso),
            fatorAliquota: f.fatorAliquota,
            perfilId: f.perfilId,
            perfilNome: f.perfilNome,
            temRedutor: f.temRedutor,
            reducaoPct: f.reducaoPct,
            creditoAdquirente: f.creditoAdquirente,
            hibridoCompetitivo: f.hibridoCompetitivo,
          };
        });
        simPorFatorMes = montarSimPorFatorMes({
          fatias: fatiasMerc,
          fatoresComReceita: agg.porFator,
          enquadramento,
          simOptsBase,
          anexosLabel: anexoMerc,
        });
        if (simPorFatorMes) {
          simPorFatorMes.origem = 'emissao_comercio_nfe';
        }
      }
    } catch (err) {
 console.warn('[reforma] mix comércio falhou — fallback motor atual', err?.message || err);
    }
  }

  const regimeAnexoLabel = anexosEfetivos.length > 1
    ? (dasCalc.multiCenario
      ? `Simples Nacional · cenários Anexos ${anexosEfetivos.join(' e ')}`
      : `Simples Nacional · Anexos ${anexosEfetivos.join(' + ')}`)
    : `Simples Nacional · Anexo ${anexo}`;

  return {
    regime: 'simples',
    anexo,
    anexos: anexosEfetivos,
    anexosCadastro,
    anexosViaveis: dasCalc.anexosViaveis || anexosViaveis,
    anexosParaRelatorio: dasCalc.anexosViaveis || anexosViaveis,
    detalheAnexos: dasCalc.detalheAnexos,
    alertaAnexo: dasCalc.alertaAnexo,
    avisoAuditoriaAnexo,
    avisosAuditoriaAnexo: avisosUnicos,
    avisoAuditoriaDiscriminacao,
    auditoriaDiscriminacaoCodigo,
    segregacaoOk: dasCalc.segregacaoOk,
    multiCenario: !!dasCalc.multiCenario,
    notaCenarios: dasCalc.notaCenarios || null,
    cenariosPdf,
    simTotaisCenario,
    simPorFatorMes,
    mixCodigoServico,
    atividadesEmissaoServico,
    atividadesEmissaoComercio,
    auditoriaEmissaoServico,
    porFamiliaTipoDoc: porFamiliaDas,
    faixa,
    faturamentoMes,
    faturamento12m: rbt12,
    fonteFatMes,
    labelFatMes,
    basesMesAnexo,
    notasSemFat,
    fonteReceita,
    rbt12Detalhe,
    aliquotaEfetiva,
    dasMes,
    competencia,
    percB2B,
    percCredita,
    perfilCredito: {
      valorCredita: perfil.valorCredita,
      valorNaoCredita: perfil.valorNaoCredita,
      valorIncerto: perfil.valorIncerto,
      valorGoverno: perfil.valorGoverno,
      valorImune: perfil.valorImune,
      valorNaoContribuinte: perfil.valorNaoContribuinte,
      valorTotal: perfil.valorTotal,
    },
    percInsumos,
    percInsumosOrigem,
    insumosDefault,
    anexoTabela,
    anexosTabela,
    decomp,
    comp,
    perfilB2B: perfil,
    topTomadores,
    topFornecedores,
    creditoTomado,
    enquadramento,
    atividadesCnae,
    riscoArt127AtividadeDiversa,
    art127Mista,
    cenariosFatorHibrido,
    regimeAnexoLabel,
    simCompleta: sim,
    sim: {
      custoNormal: l2033?.custoNormal, custoHibridoRepassa: l2033?.custoHibridoRepassa,
      custoHibridoAbsorve: l2033?.custoHibridoAbsorve,
      creditoCliente: l2033?.creditoClienteHibrido, deltaRepassa: l2033?.deltaRepassa,
      ibsCbsRatePct: l2033?.ibsCbsRatePct,
      decisao: sim.recomendacao?.decisao, motivo: sim.recomendacao?.motivo,
      aliqRefTotal: sim.aliquotaReferencia?.total,
      aliqEfetivaTotal: sim.aliquotaReferencia?.efetivaAposFator?.total,
      fatorAliquota: enquadramento.fatorAliquota,
      creditoAdquirente: enquadramento.creditoAdquirente,
      anos: sim.anos,
    },
  };
}

async function montarRegular(empresaId, empresa) {
  const { rbt12, percB2Bderivado, perfil, pa, fonteReceita } = await rbt12ePerfil(empresaId);
  const percB2B = percB2Bderivado != null ? percB2Bderivado : 0;
  try {
    await reformaEnq.ensureIbgeCache();
  } catch (_) { /* ok */ }
  const atividadesCnaeBrutas = reformaEnq.cruzarAtividadesComNotas(
    reformaEnq.classificarCnaes(empresa || {}),
    { I: 1, II: 0, servico: 1 }, // LP sem inventário de nota: não órfão artificial
  );
  const trava127R = reformaEnq.aplicarTravaArt127Mista(atividadesCnaeBrutas);
  const atividadesCnae = trava127R.atividades;
  const riscoArt127AtividadeDiversa = trava127R.riscoArt127AtividadeDiversa;
  const art127Mista = trava127R.art127Mista;
  const enquadramento = reformaEnq.escolherEnquadramentoAtivo(atividadesCnae, empresa || {});
  // última apuração LP com impostos
  const r = await pool.query(
    `SELECT competencia, receita_mes, receita_trimestre, resultado FROM empresa_apuracao_lp
      WHERE empresa_id=$1 AND resultado IS NOT NULL ORDER BY competencia DESC LIMIT 12`, [empresaId]
  );
  const linhas = r.rows.map((row) => {
    let res = row.resultado; if (typeof res === 'string') { try { res = JSON.parse(res); } catch (_) { res = null; } }
    const i = res?.impostos || {};
    return {
      competencia: row.competencia,
      receitaMes: Number(res?.receita?.mes) || Number(row.receita_mes) || 0,
      pis: Number(i.pis?.valor) || 0, cofins: Number(i.cofins?.valor) || 0, iss: Number(i.iss?.valor) || 0,
      irpj: Number(i.irpj?.valorTotal || i.irpj?.valor) || 0, csll: Number(i.csll?.valor) || 0,
    };
  });
  const comReceita = linhas.find((l) => l.receitaMes > 0 && (l.pis || l.cofins || l.iss || l.irpj || l.csll));
  const comImposto = linhas.find((l) => l.pis || l.cofins || l.iss || l.irpj || l.csll);
  const base = comReceita || comImposto || null;
  let imp = null, faturamentoMes = 0, competencia = null, fonteFatMes = 'real', labelFatMes = '';
  if (base) {
    imp = { pis: base.pis, cofins: base.cofins, iss: base.iss, irpj: base.irpj, csll: base.csll };
    faturamentoMes = base.receitaMes;
    competencia = compLabel(base.competencia);
    labelFatMes = competencia ? `competência ${competencia} (real)` : 'real';
  } else if (pa) {
    const mapa = await reformaReceita.mapaReceitaNotas(pool, empresaId, [String(pa)]);
    const fat = reformaReceita.resolverFaturamentoMes({
      pa, receitaMes: Number(mapa[String(pa)]) || 0, rbt12,
    });
    faturamentoMes = fat.faturamentoMes;
    fonteFatMes = fat.fonteFatMes;
    labelFatMes = fat.labelFatMes;
    competencia = compLabel(String(pa));
  }
  const viraCbs = imp ? imp.pis + imp.cofins : 0;
  const viraIbs = imp ? imp.iss : 0;
  const permanece = imp ? imp.irpj + imp.csll : 0;
  const insumosDefault = reformaSim.defaultInsumosCreditaveis(enquadramento.perfilId, null);
  const comp = imp
    ? { irpj: imp.irpj, csll: imp.csll, cpp: 0, cofins: imp.cofins, pis: imp.pis, icms: 0, iss: imp.iss, ipi: 0, total: imp.pis + imp.cofins + imp.iss + imp.irpj + imp.csll }
    : null;
  return {
    regime: 'regular', faturamento12m: rbt12, faturamentoMes, competencia, percB2B,
    percInsumos: insumosDefault, percInsumosOrigem: 'premissa_perfil', insumosDefault,
    fonteFatMes, labelFatMes, fonteReceita,
    imp, comp, decomp: { viraCbs, viraIbs, permanece, ipi: 0 },
    enquadramento,
    atividadesCnae,
    riscoArt127AtividadeDiversa,
    art127Mista,
    cenariosFatorHibrido: null,
  };
}

async function montarDados(userId, empresaId, opts = {}) {
  const empresa = await empresasService.buscarPorId(empresaId, userId);
  if (!empresa) return null;
  const regime = normalizarRegime(empresa.regime_tributario);
  const dados = regime === 'simples'
    ? await montarSimples(empresaId, await configEmpresa(empresaId), empresa, opts)
    : await montarRegular(empresaId, empresa);
  dados.empresa = {
    nome: empresa.nome_fantasia || empresa.razao_social || '—',
    razao: empresa.razao_social || '—',
    cnpj: fCnpj(empresa.cnpj),
    municipio: empresa.municipio || '', uf: empresa.uf || '',
  };
 // Hero "Atividade" segue o CNAE que faturou (enquadramento), não o principal do cartão.
  dados.atividade = dados.enquadramento?.descricao
    || dados.enquadramento?.perfilNome
    || empresa.cnae_fiscal_descricao
    || '';
  dados.cnae = dados.enquadramento?.cnae
    || dados.enquadramento?.cnaeUsado
    || empresa.cnae_fiscal
    || '';
  dados.regimeLabel = dados.regimeAnexoLabel
    || (regime === 'simples' ? `Simples Nacional · Anexo ${dados.anexo}` : 'Lucro Presumido');
  const gaps = await reformaReceita.detectarCompetenciasFaltantes(pool, empresaId);
  // Gaps ficam nos dados (hub/API) — nunca no PDF do cliente.
  dados.competenciasFaltantes = gaps.faltantes || [];
  return dados;
}

// ---------- identidade do escritório (marca na Config — banco + logo) ----------
async function cssBase(tenantSlug) {
  return docPdf.cssDocumento(tenantSlug);
}

function timelineHtml() {
  return `<div class="tl"><div class="steps">
    <div class="step full"><div class="dot"></div><div class="yr">2026</div><div class="lb">Ano de teste</div></div>
    <div class="step"><div class="dot"></div><div class="yr">2027</div><div class="lb">Entra a CBS<br>(fim do PIS/COFINS)</div></div>
    <div class="step"><div class="dot"></div><div class="yr">2029–32</div><div class="lb">IBS entra<br>gradualmente</div></div>
    <div class="step"><div class="dot"></div><div class="yr">2033</div><div class="lb">Sistema novo<br>pleno</div></div>
  </div></div>`;
}

async function headerHtml(tag, tenantSlug) {
  const head = await docPdf.headerPageHtml(tag, 'REFORMA TRIBUTÁRIA', tenantSlug);
  return head.replace(/<\/div><div class="goldrule"><\/div>$/, '');
}

function idbarHtml(d, extra) {
  return `<div class="idbar">
    <div>Empresa: <b>${esc(d.empresa.razao)}</b></div>
    <div>CNPJ: <b>${d.empresa.cnpj}</b></div>
    <div>Regime: <b>${esc(d.regimeLabel)}</b></div>
    ${extra || ''}
    ${d.competencia ? `<div>Referência: <b>${d.competencia}</b></div>` : ''}
  </div>`;
}

function historiaSec() {
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>A reforma em poucas palavras</h2></div>
    <p class="txt">PIS, COFINS, ICMS, ISS e IPI viram <b>CBS</b> (federal) e <b>IBS</b> (estadual/municipal) — EC 132/2023 e LC 214/2025. A mudança é gradual e <b>já começou</b>:</p>
    ${timelineHtml()}</div>`;
}

function competitividadeSec(percB2B, perfil, enq) {
  const b2b = percB2B != null ? Number(percB2B) : 0;
  const b2c = Math.max(0, 100 - b2b);
  const semTom = perfil?.notasSemTomador || 0;
  const detalheComercio = semTom > 0
    ? ` Inclui <b>${semTom} nota(s)</b> de balcão sem CPF/CNPJ (contam como consumidor final).`
    : '';

  if (enq && enq.creditoAdquirente === false) {
    return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Por que o híbrido não ajuda neste caso</h2></div>
      <div class="thesis">
        <p>Pelas suas notas, cerca de <b>${b2b}% das vendas são para empresas</b> e <b>${b2c}% para consumidor final</b>.${detalheComercio}</p>
        <p>No seu ramo, a lei <b>não deixa o cliente aproveitar crédito</b> nessa operação (${esc(enq.artigosLabel)}). Então o híbrido traz imposto por fora <b>sem</b> o ganho de “dar crédito cheio” — por isso a indicação é permanecer no Simples normal.</p>
      </div></div>`;
  }

  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>A tese da competitividade — por que isso importa para você</h2></div>
    <div class="thesis">
      <p>Na reforma, quem vende para <b>outra empresa</b> pode precisar dar crédito cheio de IBS/CBS. Quem vende para <b>pessoa física</b> não tem esse ganho.</p>
      <div class="flow"><div class="node">SUA EMPRESA<small>vende</small></div><div class="ar">→ crédito →</div><div class="node">CLIENTE PJ<small>abate do imposto dele</small></div></div>
      <p>Pelas suas notas (por valor): <b>${b2b}% PJ</b> e <b>${b2c}% consumidor final</b>.${detalheComercio} O híbrido só entra na conversa se a fatia PJ for relevante <b>e</b> esses clientes exigirem crédito cheio.</p>
    </div></div>`;
}

/**
 * /cenário de serviço (III/IV/V) para a simulação POR REDUTOR.
 * Não misturar: redutor LC 214 vem da emissão/CNAE; anexo Simples da fatia tem que
 * ser coerente. Se o cabeçalho fica na atividade II, a primeira cena pode ser III com redutor de construção.
 * Construção (−50%) → sempre An. IV, mesmo sem IV no cadastro (sintetiza).
 */
function escolherCenarioServicoParaFator(scenes, anexoCabecalho, fatoresComReceita) {
  const list = (scenes || []).filter(Boolean);
  if (!list.length) return null;
  const cab = reformaSim.normalizarAnexo(anexoCabecalho);

  const temConstrucao = (fatoresComReceita || []).some((f) => {
    const id = String(f?.perfilId || '').toLowerCase();
    const nome = String(f?.perfilNome || '').toLowerCase();
    const fator = Number(f?.fatorAliquota);
    if (!(fator < 1) && !f?.temRedutor) return false;
    return id.includes('construc') || nome.includes('constru') || fator === 0.5;
  });

  if (temConstrucao) {
    const iv = list.find((sc) => reformaSim.normalizarAnexo(sc.anexo) === 'IV');
    if (iv) return iv;
    // Cadastro sem IV (ex.: só II+III): sintetiza fatia IV a partir do cenário de serviço disponível.
    const base = list.find((sc) => {
      const a = reformaSim.normalizarAnexo(sc.anexo);
      return a === 'III' || a === 'V';
    }) || list[0];
    if (base) {
      return { ...base, anexo: 'IV', sintetizadoPorConstrucao: true };
    }
  }

  const matchCab = list.find((sc) => reformaSim.normalizarAnexo(sc.anexo) === cab);
  if (matchCab) return matchCab;
  return list[0];
}

/**
 * Fator LC 214 da fatia pelo anexo (merc I/II × serv III–V).
 */
function matchFatorParaAnexo(anexo, fatoresComReceita, enquadramento) {
  const A = reformaSim.normalizarAnexo(anexo);
  const pool = (A === 'I' || A === 'II') ? 'merc' : 'serv';
  const lista = fatoresComReceita || [];
  const exact = lista.find((a) => reformaEnq.familiaReceitaParaPerfil(a.perfilId) === pool);
  const ambos = lista.find((a) => reformaEnq.familiaReceitaParaPerfil(a.perfilId) === 'ambos');
  const pick = exact || ambos || null;
  if (pick) {
    return {
      fatorAliquota: pick.fatorAliquota,
      creditoAdquirente: pick.creditoAdquirente,
      hibridoCompetitivo: pick.hibridoCompetitivo,
      perfilId: pick.perfilId,
      perfilNome: pick.perfilNome,
      reducaoPct: pick.reducaoPct,
      temRedutor: !!pick.temRedutor || (Number(pick.fatorAliquota) < 1),
    };
  }
  return {
    fatorAliquota: enquadramento?.fatorAliquota,
    creditoAdquirente: enquadramento?.creditoAdquirente,
    hibridoCompetitivo: enquadramento?.hibridoCompetitivo,
    perfilId: enquadramento?.perfilId,
    perfilNome: enquadramento?.perfilNome,
    reducaoPct: enquadramento?.reducaoPct,
    temRedutor: Number(enquadramento?.fatorAliquota) < 1,
  };
}

/**
 * Agrupa fatias por fator; simula cada grupo com base = mês (chip × 12 no motor).
 * Fatia pode trazer `fatorAliquota` explícito (NFS-e).
 * @returns {{ tabelas: object[], total: object }|null}
 */
function montarSimPorFatorMes({ fatias, fatoresComReceita, enquadramento, simOptsBase, anexosLabel }) {
  const byFator = new Map();
  for (const f of fatias || []) {
    const base = Number(f.receita) || 0;
    const das = Number(f.dasMes) || 0;
    if (base <= 0 && das <= 0) continue;
    const m = (f.fatorAliquota != null && !Number.isNaN(Number(f.fatorAliquota)))
      ? {
        fatorAliquota: Number(f.fatorAliquota),
        creditoAdquirente: f.creditoAdquirente,
        hibridoCompetitivo: f.hibridoCompetitivo,
        perfilId: f.perfilId,
        perfilNome: f.perfilNome,
        reducaoPct: f.reducaoPct,
        temRedutor: !!f.temRedutor || Number(f.fatorAliquota) < 1,
      }
      : matchFatorParaAnexo(f.anexo, fatoresComReceita, enquadramento);
    const k = String(Number(m.fatorAliquota));
    if (!byFator.has(k)) {
      byFator.set(k, {
        fatorAliquota: Number(m.fatorAliquota),
        perfilId: m.perfilId,
        perfilNome: m.perfilNome || 'Atividade',
        reducaoPct: m.reducaoPct != null
          ? Number(m.reducaoPct)
          : (Number(m.fatorAliquota) < 1 ? Math.round((1 - Number(m.fatorAliquota)) * 100) : 0),
        temRedutor: !!m.temRedutor || Number(m.fatorAliquota) < 1,
        creditoAdquirente: m.creditoAdquirente,
        hibridoCompetitivo: m.hibridoCompetitivo,
        anexos: [],
        baseMes: 0,
        dasMes: 0,
      });
    }
    const g = byFator.get(k);
    g.anexos.push(reformaSim.normalizarAnexo(f.anexo));
    g.baseMes = reformaReceita.round2(g.baseMes + base);
    g.dasMes = reformaReceita.round2(g.dasMes + das);
  }
  if (byFator.size < 2) return null;

  const tabelas = [...byFator.values()].map((g) => {
    const aliq = g.baseMes > 0
      ? reformaReceita.round2((g.dasMes / g.baseMes) * 100)
      : 0;
    const simF = reformaSim.simular({
      ...simOptsBase,
 // Base do mês anualizada — alinha CBS/IBS ao DAS×12
      receitaBruta12m: reformaReceita.round2(g.baseMes * 12),
      receitaMesReferencia: g.baseMes,
      fatorAliquota: g.fatorAliquota,
      creditoAdquirente: g.creditoAdquirente,
      hibridoCompetitivo: g.hibridoCompetitivo,
      anexo: g.anexos[0],
      aliquotaEfetivaDAS: aliq,
      dasMesReferencia: g.dasMes,
    });
    const redLabel = g.temRedutor
      ? `Sim${g.reducaoPct != null ? ` (−${g.reducaoPct}%)` : ''}`
      : 'Não';
    const anexosLbl = [...new Set(g.anexos)].join('+');
    return {
      ...g,
      anexosLabel: anexosLbl,
      aliquotaEfetiva: aliq,
      redutorLabel: redLabel,
      titulo: `${g.perfilNome} · Redutor ${redLabel} · An. ${anexosLbl} · base R$ ${fBRL2(g.baseMes)}`,
      anos: simF.anos,
      simCompleta: simF,
    };
  });

  // Ordena: sem redutor primeiro (fator 1), depois redutores
  tabelas.sort((a, b) => Number(b.fatorAliquota) - Number(a.fatorAliquota));

  const baseMesTot = reformaReceita.round2(tabelas.reduce((s, t) => s + t.baseMes, 0));
  const dasMesTot = reformaReceita.round2(tabelas.reduce((s, t) => s + t.dasMes, 0));
  const aliqTot = baseMesTot > 0 ? reformaReceita.round2((dasMesTot / baseMesTot) * 100) : 0;
  const anosRef = tabelas[0].anos || [];
  const anosTotal = anosRef.map((a, idx) => {
    let custoNormal = 0;
    let custoHibridoAbsorve = 0;
    let dasSobraAnual = 0;
    let cbsW = 0;
    let ibsW = 0;
    let rendaW = 0;
    let icmsIssW = 0;
    let ipiW = 0;
    let hibridoOk = false;
    const labelsIcmsIss = [];
    for (const t of tabelas) {
      const row = (t.anos || [])[idx];
      if (!row) continue;
      custoNormal += Number(row.custoNormal) || 0;
      if (row.hibridoDisponivel) {
        hibridoOk = true;
        custoHibridoAbsorve += Number(row.custoHibridoAbsorve) || 0;
        dasSobraAnual += Number(row.dasSobraAnual) || 0;
        cbsW += (Number(row.cbsRatePct) || 0) * t.baseMes;
        ibsW += (Number(row.ibsRatePct) || 0) * t.baseMes;
        rendaW += (Number(row.dasSobraRendaRatePct) || 0) * t.baseMes;
        icmsIssW += (Number(row.dasSobraIcmsIssRatePct) || 0) * t.baseMes;
        ipiW += (Number(row.dasSobraIpiRatePct) || 0) * t.baseMes;
        if (row.dasSobraIcmsIssLabel) labelsIcmsIss.push(row.dasSobraIcmsIssLabel);
      }
    }
    const cbsRatePct = baseMesTot > 0 ? reformaReceita.round2(cbsW / baseMesTot) : 0;
    const ibsRatePct = baseMesTot > 0 ? reformaReceita.round2(ibsW / baseMesTot) : 0;
    const ibsCbsRatePct = reformaReceita.round2(cbsRatePct + ibsRatePct);
    const receitaAnualTot = reformaReceita.round2(baseMesTot * 12);
    const dasSobraRatePct = receitaAnualTot > 0
      ? reformaReceita.round2((dasSobraAnual / receitaAnualTot) * 100)
      : null;
    return {
      ano: a.ano,
      fase: a.fase,
      hibridoDisponivel: hibridoOk,
      custoNormal: reformaReceita.round2(custoNormal),
      custoHibridoAbsorve: hibridoOk ? reformaReceita.round2(custoHibridoAbsorve) : null,
      cbsRatePct,
      ibsRatePct,
      ibsCbsRatePct,
      dasSobraAnual: hibridoOk ? reformaReceita.round2(dasSobraAnual) : null,
      dasSobraRatePct,
      dasSobraRendaRatePct: hibridoOk && baseMesTot > 0
        ? reformaReceita.round2(rendaW / baseMesTot) : null,
      dasSobraIcmsIssRatePct: hibridoOk && baseMesTot > 0
        ? reformaReceita.round2(icmsIssW / baseMesTot) : null,
      dasSobraIpiRatePct: hibridoOk && baseMesTot > 0
        ? reformaReceita.round2(ipiW / baseMesTot) : null,
      dasSobraIcmsIssLabel: reformaSim.fundirLabelIcmsIss(labelsIcmsIss),
    };
  });

  const labelTot = anexosLabel || tabelas.map((t) => t.anexosLabel).join('+');
  return {
    tabelas,
    total: {
      anexosLabel: labelTot,
      baseMes: baseMesTot,
      dasMes: dasMesTot,
      aliquotaEfetiva: aliqTot,
      titulo: `Total ${labelTot} · base R$ ${fBRL2(baseMesTot)}`,
      anos: anosTotal,
    },
  };
}

/** Rótulos curtos (legado / fallback se linha vier sem diagnóstico). */
const MOTIVO_NAO_RESOLVIDO_LABEL = {
  sem_codigo: 'falta código de serviço na NFS-e → preencher no emissor',
  sem_match: 'código/NCM sem CNAE no CNPJ → falta atividade no cartão OU código errado',
  ambiguidade_fator: 'vários CNAEs com redutores diferentes → conferir qual atividade é a da nota',
  multiplos_cnaes_familia: 'vários CNAEs na mesma natureza → NCM/código não desambiguou',
  sem_cnae_familia: 'CNPJ sem CNAE dessa natureza (I/II/serviço) → cadastrar atividade ou CFOP errado',
  cfop_sem_familia: 'CFOP não é venda (…102) nem produção (…101) → remessa/transferência/etc. (não falta CNAE)',
  cfop_servico: 'CFOP de serviço (transporte/comunicação/ISSQN) em documento de mercadoria → entra pelo serviço, não por NCM',
  cfop_fora_do_mapa: 'CFOP fora da tabela de saída mapeada → conferir o CFOP na nota (não falta CNAE)',
  outra_saida_nao_especificada: 'CFOP …949 “outra saída não especificada” → natureza indefinida na própria nota',
  energia_eletrica_sem_familia: 'CFOP de energia elétrica (…251–258) → a tabela CFOP não separa geração de comercialização',
  cfop_producao_sem_cnae_origem: 'CFOP …101 (produção) sem CNAE de origem no cartão → CFOP errado ou falta atividade produtora',
  cfop_revenda_sem_comercio: 'CFOP …102 (revenda) sem CNAE comércio no cartão → cadastrar comércio ou CFOP errado',
  ncm_sujo: 'NCM inválido/zerado no XML → corrigir cadastro do produto no PDV',
  ncm_invalido_ou_placeholder: 'NCM inválido/zerado (ex. 00000000) → corrigir no PDV (não é CNAE)',
  ncm_ausente_multiplos_cnaes: 'item sem NCM e CNPJ com vários CNAEs → preencher NCM na nota',
  ncm_sem_cnae_no_cnpj: 'NCM aponta a outro tipo de atividade → CNAE desse NCM não está no CNPJ (ou NCM errado na nota)',
  ncm_sem_regra_e_sem_comercio: 'NCM não encaixa no CNPJ e sem CNAE comércio → gap/auditoria',
  fallback_sem_ncm: 'sem NCM · único CNAE do CNPJ usado (proxy)',
};

/**
 * Resolve diagnóstico da linha (agregado) ou monta na hora.
 * @param {object} nr — linha porCnae com naoResolvido
 * @param {{ tipo?: 'mercadoria'|'servico', cnaesEmpresa?: string[] }} [opts]
 */
function diagnosticoDaLinha(nr, opts = {}) {
  if (nr?.diagnostico?.aconteceu && nr?.diagnostico?.porque && nr?.diagnostico?.acao) {
    return nr.diagnostico;
  }
  return reformaDiag.montarDiagnosticoLinha({
    motivos: nr?.motivosNaoResolvido || [],
    motivosNaoResolvido: nr?.motivosNaoResolvido || [],
    familia: nr?.familia,
    topItens: nr?.topItens || [],
    mapaAuditoria: nr?.mapaAuditoria || [],
    cnaesEmpresa: opts.cnaesEmpresa || [],
    tipo: opts.tipo || 'mercadoria',
  });
}

/**
 * Frase fixa A/B/C + rótulo do bucket (sem Aconteceu/mapa).
 * @param {object} nr
 * @param {{ tipo?: 'mercadoria'|'servico', cnaesEmpresa?: string[] }} [opts]
 */
function fraseAuditoriaPdfDaLinha(nr, opts = {}) {
  return reformaDiag.fraseFixaAuditoria({
    motivos: nr?.motivosNaoResolvido || [],
    motivosNaoResolvido: nr?.motivosNaoResolvido || [],
    familia: nr?.familia,
    topItens: nr?.topItens || [],
    mapaAuditoria: nr?.mapaAuditoria || [],
    cnaesEmpresa: opts.cnaesEmpresa || [],
    tipo: opts.tipo || 'mercadoria',
  });
}

/**
 * Bloco Aconteceu / Porque / O que fazer (PDF legível por leigo).
 * @param {object} diag
 * @param {{ compacto?: boolean }} [opts]
 */
function htmlDiagnosticoAuditoria(diag, opts = {}) {
  if (!diag) return '';
  const compacto = !!opts.compacto;
  if (compacto) {
    return `<div class="aud-diag aud-diag--compacto">
      <div class="aud-diag-ln"><b>Aconteceu:</b> ${esc(diag.aconteceu)}</div>
      <div class="aud-diag-ln"><b>O que fazer:</b> ${esc(diag.acao)}</div>
    </div>`;
  }
  return `<div class="aud-diag">
    <div class="aud-diag-ln"><b>Aconteceu:</b> ${esc(diag.aconteceu)}</div>
    <div class="aud-diag-ln"><b>Porque:</b> ${esc(diag.porque)}</div>
    <div class="aud-diag-ln aud-diag-acao"><b>O que fazer:</b> ${esc(diag.acao)}</div>
  </div>`;
}

/**
 * Complemento NCM/código → CNAEs do mapa (só se houver lista real).
 * Proibido imprimir ação genérica de NCM quando cnaesMapa vazio ou eixo=CFOP.
 * @param {{ mapaAuditoria?: object[], mapaOutrosQtd?: number, diagnostico?: object }} nr
 * @param {{ kind?: 'ncm'|'codigo' }} [opts]
 */
function htmlMapaAuditoria(nr, opts = {}) {
  const diag = nr?.diagnostico;
  if (diag && diag.mostrarMapa === false) return '';
  const itens = Array.isArray(nr?.mapaAuditoria) ? nr.mapaAuditoria : [];
  const comMapa = itens.filter((it) => (it.cnaesMapa || []).length > 0);
  if (!comMapa.length) return '';
  const kind = opts.kind === 'codigo' ? 'codigo' : 'ncm';
  const prefixLabel = (cod) => (kind === 'codigo'
    ? `cód. ${cod || '—'}`
    : `NCM ${cod || '—'}`);
  const lines = comMapa.map((it) => {
    const rot = it.mapaRotulo
      || reformaNcm.rotuloCnaesMapaHumano(it.cnaesMapa, { entradaId: it.entradaId, limite: 2 });
    const cnpj = it.cnpjIntersecao ? 'CNPJ: tem casa' : 'CNPJ: sem';
    return `<div class="aud-mapa-ln"><code>${esc(prefixLabel(it.codigo))}</code> → <b>CNAE</b> ${esc(rot)} · ${esc(cnpj)} · ${fBRL2(it.valor)}</div>`;
  }).join('');
  const mais = nr.mapaOutrosQtd > 0
    ? `<div class="aud-mapa-ln aud-mapa-mais">+${esc(String(nr.mapaOutrosQtd))} outros</div>`
    : '';
  return `<div class="aud-mapa">${lines}${mais}</div>`;
}

/** Linha sob o produto (lista Detalhes): CNAE 7 dígitos + nome. */
function htmlMapaLinhaItem(mapaItem, ncmFallback) {
  let item = mapaItem;
  if (!item && ncmFallback) {
 // Sem família, satélite IBGE (II) vence prefixo curto — mercadoria de
    // Detalhes é quase sempre revenda (I). Passar I evita sugerir CNAE industrial.
    const entrada = reformaNcm.entradaPorNcm(ncmFallback, { familia: 'I' })
      || reformaNcm.entradaPorNcm(ncmFallback);
    if (entrada?.cnaes?.length) {
      item = {
        cnaesMapa: entrada.cnaes,
        entradaId: entrada.id,
        mapaRotulo: reformaNcm.rotuloCnaesMapaHumano(entrada.cnaes, { entradaId: entrada.id, limite: 2 }),
        cnpjIntersecao: false,
      };
    }
  }
  if (!item) return '';
  const rot = item.mapaRotulo
    || reformaNcm.rotuloCnaesMapaHumano(item.cnaesMapa, { entradaId: item.entradaId, limite: 2 });
  if (!rot || rot === 'sem CNAE no mapa') return '';
  const cnpj = item.cnpjIntersecao ? 'CNPJ: tem' : 'CNPJ: sem';
  return `<div class="aud-mapa-ln det-em-mapa"><b>CNAE</b> ${esc(rot)} · ${esc(cnpj)}</div>`;
}

/** Janela da emissão: “jul/2025 a jun/2026” ou o mês único (legado). */
function labelJanelaEmissao(em) {
  if (!em) return null;
  const ini = em.competenciaInicial;
  const fim = em.competenciaFinal;
  if (ini && fim && ini !== fim) return `${compLabel(ini)} a ${compLabel(fim)}`;
  const uni = fim || ini || em.competencia;
  return uni ? compLabel(uni) : null;
}

function redutorTxtLinha(a) {
  if (!a) return '—';
  if (a.temRedutor) return `Sim${a.reducaoPct != null ? ` (−${a.reducaoPct}%)` : ''}`;
  if (a.desfecho === 'nao_mapeado') return 'Confirmar NBS/NCM';
  if (a.fatorAliquota != null && Number(a.fatorAliquota) < 1 && Number(a.fatorAliquota) > 0) {
    const pct = Math.round((1 - Number(a.fatorAliquota)) * 100);
    return `Sim (−${pct}%)`;
  }
  return 'Não';
}

function fatorTxtLinha(a) {
  if (a?.fatorAliquota != null && !Number.isNaN(Number(a.fatorAliquota))) return String(a.fatorAliquota);
  return '—';
}

/**
 * /48 — emissão por CNAE no final do PDF (serviço + comércio).
 * Serviço e comércio em blocos (totais separados). Linhas com faturamento: classe `ativ-com-fat`.
 * Textos longos de “NCM sem CNAE…” → linha Tipo=Auditoria + natureza curta.
 * Coluna **Anexo SN** (base CNAE×Simples; Fator R → III·V).
 */
function anexoSnPorCnaeTxt(cnae) {
  const dig = cnaeAnexoSimples.dig7(cnae);
  if (!dig) return '—';
  const { detalhes } = cnaeAnexoSimples.sugerirAnexosPorCnaes([dig]);
  const row = detalhes[0];
  if (!row || row.status !== 'ok' || !row.anexos?.length) return '—';
  return row.anexos.join(' · ');
}

function atividadesCnaeTabelaHtml(d) {
  const rowsCad = d.atividadesCnae || [];
  const emServ = d.atividadesEmissaoServico;
  const emMerc = d.atividadesEmissaoComercio;
  const anexosCad = d.anexosCadastro || d.anexosEfetivos || [];
  const temServ = !!(emServ && emServ.porCnae && emServ.porCnae.length && emServ.valorTotal > 0);
  const temMerc = !!(emMerc && emMerc.porCnae && emMerc.porCnae.length && emMerc.valorTotal > 0);
  if (!rowsCad.length && !temServ && !temMerc) return '';

  const porCnaeCad = new Map(
    rowsCad.map((a) => [String(a.cnae || '').replace(/\D/g, ''), a])
  );
  const emServMap = new Map(
    (emServ?.porCnae || []).filter((e) => e.cnae && !e.naoResolvido).map((e) => [String(e.cnae).replace(/\D/g, ''), e])
  );
  const emMercMap = new Map(
    (emMerc?.porCnae || []).filter((e) => e.cnae && !e.naoResolvido).map((e) => [String(e.cnae).replace(/\D/g, ''), e])
  );

  const janelaServ = temServ ? labelJanelaEmissao(emServ) : null;
  const janelaMerc = temMerc ? labelJanelaEmissao(emMerc) : null;
  const janelaLbl = janelaServ || janelaMerc;
  const rbt12 = (temServ && emServ.escopo === 'rbt12') || (temMerc && emMerc.escopo === 'rbt12');
  const colReceita = (temServ || temMerc)
    ? (rbt12 ? 'Receita RBT12' : 'Receita mês')
    : null;
  const nColsFixas = 8;

  const thead = `<thead><tr>
    <th>Tipo</th>
    <th>CNAE</th>
    <th>Perfil LC 214</th>
    <th>Redutor</th>
    <th class="r">Fator</th>
    <th>Artigos</th>
    <th>Natureza da nota</th>
    <th>Anexo SN</th>
    ${colReceita ? `<th class="r">${colReceita}${janelaLbl ? ` (${esc(janelaLbl)})` : ''}</th><th class="r">% emissão</th>` : ''}
  </tr></thead>`;

  const trLinha = ({
    tipo, cnaeHtml, perfil, redutor, fator, artigos, natureza, anexoSn, valor, pct, comFat, colspanCnae, audit,
  }) => {
    const cls = comFat
      ? ` class="ativ-com-fat${audit ? ' ativ-audit' : ''}"`
      : (audit || tipo === 'Auditoria' || tipo === reformaDiag.ROTULO_ITENS_REVISAR ? ' class="ativ-audit"' : '');
    const colsFat = colReceita
      ? `<td class="r">${valor != null ? fBRL2(valor) : '—'}</td><td class="r">${pct != null ? fPct(pct) : '—'}</td>`
      : '';
    const anexoCell = `<td>${esc(anexoSn || '—')}</td>`;
    if (colspanCnae) {
      return `<tr${cls}>
        <td>${esc(tipo)}</td>
        <td colspan="5">${cnaeHtml}</td>
        <td>${esc(natureza || '—')}</td>
        ${anexoCell}
        ${colsFat}
      </tr>`;
    }
    return `<tr${cls}>
      <td>${esc(tipo)}</td>
      <td>${cnaeHtml}</td>
      <td>${esc(perfil || '—')}</td>
      <td>${esc(redutor || '—')}</td>
      <td class="r">${esc(fator || '—')}</td>
      <td>${esc(artigos || '—')}</td>
      <td>${esc(natureza || '—')}</td>
      ${anexoCell}
      ${colsFat}
    </tr>`;
  };

  const trs = [];
  const cnaesJaServ = new Set();
  const cnaesJaMerc = new Set();

  for (const a of rowsCad) {
    const dig = String(a.cnae || '').replace(/\D/g, '');
    if (!dig) continue;
    const fam = reformaEnq.familiaReceitaParaPerfil(a.perfilId);
    if (fam === 'merc') continue;
    const emiss = emServMap.get(dig);
    if (fam === 'ambos' && !emiss) continue;
    cnaesJaServ.add(dig);
    const flagPri = a.principal ? ' <b>(principal)</b>' : '';
    const desc = a.descricao ? `<div class="cnae-desc">${esc(a.descricao)}</div>` : '';
    trs.push(trLinha({
      tipo: 'Serviço',
      cnaeHtml: `${esc(a.cnae)}${flagPri}${desc}`,
      perfil: a.perfilNome,
      redutor: redutorTxtLinha(a),
      fator: fatorTxtLinha(a),
      artigos: a.artigosLabel,
      natureza: emiss ? 'NFS-e' : '—',
      anexoSn: anexoSnPorCnaeTxt(a.cnae),
      valor: emiss ? emiss.valor : null,
      pct: emiss ? emiss.pct : null,
      comFat: !!emiss,
    }));
  }
  for (const [dig, emiss] of emServMap) {
    if (cnaesJaServ.has(dig)) continue;
    const a = porCnaeCad.get(dig);
    trs.push(trLinha({
      tipo: 'Serviço',
      cnaeHtml: `${esc(dig)}${a?.descricao ? `<div class="cnae-desc">${esc(a.descricao)}</div>` : ''}`,
      perfil: a?.perfilNome || emiss.perfilNome,
      redutor: redutorTxtLinha(a || { fatorAliquota: emiss.fatorAliquota, temRedutor: Number(emiss.fatorAliquota) < 1 }),
      fator: fatorTxtLinha(a || { fatorAliquota: emiss.fatorAliquota }),
      artigos: a?.artigosLabel,
      natureza: 'NFS-e',
      anexoSn: anexoSnPorCnaeTxt(dig),
      valor: emiss.valor,
      pct: emiss.pct,
      comFat: true,
    }));
  }
  const nrServ = (emServ?.porCnae || []).filter((e) => e.naoResolvido && e.valor > 0);
  const cnaesEmpresa = rowsCad.map((a) => a.cnae).filter(Boolean);
  for (const nr of nrServ) {
    const fx = fraseAuditoriaPdfDaLinha(nr, { tipo: 'servico', cnaesEmpresa });
    trs.push(trLinha({
      tipo: fx.rotulo,
      cnaeHtml: `<div class="aud-frase">${esc(fx.frase)}</div>`,
      perfil: '—',
      redutor: '—',
      fator: '—',
      artigos: '—',
      natureza: 'NFS-e',
      anexoSn: '—',
      valor: nr.valor,
      pct: nr.pct,
      comFat: true,
      colspanCnae: false,
      audit: true,
    }));
  }
  if (temServ) {
    trs.push(`<tr class="band ativ-total-bloco ativ-total-serv">
      <td colspan="${nColsFixas}">Total serviço (NFS-e)</td>
      ${colReceita ? `<td class="r">${fBRL2(emServ.valorTotal)}</td><td class="r">100%</td>` : ''}
    </tr>`);
 // Resumo informativo NBS×redutor
    const rs = reformaNcm.resumirRedutorServicoPorTopItens(emServ.porCnae);
    if (rs.total > 0) {
      trs.push(`<tr class="det-em-redutor-resumo">
        <td colspan="${nColsFixas + (colReceita ? 2 : 0)}">
          <span class="det-em-redutor-resumo__k">Por NBS (informativo)</span>
          ${fPct(rs.pctZero)} zero · ${fPct(rs.pct60)} −60% · ${fPct(rs.pctCheia)} cheia
          <span class="det-em-redutor-resumo__n">sobre ${fBRL2(rs.total)} dos itens listados</span>
        </td>
      </tr>`);
    }
  }

  for (const a of rowsCad) {
    const dig = String(a.cnae || '').replace(/\D/g, '');
    if (!dig) continue;
    const fam = reformaEnq.familiaReceitaParaPerfil(a.perfilId);
    if (fam === 'serv') continue;
    const emiss = emMercMap.get(dig);
    if (fam === 'ambos' && cnaesJaServ.has(dig) && !emiss) continue;
    cnaesJaMerc.add(dig);
    const flagPri = a.principal ? ' <b>(principal)</b>' : '';
    const desc = a.descricao ? `<div class="cnae-desc">${esc(a.descricao)}</div>` : '';
    const natureza = emiss
      ? reformaAnexoCfop.rotuloFamiliaMercadoria(emiss.familia, anexosCad)
      : '—';
    const tipo = a.perfilId === 'industria' ? 'Indústria' : 'Comércio';
    trs.push(trLinha({
      tipo,
      cnaeHtml: `${esc(a.cnae)}${flagPri}${desc}`,
      perfil: a.perfilNome,
      redutor: redutorTxtLinha(a),
      fator: fatorTxtLinha(a),
      artigos: a.artigosLabel,
      natureza,
      anexoSn: anexoSnPorCnaeTxt(a.cnae),
      valor: emiss ? emiss.valor : null,
      pct: emiss ? emiss.pct : null,
      comFat: !!emiss,
    }));
  }
  for (const [dig, emiss] of emMercMap) {
    if (cnaesJaMerc.has(dig)) continue;
    const a = porCnaeCad.get(dig);
    trs.push(trLinha({
      tipo: emiss.familia === 'II' ? 'Indústria' : 'Comércio',
      cnaeHtml: `${esc(dig)}${a?.descricao ? `<div class="cnae-desc">${esc(a.descricao)}</div>` : ''}`,
      perfil: a?.perfilNome || emiss.perfilNome,
      redutor: redutorTxtLinha(a || { fatorAliquota: emiss.fatorAliquota, temRedutor: Number(emiss.fatorAliquota) < 1 }),
      fator: fatorTxtLinha(a || { fatorAliquota: emiss.fatorAliquota }),
      artigos: a?.artigosLabel,
      natureza: reformaAnexoCfop.rotuloFamiliaMercadoria(emiss.familia, anexosCad),
      anexoSn: anexoSnPorCnaeTxt(dig),
      valor: emiss.valor,
      pct: emiss.pct,
      comFat: true,
    }));
  }
  const nrMerc = (emMerc?.porCnae || []).filter((e) => e.naoResolvido && e.valor > 0);
  for (const nr of nrMerc) {
    const nat = reformaAnexoCfop.rotuloFamiliaMercadoria(nr.familia, anexosCad);
    const fx = fraseAuditoriaPdfDaLinha(nr, { tipo: 'mercadoria', cnaesEmpresa });
    trs.push(trLinha({
      tipo: fx.rotulo,
      cnaeHtml: `<div class="aud-frase">${esc(fx.frase)}</div>`,
      perfil: '—',
      redutor: '—',
      fator: '—',
      artigos: '—',
      natureza: nat,
      anexoSn: '—',
      valor: nr.valor,
      pct: nr.pct,
      comFat: true,
      audit: true,
    }));
  }
  if (temMerc) {
    trs.push(`<tr class="band ativ-total-bloco">
      <td colspan="${nColsFixas}">Total comércio / indústria (NF-e · NFC-e · SAT)</td>
      ${colReceita ? `<td class="r">${fBRL2(emMerc.valorTotal)}</td><td class="r">100%</td>` : ''}
    </tr>`);
 // Resumo informativo NCM×redutor (não altera cálculo)
    const rs = reformaNcm.resumirRedutorPorTopItens(emMerc.porCnae);
    if (rs.total > 0) {
      trs.push(`<tr class="det-em-redutor-resumo">
        <td colspan="${nColsFixas + (colReceita ? 2 : 0)}">
          <span class="det-em-redutor-resumo__k">Por NCM (informativo)</span>
          ${fPct(rs.pctZero)} zero · ${fPct(rs.pct60)} −60% · ${fPct(rs.pctCheia)} cheia
          <span class="det-em-redutor-resumo__n">sobre ${fBRL2(rs.total)} dos itens listados</span>
        </td>
      </tr>`);
    }
  }

  if (!temServ && !temMerc && rowsCad.length) {
    const onlyCad = rowsCad.map((a) => {
      const flagPri = a.principal ? ' <b>(principal)</b>' : '';
      const desc = a.descricao ? `<div class="cnae-desc">${esc(a.descricao)}</div>` : '';
      const fam = reformaEnq.familiaReceitaParaPerfil(a.perfilId);
      const tipo = fam === 'merc' ? (a.perfilId === 'industria' ? 'Indústria' : 'Comércio') : 'Serviço';
      return trLinha({
        tipo,
        cnaeHtml: `${esc(a.cnae)}${flagPri}${desc}`,
        perfil: a.perfilNome,
        redutor: redutorTxtLinha(a),
        fator: fatorTxtLinha(a),
        artigos: a.artigosLabel,
        natureza: '—',
        anexoSn: anexoSnPorCnaeTxt(a.cnae),
        valor: null,
        pct: null,
        comFat: false,
      });
    }).join('');
    return `<div class="ativ-cnae">
      <div class="comp-block__t">Emissão por CNAE</div>
      <div class="satable-wrap"><table class="satable satable--ativ">
        ${thead}
        <tbody>${onlyCad}</tbody>
      </table></div>
      <div class="leg">Redutor por CNAE (proxy). Sem notas na janela — só cadastro. Anexo SN = base CNAE×Simples.</div>
    </div>`;
  }

  return `<div class="ativ-cnae">
    <div class="comp-block__t">Emissão por CNAE</div>
    <div class="satable-wrap"><table class="satable satable--ativ">
      ${thead}
      <tbody>${trs.join('')}</tbody>
    </table></div>
    <div class="leg">Redutor = proxy LC 214 (na apuração real vale NCM/NBS). Anexo SN = anexos do CNAE na base do Simples (Fator R → III·V).</div>
  </div>`;
}

function detalhesEmissaoTabelaHtml(d) {
  const porCnaeCad = new Map(
    (d.atividadesCnae || []).map((a) => [String(a.cnae || '').replace(/\D/g, ''), a])
  );
  const cnaesEmpresa = (d.atividadesCnae || []).map((a) => a.cnae).filter(Boolean);
  const linhas = [];

  const pushLinhas = (em, tipoNota) => {
    if (!em || !(em.valorTotal > 0) || !em.porCnae?.length) return;
    for (const e of em.porCnae) {
      if (!(e.valor > 0)) continue;
      const top = Array.isArray(e.topItens) ? e.topItens : [];
      const itensQtd = e.itensQtd != null ? Number(e.itensQtd) : (top.length + (e.outrosQtd || 0));
      if (!top.length && !(e.outrosQtd > 0) && !(itensQtd > 0)) continue;
      const dig = e.cnae ? String(e.cnae).replace(/\D/g, '') : null;
      const cad = dig ? porCnaeCad.get(dig) : null;
      let rotulo;
      let fraseHtml = '';
      if (e.naoResolvido) {
        const fx = fraseAuditoriaPdfDaLinha(e, {
          tipo: tipoNota === 'NFS-e' ? 'servico' : 'mercadoria',
          cnaesEmpresa,
        });
        rotulo = `${fx.rotulo} · ${fBRL2(e.valor)}`;
        fraseHtml = `<div class="aud-frase">${esc(fx.frase)}</div>`;
      } else {
        const desc = cad?.descricao ? ` · ${cad.descricao}` : '';
        rotulo = `${dig || e.cnae}${cad?.principal ? ' (principal)' : ''}${desc}`;
      }
 // Sob bucket — frase fixa + lista de itens (sem Aconteceu/mapa/CNAE sugerido)
      const lista = top.map((p, i) => {
        const cfops = Array.isArray(p.cfops) ? p.cfops.filter(Boolean) : [];
        const cfopTxt = cfops.length
          ? `<span class="det-em-cfop">CFOP ${esc(cfops.slice(0, 3).join('/'))}</span> `
          : '';
        const cod = p.ncm ? `<code>${esc(p.ncm)}</code> ` : '';
        const nome = p.nome ? esc(p.nome) : '—';
 // Badge redutor NCM (mercadoria) ou NBS via código (serviço)
        let badge = '';
        if (tipoNota === 'NFS-e') {
          const hit = p.nbs
            ? reformaNcm.redutorPorNbs(p.nbs)
            : reformaNcm.redutorPorCodigoServico(p.codigo || p.ncm);
          const lab = reformaNcm.rotuloRedutorNbs(hit);
          const cls = lab === 'Zero' ? 'zero' : lab === '−60%' ? 'r60' : 'cheia';
          badge = ` <span class="ncm-redutor ncm-redutor--${cls}">${esc(lab)}</span>`;
        } else {
          const hit = p.ncm ? reformaNcm.redutorPorNcm(p.ncm) : null;
          const lab = reformaNcm.rotuloRedutorNcm(hit);
          const cls = lab === 'Zero' ? 'zero' : lab === '−60%' ? 'r60' : 'cheia';
          badge = ` <span class="ncm-redutor ncm-redutor--${cls}">${esc(lab)}</span>`;
        }
        return `<li><span class="det-em-i">${i + 1}.</span> ${cfopTxt}${cod}${nome} — <b>${fBRL2(p.valor)}</b> <span class="det-em-pct">(${fPct(p.pct)})</span>${badge}</li>`;
      }).join('');
      const extras = e.outrosQtd > 0
        ? `<li class="det-em-outros">+ ${e.outrosQtd} outros — ${fBRL2(e.outrosValor || 0)}</li>`
        : '';
      const qtdTxt = itensQtd === 1
        ? '1 item distinto'
        : `${itensQtd} itens distintos`;
      const listando = top.length < itensQtd
        ? ` · listando ${top.length}`
        : '';
      linhas.push(`<tr class="ativ-com-fat${e.naoResolvido ? ' ativ-audit' : ''}">
        <td class="det-em-cnae">
          <div class="det-em-tipo">${esc(tipoNota)}</div>
          <b>${esc(rotulo)}</b>
          ${fraseHtml}
          <div class="cnae-desc">${fBRL2(e.valor)} · ${fPct(e.pct)} da emissão ${esc(tipoNota)}</div>
          <div class="det-em-qtd">${esc(qtdTxt)}${esc(listando)}</div>
        </td>
        <td><ol class="det-em-ol">${lista}${extras}</ol></td>
      </tr>`);
    }
  };

  pushLinhas(d.atividadesEmissaoServico, 'NFS-e');
  pushLinhas(d.atividadesEmissaoComercio, 'NF-e/NFC-e/SAT');

 // O que a nota moveu mas não é receita bruta (baixa de estoque, remessa, transferência…)
  const nr = d.atividadesEmissaoComercio?.naoReceita;
  if (nr && nr.itens > 0 && nr.porCfop?.length) {
    const itensNr = nr.porCfop.slice(0, 20).map((c, i) => (
      `<li><span class="det-em-i">${i + 1}.</span> <span class="det-em-cfop">CFOP ${esc(c.cfop)}</span> ${esc(String(c.rotulo || '').replace(`${c.cfop} · `, '')) || '—'} — <b>${fBRL2(c.valor)}</b> <span class="det-em-pct">(${c.itens} ${c.itens === 1 ? 'item' : 'itens'})</span></li>`
    )).join('');
    linhas.push(`<tr class="det-em-fora">
      <td class="det-em-cnae">
        <div class="det-em-tipo">NF-e/NFC-e/SAT</div>
        <b>Fora do faturamento · CFOP não-receita</b>
        <div class="cnae-desc">${fBRL2(nr.valor)} · não entra na base do Simples</div>
        <div class="det-em-qtd">${nr.itens} ${nr.itens === 1 ? 'item' : 'itens'} em ${nr.porCfop.length} CFOP(s)</div>
      </td>
      <td><ol class="det-em-ol">${itensNr}</ol></td>
    </tr>`);
  }

  if (!linhas.length) return '';

  return `<div class="ativ-cnae det-emissao">
    <div class="comp-block__t">Detalhes de emissão</div>
    <div class="satable-wrap"><table class="satable satable--ativ satable--det-em">
      <thead><tr>
        <th>CNAE / bucket</th>
        <th>Itens por valor (NCM ou código · produto · Redutor)</th>
      </tr></thead>
      <tbody>${linhas.join('')}</tbody>
    </table></div>
  </div>`;
}

/**
 * Comércio sozinho (testes / compat). No PDF unificado vem via `atividadesCnaeTabelaHtml`.
 */
function emissaoComercioTabelaHtml(d) {
  const em = d.atividadesEmissaoComercio;
  if (!em || !em.porCnae?.length || !(em.valorTotal > 0)) return '';
  // Delega ao unificado com cadastro vazio + só mercadoria
  return atividadesCnaeTabelaHtml({
    atividadesCnae: d.atividadesCnae || [],
    atividadesEmissaoComercio: em,
    anexosCadastro: d.anexosCadastro || d.anexosEfetivos || [],
  });
}

function enquadramentoSec(d) {
  const e = d.enquadramento;
  if (!e) return '';
  const tabelaAtiv = atividadesCnaeTabelaHtml(d);
  const tabelaDet = detalhesEmissaoTabelaHtml(d);
  if (e.desfecho === 'regime_especifico_nao_simulavel') {
    const isImovel = String(e.perfilId || '').startsWith('imovel_') || e.perfilId === 'bens_imoveis_art251';
    const redutorImovel = (e.reducaoPct > 0 || Number(e.fatorAliquota) < 1)
      ? (Number(e.fatorAliquota) === 0.3
        ? 'Redutor desta operação: <b>−70%</b> sobre a alíquota de referência (art. 261 § único — locação/cessão/arrendamento).'
        : (e.reducaoPct > 0
          ? `Redutor desta operação: <b>−${e.reducaoPct}%</b> sobre a alíquota de referência (art. 261).`
          : ''))
      : (e.perfilId === 'bens_imoveis_art251'
        ? 'Confirmar a operação no CNAE de 7 dígitos: venda/incorporação (−50%), locação própria (−70%), corretagem ou administração (−50%).'
        : '');
    const aliqTxt = e.aliquotaEfetiva?.total != null
      ? `${fPct(e.aliquotaReferencia?.total)} → <b>${fPct(e.aliquotaEfetiva.total)}</b> após o redutor setorial`
      : '';
    const listaImovel = isImovel
      ? `<div class="enq-list">
          <div class="enq-item"><span>Operação</span><div>${esc(e.perfilNome)}</div></div>
          <div class="enq-item"><span>CNAE</span><div>${esc(e.cnaeUsado || d.cnae || '—')}</div></div>
          <div class="enq-item"><span>Base legal</span><div>${esc(e.artigosLabel)}</div></div>
          ${redutorImovel ? `<div class="enq-item"><span>Redutor</span><div>${redutorImovel}</div></div>` : ''}
          ${aliqTxt ? `<div class="enq-item"><span>Alíquota estimada</span><div>${aliqTxt}</div></div>` : ''}
        </div>
        <p class="txt">Regime próprio de bens imóveis — <b>não</b> entra na comparação Simples normal × híbrido. A base (ajuste art. 257 / social art. 259) não é calculada aqui.</p>`
      : `<p class="txt"><b>${esc(e.perfilNome)}</b> (${esc(e.artigosLabel)}). Esta atividade tem regras próprias na reforma e <b>não entra</b> na comparação Simples normal × híbrido desta análise. O contador analisa o caso à parte.</p>
        <div class="enq-list">
          <div class="enq-item"><span>CNAE</span><div>${esc(e.cnaeUsado || d.cnae || '—')}</div></div>
          <div class="enq-item"><span>Base legal</span><div>${esc(e.artigosLabel)}</div></div>
        </div>`;
    return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Base legal / enquadramento da atividade</h2></div>
      ${blocoCondicoesHtml(d)}
      ${listaImovel}
      ${tabelaAtiv}
      ${tabelaDet}
    </div>`;
  }
  // Uma atividade com receita → 1 bloco. Várias → bloco completo de cada uma (tese + lista),
  // maior receita primeiro. Não misturar CNAEs no mesmo enq-list da âncora.
  const ramos = atividadesComReceitaParaEnq(d);
  const blocos = (ramos.length ? ramos : [e]).map((ramo) => blocoEnqAtividadeHtml(ramo, d)).join('');
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Base legal / enquadramento da atividade</h2></div>
    ${blocoCondicoesHtml(d)}
    ${blocos}
    ${tabelaAtiv}
    ${tabelaDet}
  </div>`;
}

/**
 * Atividades ativas com receita real (maior receita primeiro).
 * @returns {object[]}
 */
function atividadesComReceitaParaEnq(d) {
  const ativos = (d.atividadesCnae || []).filter((a) => {
    if (!a || a.status !== 'ativo') return false;
    if (a.desfecho === 'nao_mapeado' || a.desfecho === 'regime_especifico_nao_simulavel') return false;
    return (Number(a.receitaEmissao) || 0) > 0;
  });
  return [...ativos].sort(
    (a, b) => (Number(b.receitaEmissao) || 0) - (Number(a.receitaEmissao) || 0),
  );
}

/**
 * Bloco completo de um ramo (tese + Atividade/CNAE/Base legal/Enquadramento/Alíquota).
 * Replica o layout da âncora para cada atividade com receita.
 */
function blocoEnqAtividadeHtml(e, d) {
  if (!e) return '';
  const aliq = e.aliquotaEfetiva || {};
  const ref = e.aliquotaReferencia || { total: 26.5 };
  let ajusteCliente;
  if (e.fatorAliquota === 0) {
    ajusteCliente = e.efeitoCredito === 'isencao'
      ? 'Isenção nesta operação (a lei anula créditos anteriores do vendedor)'
      : 'Alíquota zero nesta operação (o vendedor mantém créditos anteriores)';
  } else if (e.reducaoPct > 0) {
    ajusteCliente = `Atividade com redução de <b>${e.reducaoPct}%</b> sobre a alíquota de referência (redutor setorial da LC 214)`;
  } else {
    ajusteCliente = 'Sem redutor setorial nesta atividade — alíquota de referência cheia.';
  }
  const creditoCliente = !e.creditoAdquirente
    ? 'Nesta atividade, a lei <b>não deixa o seu cliente aproveitar crédito</b> de IBS/CBS na compra.'
    : e.efeitoCredito === 'isencao' || e.efeitoCredito === 'aliquota_zero'
      ? 'Nesta operação o cliente <b>não se credita</b> (regra especial).'
      : 'Na regra geral, o cliente empresa <b>pode aproveitar crédito</b> se você optar pelo híbrido.';
  const confAnexo = e.confirmacaoAnexo
    ? `<div class="leg">Pode ser necessário confirmar o item da operação (${esc(e.confirmacaoAnexo)}) — o CNAE indica o enquadramento mais provável.</div>`
    : '';
  const aliqEfetivaTxt = aliq.total != null ? fPct(aliq.total) : '—';
  const cnae = e.cnaeUsado || e.cnae || d.cnae || '—';
  const itens = [
    ['Atividade', esc(e.perfilNome || '—')],
    ['CNAE', esc(String(cnae))],
    ['Base legal', esc(e.artigosLabel || '—')],
    ['Enquadramento', ajusteCliente],
  ];
  if (d.regime === 'simples') {
    itens.push(['Simples Nacional', 'LC 123 arts. 13 e 18 (redação LC 214/2025 e LC 227/2026)']);
  }
  itens.push(['Alíquota estimada', `${fPct(ref.total)} → ${aliqEfetivaTxt} após o ajuste setorial`]);
  const resumo = String(e.resumoTecnico || '').trim();
  const resumoJaFalaCredito = /credit|adquirente/i.test(resumo);
  const teseTxt = resumo
    ? (resumoJaFalaCredito ? esc(resumo) : `${esc(resumo)} ${creditoCliente}`)
    : creditoCliente;
  const teseExtra = e.exclusoes
    ? `<p class="enq-tese__txt enq-tese__txt--extra"><b>Atenção:</b> ${esc(e.exclusoes)}</p>`
    : '';
  return `<div class="enq-ramo">
    <div class="enq-tese">
      <div class="enq-tese__k">O que a lei faz neste ramo</div>
      <p class="enq-tese__txt">${teseTxt}</p>
      ${teseExtra}
    </div>
    <div class="enq-list">
      ${itens.map(([k, v]) => `<div class="enq-item"><span>${esc(k)}</span><div>${v}</div></div>`).join('')}
    </div>
    ${confAnexo}
  </div>`;
}

/**
 * Bloco "Condições para usar o redutor" (absorve o card do art. 127).
 * Só informa; nunca altera cálculo.
 */
function blocoCondicoesHtml(d) {
  const res = reformaEnq.resolverCondicoesRedutor(d);
  if (!res) return '';
  const lis = res.itens.map((it) => {
    const mark = it.flagged ? ' <span class="enq-cond-flag">atenção</span>' : '';
    let extra = '';
    if (it.flagged && res.art127Mista) {
      const m = res.art127Mista;
      const ativProf = esc(m.ativProf || 'profissão art. 127');
      const ativDiversa = esc(m.ativDiversa || 'outra atividade');
      extra = `<div class="enq-cond-detalhe">Receita detectada em mais de uma atividade:
        serviço profissional (${ativProf}) — ${fBRL(m.rProf)} · ${ativDiversa} — ${fBRL(m.rDiversa)}.
        <b>Provavelmente</b> o −30% não se aplica neste CNPJ. Saída típica: segregação em "CNPJ técnico".</div>`;
    }
    return `<li class="${it.flagged ? 'enq-cond-li--flag' : ''}">${esc(it.texto)}${mark}${extra}</li>`;
  }).join('');
  const nota = res.notaExtra
    ? `<p class="enq-art127-aviso__txt">${esc(res.notaExtra)}</p>`
    : '';
  const rodape = res.rodapeCalculo
    ? `<p class="enq-art127-aviso__foot">${esc(res.rodapeCalculo)}</p>`
    : '';
  return `<div class="enq-art127-aviso enq-condicoes" role="note">
    <div class="enq-art127-aviso__k">${esc(res.titulo)}</div>
    <p class="enq-art127-aviso__txt">Condições da lei — confirmar no contrato social / item do anexo. O motor não lê esses documentos.</p>
    <ul class="enq-art127-aviso__ul enq-cond-ul">${lis}</ul>
    ${nota}
    ${rodape}
  </div>`;
}

function leadHtml() {
  return `<p class="lead"><b>O Brasil está vivendo a maior mudança tributária em 60 anos.</b> O nosso escritório está investindo em tecnologia para que você atravesse esse momento com mais informação, mais números e mais clareza — <b>muito mais valor, pelo mesmo preço da sua contabilidade de hoje.</b></p>`;
}

/** Apresentação da empresa (abertura do relatório). */
function apresentacaoSec(d) {
  const enq = d.enquadramento || {};
  const setorialSemCredito = enq.creditoAdquirente === false || enq.hibridoCompetitivo === false;
  let clientesTxt = '—';
  if (setorialSemCredito) {
 // Capa curta — detalhe na Base legal (não repetir lista de artigos)
    clientesTxt = 'Crédito do cliente: <b>vedado no ramo</b> (ver Base legal)';
  } else if (d.percCredita != null) {
    clientesTxt = `~${d.percCredita}% da receita para quem provavelmente credita · ~${Math.max(0, 100 - d.percCredita)}% sem crédito típico`;
  } else if (d.percB2B != null) {
    clientesTxt = `~${d.percB2B}% PJ · ~${Math.max(0, 100 - d.percB2B)}% consumidor final`;
  }
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Sua empresa</h2></div>
    <div class="apres">
      <div><span>Razão social</span><b>${esc(d.empresa.razao)}</b></div>
      <div><span>CNPJ</span><b>${d.empresa.cnpj}</b></div>
      <div><span>Regime</span><b>${esc(d.regimeLabel)}</b></div>
      ${d.atividade ? `<div class="wide"><span>Atividade</span><b>${esc(d.atividade)}</b></div>` : ''}
      <div><span>Município</span><b>${esc(d.empresa.municipio)}${d.empresa.uf ? '/' + esc(d.empresa.uf) : ''}</b></div>
      <div><span>Faturamento 12 meses</span><b>${fBRL2(d.faturamento12m)}</b></div>
      <div><span>Clientes</span><b>${clientesTxt}</b></div>
    </div></div>`;
}

/** Soma partilhas de DAS (várias fatias → total da guia). */
function somarComp(comps) {
  const keys = ['irpj', 'csll', 'cofins', 'pis', 'cpp', 'icms', 'iss', 'ipi', 'total'];
  const out = Object.create(null);
  for (const k of keys) out[k] = 0;
  for (const c of comps || []) {
    for (const k of keys) out[k] = reformaReceita.round2(out[k] + (Number(c?.[k]) || 0));
  }
  return out;
}

function somarDecomp(decomps) {
  const out = { viraCbs: 0, viraIbs: 0, permanece: 0, ipi: 0, consumoPct: null, ficaPct: null };
  for (const d of decomps || []) {
    out.viraCbs = reformaReceita.round2(out.viraCbs + (Number(d?.viraCbs) || 0));
    out.viraIbs = reformaReceita.round2(out.viraIbs + (Number(d?.viraIbs) || 0));
    out.permanece = reformaReceita.round2(out.permanece + (Number(d?.permanece) || 0));
    out.ipi = reformaReceita.round2(out.ipi + (Number(d?.ipi) || 0));
  }
  if (decomps?.[0]) {
    out.consumoPct = decomps[0].consumoPct;
    out.ficaPct = decomps[0].ficaPct;
  }
  return out;
}

/** Chip de base mensal — valor com centavos (alinha card × tabela). */
function fatChipHtml({ titulo, mesLabel, valor }) {
  return `<div class="fat-chip"><span>${esc(titulo)}</span><b>${esc(mesLabel)} · ${fBRL2(valor)}</b></div>`;
}

function fatChipsHtml(bases, notasSemFat) {
  const chips = [];
  for (const b of bases || []) {
    const tipo = b.tipoLabel || (b.familia === 'comercio' ? 'Comércio' : 'Serviço');
    const titulo = b.anexosLabel ? `${tipo} · ${b.anexosLabel}` : tipo;
    chips.push(fatChipHtml({ titulo, mesLabel: b.label || '—', valor: b.valor }));
  }
  for (const t of notasSemFat || []) {
    chips.push(
      `<div class="fat-chip fat-chip--warn"><span>Sem faturamento</span><b>${esc(t)} · últimos 12 meses</b></div>`
    );
  }
  if (!chips.length) return '';
  return `<div class="fat-chips">${chips.join('')}</div>`;
}

/** Resolve base(s) de `basesMesAnexo` para um anexo ou rótulo combinado (II+III). */
function basesChipParaAnexo(d, anexoRaw) {
  const bases = d.basesMesAnexo || [];
  if (!bases.length) return [];
  const raw = String(anexoRaw || '').toUpperCase().replace(/\s+/g, '');
  const parts = raw.includes('+')
    ? raw.split('+').map((p) => p.replace(/[^IV]/g, '')).filter(Boolean)
    : [raw.replace(/[^IV]/g, '')].filter(Boolean);

  const out = [];
  const seen = new Set();
  for (const an of parts) {
    let b = null;
    if (['III', 'IV', 'V'].includes(an)) {
      b = bases.find((x) => x.familia === 'servico');
    } else if (an === 'I' || an === 'II') {
      b = bases.find((x) => x.familia === 'comercio');
    }
    if (!b) continue;
    const key = `${b.familia}:${b.competencia}:${b.valor}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      titulo: an || (b.familia === 'comercio' ? 'Comércio' : 'Serviço'),
      mesLabel: b.label || '—',
      valor: Number(b.valor) || 0,
    });
  }
  return out;
}

/** Rótulo do Anexo no título (sempre que houver —). */
function rotuloAnexoTitulo(d, override = null) {
  if (override?.anexo != null && String(override.anexo).trim()) {
    return String(override.anexo).trim();
  }
  if (override?.anexosLabel != null && String(override.anexosLabel).trim()) {
    return String(override.anexosLabel).trim();
  }
  if (d?.anexo != null && String(d.anexo).trim()) return String(d.anexo).trim();
  if (Array.isArray(d?.anexos) && d.anexos.length) {
    return d.anexos.length === 1 ? String(d.anexos[0]) : d.anexos.join('+');
  }
  if (d?.detalheAnexos?.length === 1 && d.detalheAnexos[0].anexo) {
    return String(d.detalheAnexos[0].anexo);
  }
  return '';
}

/** Mês(es) da base no título — sem card entre título e tabela. */
function sufixoMesTitulo(d, anexoRaw, override) {
  if (override && Object.prototype.hasOwnProperty.call(override, 'mesTitulo')) {
    const m = override.mesTitulo;
    return m ? ` · ${esc(String(m))}` : '';
  }
  const list = anexoRaw
    ? basesChipParaAnexo(d, anexoRaw)
    : (d.basesMesAnexo || []).map((b) => ({
      titulo: b.anexosLabel || (b.familia === 'comercio' ? 'Comércio' : 'Serviço'),
      mesLabel: b.label || '—',
    }));
  if (!list.length) return '';
  if (list.length === 1) return ` · ${esc(list[0].mesLabel)}`;
  return ' · ' + list.map((x) => `${esc(x.titulo)} ${esc(x.mesLabel)}`).join(' · ');
}

/** Valor no título = faturamento da fatia (não o DAS). */
function receitaTituloFatia(d, override) {
  if (override?.receita != null && Number.isFinite(Number(override.receita))) {
    return Number(override.receita) || 0;
  }
  if (override?.receitaTotal != null && Number.isFinite(Number(override.receitaTotal))) {
    return Number(override.receitaTotal) || 0;
  }
  const anexoRaw = override?.anexo;
  if (anexoRaw && d.detalheAnexos?.length) {
    const raw = String(anexoRaw).toUpperCase().replace(/\s+/g, '');
    if (raw.includes('+')) {
      const parts = raw.split('+').map((p) => p.replace(/[^IV]/g, '')).filter(Boolean);
      const sum = parts.reduce((s, an) => {
        const hit = d.detalheAnexos.find((x) => String(x.anexo) === an);
        return s + (hit ? Number(hit.receita) || 0 : 0);
      }, 0);
      if (sum > 0) return sum;
      const chips = basesChipParaAnexo(d, anexoRaw);
      if (chips.length) return chips.reduce((s, c) => s + (Number(c.valor) || 0), 0);
    } else {
      const hit = d.detalheAnexos.find((x) => String(x.anexo) === raw.replace(/[^IV]/g, ''));
      if (hit) return Number(hit.receita) || 0;
    }
  }
  if (d.detalheAnexos?.length === 1) return Number(d.detalheAnexos[0].receita) || 0;
  const chips = (d.basesMesAnexo || []);
  if (chips.length) return chips.reduce((s, b) => s + (Number(b.valor) || 0), 0);
  return Number(d.faturamentoMes) || 0;
}

/** Composição por tributo — tabela limpa (sem card em volta). */
function composicaoHtml(d, override = null) {
  const c = override?.comp || d.comp;
  if (!c) return '<p class="txt">Apuração ainda não registrada para o período.</p>';
 // Centavos — mesma casa da tabela de fatias (evita card 2.066 × tabela 2.065,51)
  const f = fBRL2;
  const cells = d.regime === 'simples'
    ? [
      ['IRPJ', c.irpj, 0], ['CSLL', c.csll, 0], ['COFINS', c.cofins, 1], ['PIS', c.pis, 1],
      ['INSS/CPP', c.cpp, 0], ['ICMS', c.icms, 1], ['ISS', c.iss, 1],
      ...(Number(c.ipi) > 0 ? [['IPI', c.ipi, 0]] : []),
    ]
    : [['PIS', c.pis, 1], ['COFINS', c.cofins, 1], ['ISS', c.iss, 1], ['IRPJ', c.irpj, 0], ['CSLL', c.csll, 0]];
  const visiveis = cells.filter(([, v]) => v > 0 || d.regime === 'simples');
  const ths = visiveis.map(([lbl]) => `<th>${esc(lbl)}</th>`).join('') + '<th class="tot">TOTAL</th>';
  const tds = visiveis.map(([, val, gold]) => `<td class="${gold ? 'rf' : ''}">${f(val)}</td>`).join('')
    + `<td class="tot">${f(c.total)}</td>`;
  const anexoOverride = override?.anexo;
  const tituloCustom = override?.titulo;
  const mesSuf = sufixoMesTitulo(d, anexoOverride, override);
  const receitaFatia = receitaTituloFatia(d, override);
  const anexoTit = rotuloAnexoTitulo(d, override);
 // Sempre Anexo + fat + mês (quando disponíveis)
  const tituloBase = tituloCustom
    || (d.regime === 'simples'
      ? `Composição do DAS${anexoTit ? ` — Anexo ${esc(anexoTit)}` : ''} · ${f(receitaFatia)}`
      : `Sua apuração${anexoTit ? ` — Anexo ${esc(anexoTit)}` : (d.competencia ? ' — ' + d.competencia : '')} · ${f(receitaFatia)}`);
  const titulo = `${tituloBase}${mesSuf}`;
  const showLeg = override?.showLeg !== false && !override?.omitLeg;
  const legIss = (anexoOverride || d.anexo) === 'III'
    ? ' Anexo III: ISS limitado a 5% da receita.'
    : '';
  return `<div class="comp-block">
    <div class="comp-block__t">${titulo}</div>
    <div class="comp-table">
      <table class="satable satable--comp">
        <thead><tr>${ths}</tr></thead>
        <tbody><tr>${tds}</tr></tbody>
      </table>
    </div>
    ${showLeg ? `<div class="leg">Destaque (cor da marca) = vira IBS/CBS. IRPJ/CSLL/CPP ficam.${Number(c.ipi) > 0 ? ' IPI permanece.' : ''}${legIss}</div>` : ''}
  </div>`;
}

/** Simulação IBS/CBS — tabela ano a ano (valores mensais). Multi-cenário: colunas duplas de normal (e híbrido). */
function simulacaoSec(d) {
  if (d.enquadramento?.desfecho === 'regime_especifico_nao_simulavel' || d.enquadramento?.simulavel === false) {
    return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Simulação — normal × híbrido</h2></div>
      <div class="alerta"><div class="at">Não aplicável neste enquadramento</div>
        <p>Regime específico da LC 214 — a tabela normal×híbrido com fator de alíquota <b>não se aplica</b>. Use a seção de base legal e encaminhe para análise manual.</p>
      </div></div>`;
  }
 // N tabelas (1 por fator) + total — formato igual ao habitual
  if (d.simPorFatorMes?.tabelas?.length >= 2) {
    return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Simulação — normal × híbrido por redutor LC 214</h2></div>
      ${tabelasPorFatorMesHtml(d.simPorFatorMes)}
      <div class="leg">Valores <b>por mês</b>. Híbrido = CBS/IBS + sobra (IRPJ/CSLL/CPP + ISS/ICMS na transição). Alíquotas estimativa.</div>
    </div>`;
  }
  const multiTotais = d.simTotaisCenario?.length > 0;
  const multi = !multiTotais && d.multiCenario && d.cenariosPdf?.length > 1;
 // Colunas por fator só se NÃO houver multi-anexo DAS (prioridade anexos)
  const multiFator = !multiTotais && !multi && (d.cenariosFatorHibrido?.length >= 2);
  const titulo = multiTotais
    ? `Simulação — normal × híbrido (totais por cenário: ${d.simTotaisCenario.map((t) => t.anexosLabel).join(' · ')})`
    : multi
      ? `Simulação — normal × híbrido por anexo (${d.cenariosPdf.map((c) => c.anexo).join(' e ')})`
      : multiFator
        ? `Simulação — normal × híbrido por atividade (${d.cenariosFatorHibrido.map((c) => c.perfilNome || c.perfilId).join(' · ')})`
        : 'Simulação — normal × híbrido (valores por mês)';
  const tabela = (multiTotais || multi)
    ? tabelaAnosMultiCenarioHtml(d)
    : multiFator
      ? tabelaAnosFatoresHtml(d)
      : tabelaAnosMensalHtml(d);
  const legExtra = multiTotais
    ? ' Totais = soma das fatias.'
    : multi
      ? ' Mesma recomendação; muda o R$ do normal.'
      : multiFator
        ? ' Cada híbrido = se a operação for dessa atividade.'
        : '';
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>${titulo}</h2></div>
    ${tabela}
    <div class="leg">Valores <b>por mês</b>. Normal = DAS · Híbrido = CBS/IBS + sobra (IRPJ/CSLL/CPP + ISS/ICMS na transição). Alíquotas estimativa.${legExtra}</div>
  </div>`;
}

/** Uma tabela Ano×Normal×Híbrido (mesmo layout de `tabelaAnosMensalHtml`). */
function tabelaAnosDeSimHtml(anos, aliquotaEfetiva, { isTotal } = {}) {
  if (!anos?.length) return '';
  const dasAliq = aliquotaEfetiva != null ? fPct(aliquotaEfetiva) : '—';
  const rows = anos.map((a) => {
    const normalMes = dinheiroMes(a.custoNormal);
    const absMes = dinheiroMes(a.custoHibridoAbsorve);
    const cur = a.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
      ${cellValorAliq(normalMes, `DAS ${dasAliq}`)}
      ${cellValorAliq(absMes, aliqHibridoHtml(a), optsCelulaHibrido(a))}
    </tr>`;
  }).join('');
  const wrapCls = isTotal ? 'satable-wrap satable-wrap--total' : 'satable-wrap';
  return `<div class="${wrapCls}"><table class="satable satable--sim">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Híbrido — empresa paga</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/**
 * Junta packs POR REDUTOR de vários cenários de serviço (III×V).
 * Tabelas por fator+anexo sem duplicar comércio; totais = um por cenário; `total` = âncora (1º).
 */
function fundirPacksPorFatorCenario(packs) {
  const list = (packs || []).filter((p) => p && p.tabelas?.length >= 2 && p.total);
  if (!list.length) return null;
  if (list.length === 1) return list[0];
  const seen = new Set();
  const tabelas = [];
  for (const p of list) {
    for (const t of p.tabelas || []) {
      const k = `${Number(t.fatorAliquota)}|${String(t.anexosLabel || '')}`;
      if (seen.has(k)) continue;
      seen.add(k);
      tabelas.push(t);
    }
  }
  tabelas.sort((a, b) => {
    const df = Number(b.fatorAliquota) - Number(a.fatorAliquota);
    if (df !== 0) return df;
    const ord = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
    const aa = String(a.anexosLabel || '').split('+')[0];
    const bb = String(b.anexosLabel || '').split('+')[0];
    return (ord[aa] || 9) - (ord[bb] || 9);
  });
  if (tabelas.length < 2) return list[0];
  const totais = list.map((p) => p.total).filter(Boolean);
  return {
    tabelas,
    total: totais[0],
    totais,
  };
}

/** N blocos (1 por fator/anexo) + totais por cenário; mesmo formato Ano×Normal×Híbrido. */
function tabelasPorFatorMesHtml(simPorFatorMes) {
  const tabs = simPorFatorMes?.tabelas || [];
  if (tabs.length < 2) return '';
  const blocks = tabs.map((t) => `<div class="sim-fator-block">
    <div class="comp-block__t">${esc(t.titulo)}</div>
    ${tabelaAnosDeSimHtml(t.anos, t.aliquotaEfetiva)}
  </div>`).join('');
  const totais = (simPorFatorMes.totais?.length
    ? simPorFatorMes.totais
    : (simPorFatorMes.total ? [simPorFatorMes.total] : []));
  const totHtml = totais.map((tot) => `<div class="sim-fator-block sim-fator-block--total">
      <div class="comp-block__t">${esc(tot.titulo)}</div>
      ${tabelaAnosDeSimHtml(tot.anos, tot.aliquotaEfetiva, { isTotal: true })}
    </div>`).join('');
  return `${blocks}${totHtml}`;
}

/**
 * Por que o híbrido sobe — texto curto (cronograma na própria tabela).
 */
function porqueSobeSec(d) {
  if (d.enquadramento?.desfecho === 'regime_especifico_nao_simulavel' || d.enquadramento?.simulavel === false) {
    return '';
  }
  return `<div class="sec sec-keep"><div class="sec-h"><div class="bar"></div><h2>Por que os valores sobem ano a ano?</h2></div>
    <div class="leg">CBS entra em <b>2027</b> (plena, com −0,1 p.p. até 2028). IBS sobe de 2029 a 2033. No <b>Simples normal</b> a reforma não altera a alíquota do DAS — só o faturamento do mês.</div>
  </div>`;
}

/**
 * Célula: alíquota à ESQUERDA do R$ (mesma linha).
 * Ex.: DAS 6% R$ 233 · CBS 3,52% · IBS 1,42% (=4,94%) R$ 287
 * opts.valorHtml — HTML do valor (ex. comparação com|sem crédito).
 */
function cellValorAliq(valorMes, aliqHtml, opts = {}) {
  if (valorMes == null && !opts.valorHtml) {
    return '<td class="cell-aliq-val"><span class="val">—</span></td>';
  }
  const aliq = aliqHtml
    ? `<span class="aliq">${aliqHtml}</span>`
    : '';
  const val = opts.valorHtml != null ? opts.valorHtml : fBRL(valorMes);
  return `<td class="cell-aliq-val">${aliq}<span class="val">${val}</span></td>`;
}

/**
 * Comparação visual na simulação com crédito:
 * R$ com | sem créd. R$ sem (−X%)
 */
function htmlComparacaoCredito(custoComAnual, custoSemAnual) {
  const comMes = dinheiroMes(custoComAnual);
  const semMes = dinheiroMes(custoSemAnual);
  if (comMes == null) return '—';
  if (semMes == null || custoSemAnual == null) return fBRL(comMes);
  const sem = Number(custoSemAnual) || 0;
  const com = Number(custoComAnual) || 0;
  let redTxt = ' (0%)';
  let clsCom = 'sim-cred--igual';
  let clsSem = 'sim-cred--igual';
  if (sem > 0) {
    const red = reformaReceita.round2(((sem - com) / sem) * 100);
    if (red > 0.005) {
      redTxt = ` (−${fPct(red)})`;
      clsCom = 'sim-cred--menor';
      clsSem = 'sim-cred--maior';
    } else if (red < -0.005) {
      redTxt = ` (+${fPct(Math.abs(red))})`;
      clsCom = 'sim-cred--maior';
      clsSem = 'sim-cred--menor';
    }
  } else if (com < sem) {
    clsCom = 'sim-cred--menor';
    clsSem = 'sim-cred--maior';
  } else if (com > sem) {
    clsCom = 'sim-cred--maior';
    clsSem = 'sim-cred--menor';
  }
  return `<span class="sim-com-cred ${clsCom}">${fBRL(comMes)}</span>`
    + ` <span class="sim-sep">|</span> `
    + `<span class="sim-sem-cred ${clsSem}">sem créd. ${fBRL(semMes)}${redTxt}</span>`;
}

function optsCelulaHibrido(row) {
  if (!row) return {};
  const com = row.custoHibridoAbsorve;
  const sem = row.custoHibridoSemCredito;
  if (com == null || sem == null) return {};
  return {
    valorHtml: htmlComparacaoCredito(com, sem),
  };
}

/**
 * Célula híbrido: CBS · IBS (=IVA) + sobra (IRPJ/CSLL/CPP + ISS/ICMS na transição + IPI se houver).
 * A % CBS/IBS é igual entre anexos; a sobra muda — por isso o R$ muda.
 */
function aliqHibridoHtml(row) {
  if (!row || !row.hibridoDisponivel) return '';
  const cbs = row.cbsRatePct != null ? fPct(row.cbsRatePct) : null;
  const ibs = row.ibsRatePct != null ? fPct(row.ibsRatePct) : null;
  const tot = row.ibsCbsRatePct != null ? fPct(row.ibsCbsRatePct) : null;
  let base = '';
  if (cbs != null && ibs != null) {
    base = `CBS ${cbs} · IBS ${ibs} <span class="aliq-tot">(=${tot})</span>`;
  } else if (tot) {
    base = tot;
  }
  if (!base) return '';
  if (row.dasSobraRatePct != null) {
    const soma = (row.ibsCbsRatePct != null)
      ? fPct(Math.round((Number(row.ibsCbsRatePct) + Number(row.dasSobraRatePct)) * 100) / 100)
      : null;
    const somaHtml = soma != null ? ` <span class="aliq-tot">(=${soma})</span>` : '';
    return `${base}${reformaSim.htmlSobraDetalhe(row)}${somaHtml}`;
  }
  return base;
}

/** Tabela 2026→2033 — alíquota à esquerda do R$. */
function tabelaAnosMensalHtml(d) {
  const anos = d.sim?.anos || d.simCompleta?.anos || [];
  if (!anos.length) return '';
  const dasAliq = d.aliquotaEfetiva != null ? fPct(d.aliquotaEfetiva) : '—';
  const rows = anos.map((a) => {
    const normalMes = dinheiroMes(a.custoNormal);
    const absMes = dinheiroMes(a.custoHibridoAbsorve);
    const cur = a.ano === 2033 ? ' cur' : '';
    return `<tr class="${cur}">
      <td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>
      ${cellValorAliq(normalMes, `DAS ${dasAliq}`)}
      ${cellValorAliq(absMes, aliqHibridoHtml(a), optsCelulaHibrido(a))}
    </tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      <th>Híbrido — empresa paga</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/** 1 coluna Normal + N colunas Híbrido — {perfil} (fatores distintos com receita). */
function tabelaAnosFatoresHtml(d) {
  const cens = d.cenariosFatorHibrido || [];
  if (cens.length < 2) return tabelaAnosMensalHtml(d);
  const anosRef = cens[0].anos || [];
  if (!anosRef.length) return tabelaAnosMensalHtml(d);
  const dasAliq = d.aliquotaEfetiva != null ? fPct(d.aliquotaEfetiva) : '—';
  const headH = cens.map((c) => {
    const nome = c.perfilNome || c.perfilId || 'perfil';
    const red = c.reducaoPct > 0 ? ` (−${c.reducaoPct}%)` : '';
    return `<th>Híbrido — ${esc(nome)}${esc(red)}</th>`;
  }).join('');
  const rows = anosRef.map((a, idx) => {
    const cur = a.ano === 2033 ? ' cur' : '';
    // Normal é igual em todos os fatores (mesmo DAS) — usa 1ª simulação
    const row0 = (cens[0].anos || [])[idx];
    const normalMes = dinheiroMes(row0?.custoNormal);
    const cellsH = cens.map((c) => {
      const row = (c.anos || [])[idx];
      const v = dinheiroMes(row?.custoHibridoAbsorve);
      return cellValorAliq(v, aliqHibridoHtml(row), optsCelulaHibrido(row));
    }).join('');
    return `<tr class="${cur}"><td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>${cellValorAliq(normalMes, `DAS ${dasAliq}`)}${cellsH}</tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim satable--cenarios">
    <thead><tr>
      <th class="col-ano">Ano</th>
      <th>Simples normal</th>
      ${headH}
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>
  <div class="leg">Cada híbrido = se a operação for dessa atividade.</div>`;
}

/** Multi-cenário: Normal/Híbrido por anexo; alíquota à esquerda do R$. */
function tabelaAnosMultiCenarioHtml(d) {
 // Mistos → colunas de TOTAL (soma das fatias) por cenário de serviço
  if (d.simTotaisCenario?.length) {
    const totais = d.simTotaisCenario;
    const anosRef = totais[0].sim?.anos || totais[0].simCompleta?.anos || [];
    if (!anosRef.length) return tabelaAnosMensalHtml(d);
    const headN = totais.map((t) => `<th>Normal ${esc(t.anexosLabel)}</th>`).join('');
    const headH = totais.map((t) => `<th>Híbrido ${esc(t.anexosLabel)}</th>`).join('');
    const rows = anosRef.map((a, idx) => {
      const cur = a.ano === 2033 ? ' cur' : '';
      const cellsN = totais.map((t) => {
        const row = (t.sim?.anos || t.simCompleta?.anos || [])[idx];
        const v = dinheiroMes(row?.custoNormal);
        const aliqTxt = d.faturamentoMes > 0 && t.dasMesTotal != null
          ? fPct(Math.round((Number(t.dasMesTotal) / d.faturamentoMes) * 10000) / 100)
          : '—';
        return cellValorAliq(v, `DAS ${aliqTxt}`);
      }).join('');
      const cellsH = totais.map((t) => {
        const row = (t.sim?.anos || t.simCompleta?.anos || [])[idx];
        const v = dinheiroMes(row?.custoHibridoAbsorve);
        return cellValorAliq(v, aliqHibridoHtml(row), optsCelulaHibrido(row));
      }).join('');
      return `<tr class="${cur}"><td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>${cellsN}${cellsH}</tr>`;
    }).join('');
    return `<div class="satable-wrap"><table class="satable satable--sim satable--cenarios">
      <thead><tr>
        <th class="col-ano">Ano</th>${headN}${headH}
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  const cens = d.cenariosPdf || [];
  if (cens.length < 2) return tabelaAnosMensalHtml(d);
  const anosRef = cens[0].sim?.anos || [];
  if (!anosRef.length) return '';
  const headNorm = cens.map((c) => `<th>Normal An. ${esc(c.anexo)}</th>`).join('');
  const headHib = cens.map((c) => `<th>Híbrido An. ${esc(c.anexo)}</th>`).join('');
  const rows = anosRef.map((a, idx) => {
    const cur = a.ano === 2033 ? ' cur' : '';
    const cellsN = cens.map((c) => {
      const row = (c.sim?.anos || [])[idx];
      const v = dinheiroMes(row?.custoNormal);
      const aliq = c.aliquotaEfetiva != null ? fPct(c.aliquotaEfetiva) : '—';
      return cellValorAliq(v, `DAS ${aliq}`);
    }).join('');
    const cellsH = cens.map((c) => {
      const row = (c.sim?.anos || [])[idx];
      const v = dinheiroMes(row?.custoHibridoAbsorve);
      return cellValorAliq(v, aliqHibridoHtml(row), optsCelulaHibrido(row));
    }).join('');
    return `<tr class="${cur}"><td class="col-ano"><b>${a.ano}</b> <span class="fase">${esc(a.fase || '')}</span></td>${cellsN}${cellsH}</tr>`;
  }).join('');
  return `<div class="satable-wrap"><table class="satable satable--sim satable--cenarios">
    <thead><tr>
      <th class="col-ano">Ano</th>${headNorm}${headHib}
    </tr></thead>
    <tbody>${rows}</tbody>
  </table></div>`;
}

/** Veredito numérico normal × híbrido (2033) — só para texto da recomendação.
 * Fonte = a mesma da tabela do PDF: N fatores → total das fatias; senão sim única. */
function veredictoImposto(d) {
  function fromPleno(anos, label) {
    const pleno = (anos || []).find((a) => a.ano === 2033) || (anos || [])[anos.length - 1];
    if (!pleno || pleno.custoHibridoAbsorve == null || pleno.custoNormal == null) {
      return { tipo: 'indeterminado', normalMes: null, hibMes: null, label: null };
    }
    const normalMes = dinheiroMes(pleno.custoNormal);
    const hibMes = dinheiroMes(pleno.custoHibridoAbsorve);
    if (hibMes < normalMes) return { tipo: 'favoravel_hibrido', normalMes, hibMes, label };
    if (hibMes > reformaReceita.round2(normalMes * 1.05)) {
      return { tipo: 'desfavoravel_hibrido', normalMes, hibMes, label };
    }
    return { tipo: 'parecido', normalMes, hibMes, label };
  }

  // Mesma prioridade de `simulacaoSec`: N tabelas por redutor → total (não d.sim com 1 fator no mês cheio)
  if (d.simPorFatorMes?.tabelas?.length >= 2 && d.simPorFatorMes.total?.anos?.length) {
    const tot = d.simPorFatorMes.total;
    const label = tot.anexosLabel ? `total ${tot.anexosLabel}` : 'total por redutor';
    return fromPleno(tot.anos, label);
  }

 // Mistos (mercadoria real + cenário serviço) → comparar totais (soma das fatias)
  if (d.simTotaisCenario?.length) {
    const pref = d.anexo && d.simTotaisCenario.find((t) => t.anexoServico === d.anexo);
    const tot = pref || d.simTotaisCenario[0];
    const anos = tot.sim?.anos || tot.simCompleta?.anos || [];
    const label = tot.anexosLabel ? `cenário ${tot.anexosLabel}` : null;
    return fromPleno(anos, label);
  }

  return fromPleno(d.sim?.anos || d.simCompleta?.anos || [], null);
}

function prefixoArtigoCredito(artigos) {
  if (!Array.isArray(artigos) || !artigos.length) return '';
  const a = String(artigos[0] || '').trim();
  if (!a) return '';
  const low = a.toLowerCase();
  if (low.startsWith('art.') || low.startsWith('arts.') || low.startsWith('art ')) return `${a} · `;
  return `art. ${a} · `;
}

function markCreditoClienteHtml(t) {
 // Só o comprador (nunca mistura com vedação do ramo)
  const pref = prefixoArtigoCredito(t.artigosCredito);
  if (t.credita) {
    return `<span class="cred-ok">${pref}possível tomador</span>`;
  }
  if (t.statusCredito === 'incerto') {
    return `<span class="cred-warn">${pref || ''}incerto</span>`;
  }
  const motivo = String(t.motivoCredito || t.labelCredito || '').toLowerCase();
  if (t.docFmt === 'CPF' || /pessoa f[ií]sica|\bpf\b/.test(motivo)) {
    return `<span class="cred-no">não toma (PF)</span>`;
  }
  if (/imune|governo|p[uú]blic|munic[ií]p|estado|uni[aã]o|autarquia/.test(motivo)) {
    return `<span class="cred-no">não toma (órgão/imune)</span>`;
  }
  return `<span class="cred-no">${pref}não toma crédito</span>`;
}

function artigoRamoCreditoPref(artigosLabel) {
  // Último art. da lista do perfil (= regra do crédito ao adquirente: 276, 283…)
  const nums = String(artigosLabel || '').match(/\d+/g);
  if (!nums?.length) return '';
  return `art. ${nums[nums.length - 1]} · `;
}

function markCreditoRamoHtml(setorialSemCredito = false, artigosLabel = '') {
 // Mesmo formato da coluna do cliente (art. X · …)
  if (setorialSemCredito) {
    return `<span class="cred-no">${artigoRamoCreditoPref(artigosLabel)}vedado</span>`;
  }
  return `<span class="cred-ok">libera</span>`;
}

const LEG_TOMADORES = '<b>Do cliente</b> = comprador · <b>Do ramo</b> = se a atividade veda crédito ao adquirente.';
function legTomadoresSetorial() {
  return '<b>Do ramo = vedado</b> (art. no badge). <b>Do cliente</b> = tipo do comprador (mesmo LTDA não credita por causa do ramo).';
}

function tabelaTomadoresHtml(list, setorialSemCredito = false, artigosLabel = '') {
  if (!list?.length) return '';
  const rows = list.map((t, i) => `<tr>
    <td class="n">${i + 1}</td>
    <td class="nome">${esc(t.nome)}</td>
    <td>${esc(t.docFmt)}</td>
    <td class="r">${fBRL2(t.valor)}</td>
    <td class="r">${t.notas}</td>
    <td>${markCreditoClienteHtml(t)}</td>
    <td>${markCreditoRamoHtml(setorialSemCredito, artigosLabel)}</td>
  </tr>`).join('');
  return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
    <th class="n">#</th><th>Cliente</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Do cliente</th><th>Do ramo</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function painelTomadoresHtml(titulo, list, tom, setorialSemCredito = false, artigosLabel = '') {
  if (!list?.length) return '';
  return `<div class="reco-painel reco-painel--${tom}">
    <div class="reco-painel__h">${esc(titulo)}</div>
    ${tabelaTomadoresHtml(list, setorialSemCredito, artigosLabel)}
  </div>`;
}

function listaTopTomadoresHtml(top, opts = {}) {
  const setorialSemCredito = !!opts.setorialSemCredito;
  const artigosLabel = opts.artigosLabel || '';
  const leg = setorialSemCredito
    ? legTomadoresSetorial()
    : LEG_TOMADORES;
  const venda = Array.isArray(top) ? null : (top?.venda || []);
  const servico = Array.isArray(top) ? null : (top?.servico || []);
  const legado = Array.isArray(top) ? top : null;

  if (legado) {
    if (!legado.length) {
      return `<p class="txt">Não encontramos tomadores identificados nas notas para listar aqui.</p>`;
    }
    return `<div class="reco-clientes">
      <div class="reco-clientes__t">Principais clientes — top 10 por qtd de notas (janela RBT12)</div>
      ${painelTomadoresHtml('Clientes', legado, 'unico', setorialSemCredito, artigosLabel)}
      <div class="leg">${leg}</div>
    </div>`;
  }

  if (!venda.length && !servico.length) {
    return `<p class="txt">Não encontramos tomadores identificados nas notas (janela RBT12) para listar aqui.</p>`;
  }

  const mistos = venda.length > 0 && servico.length > 0;
  const grid = mistos
    ? `<div class="reco-split">
        ${painelTomadoresHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel)}
        ${painelTomadoresHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel)}
      </div>`
    : (venda.length
      ? painelTomadoresHtml('Venda / mercadoria (NF-e) — top 10 por notas', venda, 'venda', setorialSemCredito, artigosLabel)
      : painelTomadoresHtml('Serviço (NFS-e) — top 10 por notas', servico, 'servico', setorialSemCredito, artigosLabel));

  return `<div class="reco-clientes">
    <div class="reco-clientes__t">Principais clientes — top 10 por qtd de notas (janela RBT12)</div>
    ${grid}
    <div class="leg">${leg}</div>
  </div>`;
}

const LEG_FORNECEDORES =
  'Notas <b>tomadas</b> (empresa = destinatário). Nome/valor/notas sempre listados. <b>Regime</b> = consulta CNPJ (cache no banco; incompleto tenta de novo e atualiza). Simples/MEI/LP/LR quando a API informar; senão <b>não conseguido consultar</b> (ainda assim entra na estimativa de crédito).';

function markRegimeFornecedorHtml(t) {
  const tom = t.regimeTom || 'incerto';
  const label = esc(t.regimeLabel || '—');
  if (tom === 'simples' || tom === 'mei') {
    return `<span class="cred-ok">${label}</span>`;
  }
  if (tom === 'fora') {
    return `<span class="cred-warn">${label}</span>`;
  }
  if (tom === 'pf') {
    return `<span class="cred-no">${label}</span>`;
  }
  return `<span class="cred-warn">${label}</span>`;
}

function tabelaFornecedoresHtml(list) {
  if (!list?.length) return '';
  const rows = list.map((t, i) => `<tr>
    <td class="n">${i + 1}</td>
    <td class="nome">${esc(t.nome)}</td>
    <td>${esc(t.docFmt)}</td>
    <td class="r">${fBRL2(t.valor)}</td>
    <td class="r">${t.notas}</td>
    <td>${markRegimeFornecedorHtml(t)}</td>
  </tr>`).join('');
  return `<div class="satable-wrap"><table class="satable satable--tom"><thead><tr>
    <th class="n">#</th><th>Fornecedor</th><th>Doc</th><th class="r">Valor</th><th class="r">Notas</th><th>Regime</th>
  </tr></thead><tbody>${rows}</tbody></table></div>`;
}

function painelFornecedoresHtml(titulo, list, fam) {
  if (!list?.length) return '';
  return `<div class="reco-painel reco-painel--${fam}">
    <div class="reco-painel__h">${esc(titulo)}</div>
    ${tabelaFornecedoresHtml(list)}
  </div>`;
}

function listaTopFornecedoresHtml(top) {
  const compra = Array.isArray(top) ? null : (top?.compra || []);
  const servico = Array.isArray(top) ? null : (top?.servico || []);
  const legado = Array.isArray(top) ? top : null;

  if (legado) {
    if (!legado.length) {
      return `<div class="reco-clientes reco-fornecedores">
        <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
        <p class="txt">Não encontramos notas tomadas (entrada/serviço tomado) na janela RBT12. Importe os XMLs no Faturamento para listar fornecedores.</p>
      </div>`;
    }
    return `<div class="reco-clientes reco-fornecedores">
      <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
      ${painelFornecedoresHtml('Fornecedores', legado, 'unico')}
      <div class="leg">${LEG_FORNECEDORES}</div>
    </div>`;
  }

  if (!compra.length && !servico.length) {
    return `<div class="reco-clientes reco-fornecedores">
      <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
      <p class="txt">Não encontramos notas tomadas (entrada/serviço tomado) na janela RBT12. Importe os XMLs no Faturamento para listar fornecedores.</p>
    </div>`;
  }

  const mistos = compra.length > 0 && servico.length > 0;
  const grid = mistos
    ? `<div class="reco-split">
        ${painelFornecedoresHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra')}
        ${painelFornecedoresHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico')}
      </div>`
    : (compra.length
      ? painelFornecedoresHtml('Compra / mercadoria (NF-e) — top 10 por notas', compra, 'compra')
      : painelFornecedoresHtml('Serviço tomado (NFS-e) — top 10 por notas', servico, 'servico'));

  return `<div class="reco-clientes reco-fornecedores">
    <div class="reco-clientes__t">Principais fornecedores — top 10 por qtd de notas (janela RBT12)</div>
    ${grid}
    <div class="leg">${LEG_FORNECEDORES}</div>
  </div>`;
}

const LEG_CREDITO_COMPRAS =
  'Fornecedores da janela RBT12 <b>exceto Simples/MEI</b> (Presumido/Real ou <b>não conseguido consultar</b> — tratados como fora do Simples na estimativa). Compra × alíquota IBS/CBS do ano. Crédito cheio só no <b>híbrido</b>.';

/** Matriz ano a ano — estimativa de crédito nas compras (abaixo do top fornecedores). */
function estimativaCreditoComprasHtml(cred) {
  if (!cred || cred.semNotas) return '';
  if (!cred.temCredito) {
    return `<div class="reco-clientes reco-credito-compras">
      <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
      <p class="txt">Há notas tomadas, mas nenhum fornecedor classificado como Presumido/Real na janela. Compras de Simples/MEI não geram o crédito cheio desta tabela.</p>
    </div>`;
  }
  const rates = cred.rates || [];
  const headAnos = rates.map((r) =>
    `<th class="r">${r.ano}<br><span class="fase">${esc(fPct(r.ratePct))}</span></th>`
  ).join('');
  const rows = (cred.linhas || []).map((l, i) => {
    const cells = rates.map((r) =>
      `<td class="r">${fBRL2(l.creditos?.[r.ano] || 0)}</td>`
    ).join('');
    return `<tr>
      <td class="n">${i + 1}</td>
      <td class="nome">${esc(l.nome)}</td>
      <td class="r">${fBRL2(l.compra12m)}</td>
      <td>${esc(l.regimeLabel || '—')}</td>
      ${cells}
    </tr>`;
  }).join('');
  const tot = cred.totais || [];
  const totCells = rates.map((r) => {
    const t = tot.find((x) => x.ano === r.ano);
    return `<td class="r"><b>${fBRL2(t?.valor || 0)}</b></td>`;
  }).join('');
  const medCells = rates.map((r) => {
    const t = tot.find((x) => x.ano === r.ano);
    return `<td class="r">${fBRL2(t?.mediaMensal || 0)}</td>`;
  }).join('');
  return `<div class="reco-clientes reco-credito-compras">
    <div class="reco-clientes__t">Estimativa de crédito nas compras (IBS/CBS)</div>
    <div class="satable-wrap satable-wrap--credito"><table class="satable satable--tom satable--credito">
      <thead><tr>
        <th class="n">#</th><th>Fornecedor</th><th class="r">Compra 12m</th><th>Regime</th>${headAnos}
      </tr></thead>
      <tbody>${rows}
        <tr class="credito-tot"><td></td><td class="nome"><b>Total</b></td><td class="r"><b>${fBRL2(cred.totalCompra12m)}</b></td><td></td>${totCells}</tr>
        <tr class="credito-med"><td></td><td class="nome">Média mensal</td><td></td><td></td>${medCells}</tr>
      </tbody>
    </table></div>
    <div class="leg">${LEG_CREDITO_COMPRAS}</div>
  </div>`;
}

/**
 * Tabela ano a ano + obs curta abaixo (sem card separado).
 * @param {object[]} anos
 * @param {number} percSetor
 * @param {object} [d] doc p/ montar obs (fornecedores / gap)
 */
function fatorCreditoEquilibrioHtml(anos, percSetor, d = null) {
  const rows = (anos || []).filter((a) => a && a.hibridoDisponivel
    && a.fatorCreditoEquilibrio != null
    && Number.isFinite(Number(a.fatorCreditoEquilibrio)));
  if (!rows.length) return '';
  const body = rows.map((a) => {
    const fatorPct = reformaReceita.round2(Number(a.fatorCreditoEquilibrio) * 100);
    return `<tr>
      <td>${a.ano}</td>
      <td>${esc(a.fase || '—')}</td>
      <td class="r">${fatorPct}%</td>
      <td class="r">${fBRL2(a.creditoEquilibrioMes)}</td>
    </tr>`;
  }).join('');
  const obsLinhas = montarObsCreditoEquilibrio(d, anos, percSetor);
  const obsHtml = obsLinhas.length
    ? `<div class="leg eq-obs"><b>Obs.</b> ${obsLinhas.join(' · ')}</div>`
    : '';
  return `<div class="reco-clientes reco-eq-credito">
    <div class="reco-clientes__t">Quanto de crédito para empatar o Simples atual</div>
    <p class="txt">Crédito de IBS/CBS nas compras necessário para o custo do híbrido igualar o DAS de hoje — ano a ano na transição. Informativo; não muda a recomendação.</p>
    <div class="satable-wrap"><table class="satable satable--eq">
      <thead><tr>
        <th>Ano</th><th>Fase</th><th class="r">Fator p/ empatar</th><th class="r">Crédito necessário (R$/mês)</th>
      </tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <div class="leg eq-formula"><b>Fórmula aplicada:</b> Fator p/ empatar = 1 − (DAS atual − DAS reduzido) ÷ IBS-CBS bruto · Crédito necessário (mês) = IBS-CBS bruto × Fator.<br><b>DAS atual</b> = imposto do Simples hoje · <b>DAS reduzido</b> = o que permanece no DAS no híbrido (IRPJ/CSLL/CPP) · <b>IBS-CBS bruto</b> = alíquota de referência do ano × faturamento. Fator ≤ 0 = já empata sem crédito; &gt; 100% = não alcançável neste cenário.</div>
    ${obsHtml}
  </div>`;
}

/**
 * Fase 2 — frases curtas p/ legenda sob a tabela (sem card).
 */
function fornecedoresFlatParaObs(top) {
  if (Array.isArray(top)) return top;
  if (!top || typeof top !== 'object') return [];
  const compra = Array.isArray(top.compra) ? top.compra : [];
  const servico = Array.isArray(top.servico) ? top.servico : [];
  return compra.concat(servico);
}

function montarObsCreditoEquilibrio(d, anos, percSetor) {
  if (!d) return [];
  const rows = (anos || []).filter((a) => a && a.hibridoDisponivel && a.fatorCreditoEquilibrio != null);
  if (!rows.length) return [];
  const pleno = rows.find((a) => a.ano === 2033) || rows[rows.length - 1];
  const fator = Number(pleno.fatorCreditoEquilibrio);
  const fatorPct = reformaReceita.round2(fator * 100);
  const setor = Number(percSetor) || 0;
  const wHoje = Number(d.sim?.empresa?.percInsumosCreditaveis != null
    ? d.sim.empresa.percInsumosCreditaveis
    : (d.percInsumosCreditaveis != null ? d.percInsumosCreditaveis : setor));
  const gapPp = reformaReceita.round2(fatorPct - wHoje);
  const obs = [];

  if (fator > 0 && gapPp > 0) {
    obs.push(`hoje ~${esc(String(reformaReceita.round2(wHoje)))}% · empatar ${pleno.ano} ~${fatorPct}% (faltam ${gapPp} p.p.)`);
  } else if (fator <= 0) {
    obs.push('híbrido já empata/ganha sem crédito de compras');
  }

  const fors = fornecedoresFlatParaObs(d.topFornecedores);
  const sn = fors.filter((f) => {
    const r = String(f.regime || f.regimeLabel || f.regimeTom || '').toLowerCase();
    return r.includes('simples') || r === 'mei' || r.includes('mei');
  }).slice(0, 2);
  if (sn.length) {
    const nomes = sn.map((f) => esc(f.nome || f.razao || 'fornecedor')).join(', ');
    obs.push(`${nomes} = Simples/MEI (crédito pequeno)`);
  }

  if (fator > 0 && gapPp > 5) {
    obs.push('falta creditar aluguel/energia/frete/telecom — importe XMLs ou SEFAZ');
  }
  return obs;
}

/** @deprecated card separado removido — obs vai sob a tabela via fatorCreditoEquilibrioHtml */
function observacoesCreditoEquilibrioHtml(d, anos, percSetor) {
  const linhas = montarObsCreditoEquilibrio(d, anos, percSetor);
  if (!linhas.length) return '';
  return `<div class="leg eq-obs"><b>Obs.</b> ${linhas.join(' · ')}</div>`;
}

function anosEquilibrioDoDoc(d) {
  const fromTotal = d.simPorFatorMes?.total?.anos;
  if (Array.isArray(fromTotal) && fromTotal.some((a) => a.fatorCreditoEquilibrio != null)) return fromTotal;
  const fromSim = d.sim?.anos || d.simCompleta?.anos;
  if (Array.isArray(fromSim)) return fromSim;
  const totC = (d.simTotaisCenario || [])[0]?.sim?.anos;
  if (Array.isArray(totC)) return totC;
  return [];
}

/**
 * Monta um espelho de `d` com anos do híbrido já abatidos do crédito das compras.
 * Fatias multi-anexo/fator: rateia o crédito pelo peso da base mensal.
 */
function docComCreditoTomado(d) {
  const cred = d.creditoTomado;
  if (!cred?.temCredito) return null;
  const creditoPorAno = cred.creditoPorAno || {};
  const clone = { ...d, _creditoTomadoSim: true };

  if (d.simPorFatorMes?.tabelas?.length >= 2) {
    const tabs = d.simPorFatorMes.tabelas;
    const baseTot = tabs.reduce((s, t) => s + (Number(t.baseMes) || 0), 0) || 1;
    clone.simPorFatorMes = {
      ...d.simPorFatorMes,
      tabelas: tabs.map((t) => ({
        ...t,
        titulo: `${t.titulo} · com crédito das compras`,
        anos: reformaSim.anosParaHtmlComCreditoTomado(t.anos, {
          receitaAnual: reformaReceita.round2((Number(t.baseMes) || 0) * 12),
          creditoPorAno,
          share: (Number(t.baseMes) || 0) / baseTot,
        }),
      })),
      total: d.simPorFatorMes.total
        ? {
          ...d.simPorFatorMes.total,
          titulo: `${d.simPorFatorMes.total.titulo || 'Total'} · com crédito das compras`,
          anos: reformaSim.anosParaHtmlComCreditoTomado(d.simPorFatorMes.total.anos, {
            receitaAnual: reformaReceita.round2(baseTot * 12),
            creditoPorAno,
            share: 1,
          }),
        }
        : d.simPorFatorMes.total,
      totais: (d.simPorFatorMes.totais || []).map((tot) => ({
        ...tot,
        titulo: `${tot.titulo || 'Total'} · com crédito das compras`,
        anos: reformaSim.anosParaHtmlComCreditoTomado(tot.anos, {
          receitaAnual: reformaReceita.round2(baseTot * 12),
          creditoPorAno,
          share: 1,
        }),
      })),
    };
  }

  if (d.cenariosPdf?.length > 1) {
    const recTot = d.cenariosPdf.reduce((s, c) => s + (Number(c.receita) || 0), 0) || 1;
    clone.cenariosPdf = d.cenariosPdf.map((c) => {
      const recAnual = reformaReceita.round2((Number(c.receita) || 0) * 12);
      const anos = reformaSim.anosParaHtmlComCreditoTomado(c.sim?.anos || c.simCompleta?.anos || [], {
        receitaAnual: recAnual,
        creditoPorAno,
        share: (Number(c.receita) || 0) / recTot,
      });
      return {
        ...c,
        simCompleta: c.simCompleta ? { ...c.simCompleta, anos } : c.simCompleta,
        sim: c.sim ? { ...c.sim, anos } : c.sim,
      };
    });
  }

  if (d.simTotaisCenario?.length) {
    clone.simTotaisCenario = d.simTotaisCenario.map((t) => {
      const recAnual = Number(t.simCompleta?.empresa?.receitaBaseConsumoAnual)
        || reformaReceita.round2((Number(t.receitaTotal) || 0) * 12);
      const anos = reformaSim.anosParaHtmlComCreditoTomado(t.sim?.anos || t.simCompleta?.anos || [], {
        receitaAnual: recAnual,
        creditoPorAno,
        share: 1,
      });
      return {
        ...t,
        simCompleta: t.simCompleta ? { ...t.simCompleta, anos } : t.simCompleta,
        sim: t.sim ? { ...t.sim, anos } : t.sim,
      };
    });
  }

  if (d.cenariosFatorHibrido?.length >= 2) {
    const baseTot = d.cenariosFatorHibrido.reduce(
      (s, c) => s + (Number(c.simCompleta?.empresa?.receitaBaseConsumoAnual) || 0),
      0
    ) || 1;
    clone.cenariosFatorHibrido = d.cenariosFatorHibrido.map((c) => {
      const rec = Number(c.simCompleta?.empresa?.receitaBaseConsumoAnual) || 0;
      const anos = reformaSim.anosParaHtmlComCreditoTomado(c.anos || [], {
        receitaAnual: rec,
        creditoPorAno,
        share: rec / baseTot,
      });
      return { ...c, anos };
    });
  }

  const recMain = Number(d.simCompleta?.empresa?.receitaBaseConsumoAnual)
    || reformaReceita.round2((Number(d.faturamentoMes) || 0) * 12);
  const anosMain = reformaSim.anosParaHtmlComCreditoTomado(
    d.sim?.anos || d.simCompleta?.anos || [],
    { receitaAnual: recMain, creditoPorAno, share: 1 }
  );
  if (d.sim) clone.sim = { ...d.sim, anos: anosMain };
  if (d.simCompleta) clone.simCompleta = { ...d.simCompleta, anos: anosMain };

  return clone;
}

/** Nova seção: mesmas tabelas de simulação, híbrido abatido do crédito das notas tomadas. */
function simulacaoCreditoTomadoSec(d) {
  if (d.enquadramento?.desfecho === 'regime_especifico_nao_simulavel' || d.enquadramento?.simulavel === false) {
    return '';
  }
  if (!d.creditoTomado?.temCredito) return '';
  const dc = docComCreditoTomado(d);
  if (!dc) return '';

  let corpo = '';
  if (dc.simPorFatorMes?.tabelas?.length >= 2) {
    corpo = tabelasPorFatorMesHtml(dc.simPorFatorMes);
  } else {
    const multiTotais = dc.simTotaisCenario?.length > 0;
    const multi = !multiTotais && dc.multiCenario && dc.cenariosPdf?.length > 1;
    const multiFator = !multiTotais && !multi && (dc.cenariosFatorHibrido?.length >= 2);
    corpo = (multiTotais || multi)
      ? tabelaAnosMultiCenarioHtml(dc)
      : multiFator
        ? tabelaAnosFatoresHtml(dc)
        : tabelaAnosMensalHtml(dc);
  }

  if (!corpo) return '';
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Simulação — híbrido com créditos das compras</h2></div>
    <p class="txt">Mesma base das tabelas acima, mas o IBS/CBS do híbrido abate o <b>crédito estimado das notas tomadas</b> (fornecedores Presumido/Real). Não altera a recomendação.</p>
    ${corpo}
    <div class="leg">Valores <b>por mês</b>. No híbrido: <b>com crédito</b> <span class="sim-sep">|</span> <b>sem créd.</b> (simulação de cima) e % de redução. Só faz sentido no <b>híbrido</b>.</div>
  </div>`;
}

/** Hint curto nos “próximos passos” — não confundir cancelamento do pedido com “voltar depois”. */
const PRAZO_OPCAO_CURTO =
  'Opção <b>01–30/09/2026</b> (efeito jan–jun/2027). Pedido cancelável até <b>30/11/2026</b>.';

/**
 * Bloco de prazos no PDF — Res. CGSN 186/2026 + LC 214/2025 art. 41.
 * “Reversível” era ambíguo: até 30/11 cancela o *pedido*; depois a opção é semestral;
 * se houver *ressarcimento* de crédito, a lei veda sair do regime regular (§5º).
 */
function prazoOpcaoHtml() {
 // 2 bullets (detalhe legal fica no PRAZO_OPCAO_CURTO do próximo passo)
  return `<div class="prazo-opcao">
    <div class="prazo-opcao-title">Prazos da opção pelo híbrido</div>
    <ul>
      <li><b>Solicitar:</b> 01–30/09/2026 no Portal do Simples (efeito jan–jun/2027).</li>
      <li><b>Cancelar o pedido:</b> até 30/11/2026. Depois a opção segue calendário semestral; ressarcimento de crédito veda sair (art. 41 §5º).</li>
    </ul>
  </div>`;
}

/** Recomendação pelo % que CREDITA — não pelo % B2B bruto. */
function recomendacaoClienteHtml(d) {
  const enq = d.enquadramento || {};
  const percCredita = d.percCredita != null ? Number(d.percCredita) : 0;
  const percNao = Math.max(0, 100 - percCredita);
  const b2b = d.percB2B != null ? Number(d.percB2B) : 0;
  const nome = esc(d.empresa?.nome || 'empresa');
  const verd = veredictoImposto(d);
  const temRedutor = Number(enq.reducaoPct) > 0 || (enq.fatorAliquota != null && Number(enq.fatorAliquota) < 1 && Number(enq.fatorAliquota) > 0);
  const semCreditoSetorial = enq.creditoAdquirente === false || enq.hibridoCompetitivo === false;
  const reducaoTxt = enq.reducaoPct > 0 ? `${enq.reducaoPct}%` : 'setorial';

  let tom = 'avaliar';
  let tituloVeredito = 'Avaliar caso a caso';
  let lead = '';
  let detalhe = '';
  let proximo = `Confirme com os clientes marcados como possível tomador. ${PRAZO_OPCAO_CURTO}`;

  if (semCreditoSetorial) {
    tom = 'normal';
    tituloVeredito = 'Permanecer no Simples normal';
 // Não repetir lista de artigos — tese completa na Base legal
    lead = 'Neste ramo o <b>cliente não aproveita crédito</b> (lei do setor). Detalhe (redutor + artigos) na <b>Base legal</b> abaixo.';
    detalhe = 'O híbrido traria imposto e trabalho a mais <b>sem</b> vantagem competitiva.';
    proximo = `Indicação: <b>não optar</b> pelo híbrido. ${PRAZO_OPCAO_CURTO}`;
  } else if (percCredita < 30) {
    tom = 'normal';
    tituloVeredito = 'Permanecer no Simples normal';
    lead = `Só ~<b>${percCredita}%</b> da receita vai para quem tipicamente credita IBS/CBS.`;
    detalhe = `Os demais (~${percNao}%) são tipicamente órgãos públicos, entidades ou consumidor final — <b>não aproveitam crédito</b>. Híbrido sem vantagem competitiva.`;
    proximo = `No seu perfil, a indicação é <b>não optar</b>. ${PRAZO_OPCAO_CURTO}`;
  } else if (percCredita < 60) {
    tom = 'avaliar';
    tituloVeredito = `Avaliar o híbrido (~${percCredita}% que credita)`;
    lead = `Parte da carteira (~${percCredita}%) parece ir para empresas que podem aproveitar crédito; o restante (~${percNao}%) tipicamente não.`;
    detalhe = 'O híbrido só faz sentido para a fatia que credita — confirme com esses clientes.';
  } else if (temRedutor) {
    tom = 'candidato';
    tituloVeredito = 'Perfil favorável — olhar o híbrido com atenção';
    const vereditoTxt = verd.tipo === 'favoravel_hibrido'
      ? `pelos números, o híbrido pode até sair mais barato em 2033 (~${fBRL(verd.hibMes)}/mês × ~${fBRL(verd.normalMes)}/mês)`
      : verd.tipo === 'desfavoravel_hibrido'
        ? `em 2033 o híbrido tende a sair mais caro (~${fBRL(verd.hibMes)}/mês × ~${fBRL(verd.normalMes)}/mês) — o ganho é competitividade, não economia automática`
        : verd.hibMes != null
          ? `em 2033 o custo fica em linha com o normal (~${fBRL(verd.hibMes)}/mês × ~${fBRL(verd.normalMes)}/mês)`
          : 'veja a simulação ano a ano neste relatório';
    lead = `~<b>${percCredita}%</b> da receita para quem tipicamente credita${b2b ? ` (~${b2b}% PJ no total — nem todo CNPJ credita)` : ''}.`;
    detalhe = `A atividade tem <b>redução de ${esc(String(reducaoTxt))}</b> — ${vereditoTxt}.`;
    proximo = `<b>Se os clientes aproveitarem o crédito</b> → híbrido. <b>Se não</b> → continue no normal. ${PRAZO_OPCAO_CURTO}`;
  } else {
    tom = 'candidato';
    tituloVeredito = `Candidata ao híbrido por competitividade (~${percCredita}%)`;
    const impostoTxt = verd.tipo === 'desfavoravel_hibrido'
      ? `Em 2033 o híbrido tende a sair <b>mais caro</b> (~${fBRL(verd.hibMes)}/mês × ~${fBRL(verd.normalMes)}/mês no normal)`
      : verd.hibMes != null
        ? `Estimativa 2033: ~${fBRL(verd.hibMes)}/mês no híbrido × ~${fBRL(verd.normalMes)}/mês no normal`
        : 'Veja a simulação neste relatório';
    lead = `${impostoTxt}. Não é economia automática — é escolha estratégica para clientes que exigem crédito.`;
    detalhe = 'Confirme com a carteira se vão querer (e usar) o crédito de IBS/CBS.';
  }

  const chips = [];
  const base12Card = Math.max(0, Number(d.faturamento12m) || 0);
  if (semCreditoSetorial) {
 // Um chip (vedado no ramo) — lista de arts. fica na Base legal
    chips.push(`<div class="reco-chip"><span>Crédito do cliente</span><b>Vedado no ramo</b></div>`);
    if (base12Card > 0) {
      chips.push(`<div class="reco-chip"><span>Receita 12 meses</span><b>${fBRL2(base12Card)}</b></div>`);
    }
  } else {
    chips.push(`<div class="reco-chip"><span>Que credita</span><b>~${percCredita}%</b></div>`);
    chips.push(`<div class="reco-chip"><span>Sem crédito típico</span><b>~${percNao}%</b></div>`);
 //Chips na janela RBT12 — preferir valorCredita do perfil (mesma base da lista)
    if (base12Card > 0) {
      const vCredPerfil = d.perfilCredito?.valorCredita != null
        ? reformaReceita.round2(Number(d.perfilCredito.valorCredita))
        : null;
      const vCred = vCredPerfil != null
        ? Math.min(base12Card, Math.max(0, vCredPerfil))
        : reformaReceita.round2(base12Card * (percCredita / 100));
      const vSem = Math.max(0, reformaReceita.round2(base12Card - vCred));
      chips.push(`<div class="reco-chip"><span>Receita que credita</span><b>${fBRL2(vCred)}</b></div>`);
      chips.push(`<div class="reco-chip"><span>Receita sem crédito</span><b>${fBRL2(vSem)}</b></div>`);
    }
  }
  if (verd.hibMes != null && verd.normalMes != null) {
    const rotulo2033 = verd.label
      ? `2033 híbrido × normal (${esc(verd.label)})`
      : '2033 híbrido × normal';
    chips.push(`<div class="reco-chip reco-chip--2033"><span>${rotulo2033}</span><b>${fBRL(verd.hibMes)} × ${fBRL(verd.normalMes)}</b></div>`);
  }

  return `<div class="sec"><div class="reco reco--${tom}">
    <h3><span class="dot"></span>Nossa recomendação para a ${nome}</h3>
    <div class="reco-veredito reco-veredito--${tom}">${esc(tituloVeredito)}</div>
    <div class="reco-chips">${chips.join('')}</div>
    <div class="reco-lead">
      <p class="txt">${lead}</p>
      ${detalhe ? `<p class="txt">${detalhe}</p>` : ''}
    </div>
    ${listaTopTomadoresHtml(d.topTomadores, {
      setorialSemCredito: semCreditoSetorial,
      artigosLabel: enq.artigosLabel,
    })}
    ${listaTopFornecedoresHtml(d.topFornecedores)}
    ${estimativaCreditoComprasHtml(d.creditoTomado)}
    ${(() => {
      const anosEq = anosEquilibrioDoDoc(d);
      const percSetor = reformaSim.defaultInsumosCreditaveis(enq.perfilId, d.anexo || enq.anexo);
      // Obs. curta já vai sob a tabela (sem card "De onde tirar…")
      return fatorCreditoEquilibrioHtml(anosEq, percSetor, d);
    })()}
    <div class="reco-next"><b>Próximo passo:</b> ${proximo}</div>
    <span class="deadline">Opção: <b>01–30/09/2026</b> · semestral (jan–jun/2027) · cancelar pedido até <b>30/11/2026</b></span>
    ${prazoOpcaoHtml()}
  </div></div>`;
}

/** Mês da fatia (reusa basesMesAnexo — não inventa). */
function mesLabelParaAnexo(d, anexoRaw) {
  const chips = basesChipParaAnexo(d, anexoRaw);
  if (chips.length === 1) return chips[0].mesLabel || '';
  if (chips.length > 1) return chips.map((x) => `${x.titulo} ${x.mesLabel}`).join(' · ');
  if ((d.basesMesAnexo || []).length === 1) return d.basesMesAnexo[0].label || '';
  return '';
}

/** Título “O que muda” por fatia — espelha composição (fat + mês). */
function tituloTransicaoFatia(d, c) {
  const receita = Number(c.receita) || 0;
  const mes = mesLabelParaAnexo(d, c.anexo) || c.label || '';
  const mesSuf = mes ? ` · ${esc(String(mes))}` : '';
  return `O que muda — Anexo ${esc(String(c.anexo))} · ${fBRL2(receita)}${mesSuf}`;
}

/** Título “O que muda” do total da guia. */
function tituloTransicaoGuia(d, t) {
  const receita = Number(t.receitaTotal) || 0;
  const mesSuf = sufixoMesTitulo(d, t.anexosLabel); // já vem com " · "
  return `O que muda — DAS total da guia (${esc(String(t.anexosLabel || ''))}) · ${fBRL2(receita)}${mesSuf}`;
}

/** Título único (1 anexo / sem cenariosPdf) — Anexo + fat + mês. */
function tituloTransicaoUnico(d) {
  const receita = receitaTituloFatia(d, null);
  const anexoTit = rotuloAnexoTitulo(d, null);
  let mes = '';
  if ((d.basesMesAnexo || []).length === 1) {
    mes = d.basesMesAnexo[0].label || '';
  } else if ((d.basesMesAnexo || []).length > 1) {
    mes = d.basesMesAnexo.map((b) => {
      const t = b.anexosLabel || b.tipoLabel || '';
      return `${t} ${b.label || ''}`.trim();
    }).filter(Boolean).join(' · ');
  } else if (d.competencia) {
    mes = d.competencia;
  }
  const mesSuf = mes ? ` · ${esc(String(mes))}` : '';
  if (anexoTit) {
    return `O que muda — Anexo ${esc(anexoTit)} · ${fBRL2(receita)}${mesSuf}`;
  }
  return `O que muda — hoje → depois da reforma · ${fBRL2(receita)}${mesSuf}`;
}

/** Arte "hoje → depois": um bloco por anexo; legenda só no último. */
function transicaoSec(d) {
  if (d.simTotaisCenario?.length) {
    const fatias = d.cenariosPdf || [];
    const porAnexo = fatias.map((c) => transicaoBlocoHtml({
      ...d,
      anexo: c.anexo,
      anexos: [c.anexo],
      decomp: c.decomp,
      multiCenario: false,
      _omitTransLeg: true,
    }, tituloTransicaoFatia(d, c))).join('');
    const totais = d.simTotaisCenario.map((t, i, arr) => transicaoBlocoHtml({
      ...d,
      anexo: t.anexoServico,
      anexos: String(t.anexosLabel || '').split('+').filter(Boolean),
      decomp: t.decomp,
      multiCenario: false,
      _omitTransLeg: i < arr.length - 1,
    }, tituloTransicaoGuia(d, t))).join('');
    return porAnexo + totais;
  }
  if ((d.cenariosPdf || []).length > 1) {
    const list = d.cenariosPdf;
    return list.map((c, i) => transicaoBlocoHtml({
      ...d,
      anexo: c.anexo,
      anexos: [c.anexo],
      decomp: c.decomp,
      multiCenario: false,
      _omitTransLeg: i < list.length - 1,
    }, tituloTransicaoFatia(d, c))).join('');
  }
  return transicaoBlocoHtml(d, tituloTransicaoUnico(d));
}

function transicaoBlocoHtml(d, titulo) {
  const cbs = Number(d.decomp.viraCbs) || 0;
  const ibs = Number(d.decomp.viraIbs) || 0;
  const ipi = Number(d.decomp.ipi) || 0;
  const fica = Number(d.decomp.permanece) || 0;
  // Total = soma das três fatias (já reconciliadas ao DAS em decompDas)
  const total = reformaReceita.round2(cbs + ibs + fica);
  const f = d.regime === 'simples' ? fBRL : fBRL2;
  const ficaLabel = d.regime === 'simples'
    ? (ipi > 0 ? 'IRPJ+CSLL+CPP+IPI' : 'IRPJ+CSLL+CPP')
    : 'IRPJ + CSLL';
  const anexosLbl = (d.anexos && d.anexos.length > 1)
    ? `Anexos ${d.anexos.join(' + ')}`
    : `Anexo ${d.anexo}`;
  let legPos = '';
  if (!d._omitTransLeg) {
 // Uma linha curta
    legPos = `${d.regime === 'simples' ? `Partilha ${anexosLbl}. ` : ''}CBS ← PIS/COFINS · IBS ← ICMS/ISS.${ipi > 0 ? ' IPI permanece.' : ''}`;
  }
  return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>${esc(titulo)}</h2></div>
    <div class="trans">
      <div class="tlabel">HOJE você recolhe ${d.regime === 'simples' ? '(tudo dentro do DAS)' : '(na apuração)'}</div>
      <div class="trow">
        <div class="tcell"><span>PIS + COFINS</span><b>${f(cbs)}</b></div>
        <div class="tcell"><span>ICMS + ISS</span><b>${f(ibs)}</b></div>
        <div class="tcell"><span>${ficaLabel}</span><b>${f(fica)}</b></div>
        <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
      </div>
      <div class="tarrow">▼&nbsp;&nbsp;com a reforma, vira&nbsp;&nbsp;▼</div>
      <div class="tlabel gold">DEPOIS DA REFORMA</div>
      <div class="trow">
        <div class="tcell new"><span>CBS</span><i>← PIS + COFINS</i><b>${f(cbs)}</b></div>
        <div class="tcell new"><span>IBS</span><i>← ICMS + ISS</i><b>${f(ibs)}</b></div>
        <div class="tcell"><span>${ficaLabel}</span><i>não muda nesta partilha</i><b>${f(fica)}</b></div>
        <div class="tcell tot"><span>TOTAL</span><b>${f(total)}</b></div>
      </div>
    </div>
    ${legPos ? `<div class="leg">${legPos}</div>` : ''}
  </div>`;
}

/** Premissa de insumos fora do PDF; % continua no motor. */
function premissaInsumosSec() {
  return '';
}

/**
 * Final do PDF — partilha DAS (I–V) + progressão CBS/IBS (ano a ano).
 * Mesmo modelo de tabela; sem notas internas de validação.
 */
function aliquotasParametrosSec(d) {
  const params = reformaSim.getParams();
  const ref = params.aliquota_referencia || {};
  const rtAll = params.reparticao_tributos || {};
  const crono = params.cronograma || {};
  const ordem = ['I', 'II', 'III', 'IV', 'V'];
  const anexos = ordem.filter((a) => rtAll[a]);
  if (!anexos.length) return '';

  const daEmpresa = new Set();
  for (const a of (d.anexosEfetivos || d.anexos || [])) {
    const n = reformaSim.normalizarAnexo(a);
    if (n) daEmpresa.add(n);
  }
  for (const tab of (d.anexosTabela || [])) {
    const n = reformaSim.normalizarAnexo(tab.anexo);
    if (n) daEmpresa.add(n);
  }

  const cell = (n) => {
    const v = Number(n);
    if (!Number.isFinite(v) || v === 0) return '<td class="r">—</td>';
    const txt = v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `<td class="r">${txt}</td>`;
  };

  const rowsDas = anexos.map((an, i) => {
    const rt = rtAll[an];
    const zebra = i % 2 ? ' zebra' : '';
    const cur = daEmpresa.has(an) ? ' cur' : '';
    return `<tr class="${(zebra + cur).trim()}">
      <td><b>${esc(an)}</b></td>
      ${cell(rt.irpj)}
      ${cell(rt.csll)}
      ${cell(rt.cofins)}
      ${cell(rt.pis)}
      ${cell(rt.cpp)}
      ${cell(rt.icms)}
      ${cell(rt.iss)}
      ${cell(rt.ipi)}
    </tr>`;
  }).join('');

  const refCbs = Number(ref.cbs) || 0;
  const refIbs = Number(ref.ibs) || 0;
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  const anos = Object.keys(crono).sort();
  const rowsIva = anos.map((ano, i) => {
    const c = crono[ano] || {};
    const zebra = i % 2 ? ' zebra' : '';
    const cur = Number(ano) === 2033 ? ' cur' : '';
    let cbs = 0;
    let ibs = 0;
    if (c.simples_pode_optar_efeito) {
      const cbsPp = Number(c.cbs_pp_ajuste) || 0;
      cbs = Math.max(0, round2((Number(c.cbs_fator) || 0) * (refCbs + cbsPp)));
      ibs = round2((Number(c.ibs_fator) || 0) * refIbs);
    }
    const tot = round2(cbs + ibs);
    return `<tr class="${(zebra + cur).trim()}">
      <td><b>${esc(ano)}</b></td>
      ${cell(cbs)}
      ${cell(ibs)}
      ${cell(tot)}
      <td>${esc(c.fase || '—')}</td>
    </tr>`;
  }).join('');

  const tabelaIva = anos.length && refCbs
    ? `<div class="sec-h" style="margin-top:14px"><div class="bar"></div><h2>Progressão CBS / IBS</h2></div>
      <p class="txt">Alíquotas de referência ao longo do cronograma (LC 214/2025).</p>
      <div class="satable-wrap bate-wrap"><table class="satable satable--bate">
        <thead><tr>
          <th>Ano</th>
          <th class="r">CBS</th><th class="r">IBS</th><th class="r">Total</th>
          <th>Fase</th>
        </tr></thead>
        <tbody>${rowsIva}</tbody>
      </table></div>`
    : '';

  return `<div class="sec bate-sec"><div class="sec-h"><div class="bar"></div><h2>Partilha do DAS — Anexos I a V</h2></div>
    <p class="txt">Percentuais do DAS por tributo (LC 123/2006, <b>1ª faixa</b>).</p>
    <div class="satable-wrap bate-wrap"><table class="satable satable--bate">
      <thead><tr>
        <th>Anexo</th>
        <th class="r">IRPJ</th><th class="r">CSLL</th><th class="r">COFINS</th><th class="r">PIS</th>
        <th class="r">CPP</th><th class="r">ICMS</th><th class="r">ISS</th><th class="r">IPI</th>
      </tr></thead>
      <tbody>${rowsDas}</tbody>
    </table></div>
    ${tabelaIva}
    <div class="leg">Na reforma: PIS+COFINS → CBS · ICMS/ISS → IBS · IRPJ+CSLL+CPP permanecem. Linha destacada = anexo desta empresa (partilha) ou 2033 (progressão).</div>
  </div>`;
}

function cienciaSec(escr) {
  if (!escr) throw new Error('Dados do escritório não informados (provisione a marca CPS do tenant).');
  const e = escr;
  return `<div class="ciencia"><div class="ct">Ciência e decisão do empresário</div>
    <p>Este documento informa a situação atual e os caminhos. A escolha do regime é <b>decisão do empresário</b> com o contador.</p>
    <div class="sigline"><div>Responsável pela empresa · data</div><div>${esc(e.contadora)} · ${esc(e.crc)}</div></div></div>`;
}

function footHtml(pag, escr) {
  if (!escr) throw new Error('Dados do escritório não informados (provisione a marca CPS do tenant).');
  const e = escr;
  const pagSpan = pag ? `<span>${esc(pag)}</span>` : '';
  return `<div class="foot"><small>Análise individual elaborada por ${esc(e.nome)}. Responsável técnica: <b>${esc(e.contadora)} — ${esc(e.crc)}</b>. Base legal: EC 132/2023 e LC 214/2025. Alíquotas IBS/CBS = estimativa. A decisão final é do contribuinte, assistido pela contadora responsável.</small>
    <div class="fb">${esc(e.marca)}<span>${esc(e.crc)}</span>${pagSpan}</div></div>`;
}

async function htmlSimples(d, tenantSlug, opts = {}) {
  // Tabelas de faixa do Simples de volta (tinham saído sem pedido explícito)
  const tabelasAnexo = (d.anexosTabela && d.anexosTabela.length ? d.anexosTabela : [{ anexo: d.anexo, faixas: d.anexoTabela || [] }])
    .map((tab) => {
      const rows = (tab.faixas || []).map((f) => {
        const aliq = brNum(f.aliq).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const ded = brNum(f.deduzir) ? brNum(f.deduzir).toLocaleString('pt-BR') : '—';
        return `<tr class="${f.atual ? 'cur' : ''}"><td>${f.faixa}ª${f.atual ? ' ◂' : ''}</td><td>${f.ate}</td><td class="r">${aliq}%</td><td class="r">${ded}</td></tr>`;
      }).join('');
      const dasLinha = tab.dasCenario != null
        ? `<div class="leg">DAS simulado neste anexo: <b>${fBRL(tab.dasCenario)}</b> (alíq. efetiva ${fPct(tab.aliqCenario)} sobre ${fBRL(tab.receitaCenario)}${tab.cenario ? ' — cenário' : ''}).</div>`
        : '';
      const tituloExtra = tab.cenario ? ' (cenário)' : '';
      return `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Tabela do Simples — Anexo ${esc(tab.anexo)}${tituloExtra}</h2></div>
      <div class="satable-wrap"><table class="satable"><tr><th>Faixa</th><th>RBT12 até</th><th class="r">Alíquota</th><th class="r">Parcela a deduzir</th></tr>${rows}</table></div>
      ${dasLinha}
    </div>`;
    }).join('');

  // Preview no hub: sem cabeçalho da marca CPS (empresa continua no corpo).
  const head = opts.semCabecalhoMarca
    ? '<div class="goldrule"></div>'
    : await docPdf.headerPageHtml('ANÁLISE INDIVIDUAL', 'REFORMA TRIBUTÁRIA', tenantSlug);

  const avisoAnexo = d.alertaAnexo
    ? `<div class="alerta"><div class="at">⚠ ANEXOS — SEGREGAÇÃO NECESSÁRIA</div><p>${esc(d.alertaAnexo)}</p>
        ${(d.detalheAnexos || []).map((x) => `<p>· Se usar só Anexo ${esc(x.anexo)}: alíq. ${fPct(x.aliquotaEfetiva)} → DAS hipotético ${fBRL(x.das)} (sobre o faturamento do mês).</p>`).join('')}
      </div>`
    : '';
  const badgeAuditoria = d.avisoAuditoriaAnexo
    ? `<div class="alerta" style="border-color:#ca8a04;background:#fffbeb"><div class="at" style="color:#92400e">⚠ AUDITORIA — NOTA × CADASTRO DE ANEXO</div>
      <p>${esc(d.avisoAuditoriaAnexo)}</p>
      <div class="leg">O PDF <b>não bloqueou</b> — usou o anexo do cadastro. Confira o CFOP na NF-e (erro de PDV?) ou o cadastro se a atividade for real.</div></div>`
    : '';
  const badgeAuditoriaDiscriminacao = d.avisoAuditoriaDiscriminacao
    ? `<div class="alerta" style="border-color:#ca8a04;background:#fffbeb"><div class="at" style="color:#92400e">⚠ AUDITORIA — DESCRIÇÃO × CÓDIGO DE SERVIÇO</div>
      <p>${esc(d.avisoAuditoriaDiscriminacao)}</p>
      <div class="leg">O PDF <b>não bloqueou</b> — a classificação segue o <b>código de serviço</b> da nota (não a discriminação). Conferir a emissão no município.</div></div>`
    : '';
  const notaCenarios = d.notaCenarios
    ? `<div class="leg" style="margin-bottom:8px">${esc(d.notaCenarios)}</div>`
    : '';
  const detalheSeg = (() => {
    if ((d.basesMesAnexo || []).length) {
 // Números vão nos chips — aqui só a regra curta
      return `<div class="leg">Alíquota pelo RBT12 · base mensal = último mês com faturamento de cada tipo.</div>`;
    }
    if (d.segregacaoOk && d.detalheAnexos && d.detalheAnexos.length > 1 && !d.multiCenario) {
      return `<div class="leg">Receita do mês segregada por tipo de documento/CFOP:
        ${d.detalheAnexos.map((x) => `Anexo ${esc(x.anexo)} ${fBRL(x.receita)} (alíq. ${fPct(x.aliquotaEfetiva)} → DAS ${fBRL(x.das)})`).join(' · ')}.
        DAS total = soma das parcelas.</div>`;
    }
    return '';
  })();
  const tabelaCenarios = d.multiCenario && d.detalheAnexos?.length
    ? `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>DAS por cenário de anexo</h2></div>
        ${notaCenarios}
        <div class="satable-wrap"><table class="satable"><tr><th>Anexo</th><th class="r">Receita base</th><th class="r">Alíq. efetiva</th><th class="r">DAS simulado</th></tr>
        ${d.detalheAnexos.map((x, i) => `<tr class="${i % 2 ? 'zebra' : ''}"><td>${esc(x.anexo)}${x.cenario ? ' (cenário)' : ''}</td><td class="r">${fBRL2(x.receita)}</td><td class="r">${fPct(x.aliquotaEfetiva)}</td><td class="r">${fBRL2(x.das)}</td></tr>`).join('')}
        ${(d.simTotaisCenario || []).map((t) => `<tr class="band"><td>Total guia ${esc(t.anexosLabel)}</td><td class="r">${fBRL2(t.receitaTotal)}</td><td class="r">—</td><td class="r">${fBRL2(t.dasMesTotal)}</td></tr>`).join('')}
        </table></div>
        <div class="leg">${d.simTotaisCenario?.length
    ? 'Cenários de serviço (III×IV…) = <b>alternativas</b> (Fator R) — <b>não some</b>. Guia ≈ mercadoria + <b>um</b> cenário.'
    : 'Reco híbrido × normal = <b>% que credita</b> + crédito ao adquirente (não depende de III×V).'}</div>
      </div>`
    : '';
  const splitRbt = !!d.rbt12Detalhe?.temSplitTipo;
  const cellSplit = (v) => (v == null ? '—' : fBRL2(v));
  const rbt12Rows = (d.rbt12Detalhe?.meses || []).map((m, i) => {
    const zebra = i % 2 === 1 ? ' class="zebra"' : '';
    const colsSplit = splitRbt
      ? `<td class="r">${cellSplit(m.servico)}</td><td class="r">${cellSplit(m.comercio)}</td>`
      : '';
    return `<tr${zebra}><td>${esc(m.label)}</td>${colsSplit}<td class="r">${fBRL2(m.valor)}</td></tr>`;
  }).join('');
  const thSplit = splitRbt ? '<th class="r">Serviço</th><th class="r">Comércio</th>' : '';
  const totSplit = splitRbt
    ? `<td class="r">${fBRL2(d.rbt12Detalhe.totalServico || 0)}</td><td class="r">${fBRL2(d.rbt12Detalhe.totalComercio || 0)}</td>`
    : '';
  const tabelaRbt12 = rbt12Rows
    ? `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>RBT12 — janela de 12 meses</h2></div>
        <div class="satable-wrap"><table class="satable">
        <thead><tr><th>Competência</th>${thSplit}<th class="r">Total</th></tr></thead>
        <tbody>${rbt12Rows}
        <tr class="band"><td>Total RBT12</td>${totSplit}<td class="r">${fBRL2(d.faturamento12m)}</td></tr>
        </tbody></table></div>
        <div class="leg">Soma dos 12 meses até a competência de apuração${splitRbt ? ' · Serviço = NFS-e · Comércio = NF-e/NFC-e' : ''}.</div>
      </div>`
    : '';
  const tabelaAnexosMes = d.segregacaoOk && d.detalheAnexos?.length && !d.multiCenario
    ? `<div class="sec"><div class="sec-h"><div class="bar"></div><h2>Faturamento do mês por anexo</h2></div>
        <div class="satable-wrap"><table class="satable"><tr><th>Anexo</th><th class="r">Receita</th><th class="r">Alíq. efetiva</th><th class="r">DAS</th></tr>
        ${d.detalheAnexos.map((x, i) => `<tr class="${i % 2 ? 'zebra' : ''}"><td>${esc(x.anexo)}</td><td class="r">${fBRL2(x.receita)}</td><td class="r">${fPct(x.aliquotaEfetiva)}</td><td class="r">${fBRL2(x.das)}</td></tr>`).join('')}
        <tr class="band"><td>Total</td><td class="r">${fBRL2(d.faturamentoMes)}</td><td class="r">${!d.segregacaoOk ? '—' : fPct(d.aliquotaEfetiva)}</td><td class="r">${fBRL2(d.dasMes)}</td></tr>
        </table></div></div>`
    : '';

  const dasLabel = d.simTotaisCenario?.length
    ? 'total da guia por cenário'
    : (d.multiCenario
      ? 'cenários (Fator R)'
      : (!d.segregacaoOk ? 'a definir (ver alerta)' : 'guia única'));
  const dasValor = d.simTotaisCenario?.length
    ? d.simTotaisCenario.map((t) => `${t.anexosLabel} ${fBRL2(t.dasMesTotal)}`).join(' · ')
    : (d.multiCenario && d.cenariosPdf?.length
      ? d.cenariosPdf.map((c) => `${c.anexo} ${fBRL2(c.dasMes)}`).join(' · ')
      : (!d.segregacaoOk ? '—' : fBRL2(d.dasMes)));
  const aliqValor = d.multiCenario && d.cenariosPdf?.length
    ? d.cenariosPdf.map((c) => `${c.anexo} ${fPct(c.aliquotaEfetiva)}`).join(' · ')
    : (!d.segregacaoOk ? '—' : fPct(d.aliquotaEfetiva));
  const aliqSub = d.multiCenario
    ? `Anexos ${(d.anexos || []).join(' e ')} — cenários`
    : (!d.segregacaoOk
      ? `Anexos ${(d.anexos || []).join(' + ')} — sem segregação`
      : `Anexo ${d.anexo}${d.faixa ? ' · ' + d.faixa + 'ª faixa' : ''}${(d.anexos || []).length > 1 ? ' (blend)' : ''}`);

  const temCompFatias = (d.cenariosPdf || []).length > 1;
  const composicaoPorAnexo = temCompFatias
    ? d.cenariosPdf.map((c) => {
      const chips = basesChipParaAnexo(d, c.anexo);
      const ov = {
        anexo: c.anexo,
        comp: c.comp,
        omitLeg: true,
        receita: Number(c.receita) || 0,
      };
      if (!chips.length && Number(c.receita) > 0 && (c.label || d.competencia)) {
        ov.mesTitulo = c.label || d.competencia;
      }
      return composicaoHtml(d, ov);
    }).join('')
    : '';
  const composicaoTotais = (d.simTotaisCenario || []).map((t) => composicaoHtml(d, {
    anexo: t.anexosLabel,
    comp: t.comp,
    omitLeg: true,
    receitaTotal: Number(t.receitaTotal) || 0,
    titulo: `Composição do DAS total (guia) — ${esc(t.anexosLabel)} · ${fBRL2(Number(t.receitaTotal) || 0)}`,
  })).join('');
  const rotuloTotais = (d.simTotaisCenario || []).some((t) => t.guiaBlend)
    ? 'Total da guia (soma das fatias)'
    : 'Totais da guia (mercadoria + um cenário de serviço)';
  const legCompFatias = (d.simTotaisCenario || []).some((t) => t.guiaBlend)
    ? 'Destaque = IBS/CBS. Total da guia = <b>soma</b> das fatias.'
    : 'Destaque = IBS/CBS. Cenários de serviço = alternativas — guia = fatia real + <b>um</b> deles.';
 // N≥2 fatias → sempre composição por anexo (não amarrar a multiCenario)
  const composicaoMulti = temCompFatias
    ? composicaoPorAnexo
      + (composicaoTotais
        ? `<div class="comp-totais"><div class="comp-block__t" style="margin-top:10px">${rotuloTotais}</div>${composicaoTotais}</div>`
        : '')
      + `<div class="leg">${legCompFatias}</div>`
    : composicaoHtml(d);

  // empresa → reforma → como está → RBT12/anexos → tabelas → o que muda → simulação → cards.
  // Badge de auditoria CFOP×cadastro é intencional; gaps/histórico continuam fora.
  const fatMesSub = (() => {
    const manual = d.fonteFatMes === 'manual_contador';
    const chips = fatChipsHtml(d.basesMesAnexo, d.notasSemFat);
    if (manual) {
      const leg = `<div class="s" style="margin-top:4px">${esc(d.labelFatMes || 'Base do mês escolhida pelo contador')}</div>`;
      return (chips || '') + leg;
    }
    if (chips) return chips;
    return `<div class="s">${esc(d.labelFatMes || (d.competencia ? 'competência ' + d.competencia : 'estimado'))}</div>`;
  })();

  return `<div class="page page--flow">${head}
  <div class="body">
    <div class="title">A Reforma Tributária e <em>a sua empresa</em></div>
    ${leadHtml()}
    ${avisoAnexo}
    ${badgeAuditoria}
    ${badgeAuditoriaDiscriminacao}
    ${apresentacaoSec(d)}
    ${historiaSec()}
    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Como você está hoje</h2></div>
      <div class="stats">
        <div class="stat stat--fat"><div class="k">Faturamento do mês</div><div class="v">${fBRL2(d.faturamentoMes)}</div>${fatMesSub}</div>
        <div class="stat"><div class="k">Faturamento 12 meses</div><div class="v">${fBRL2(d.faturamento12m)}</div><div class="s">RBT12 — últimos 12 meses até a competência</div></div>
        <div class="stat"><div class="k">Alíquota efetiva</div><div class="v" style="font-size:${d.multiCenario ? '11px' : 'inherit'}">${aliqValor}</div><div class="s">${esc(aliqSub)}</div></div>
        <div class="stat hero"><div class="k">DAS do mês</div><div class="v" style="font-size:${d.multiCenario ? '11px' : 'inherit'}">${dasValor}</div><div class="s">${dasLabel}</div></div>
      </div>
      ${detalheSeg}
      ${composicaoMulti}
    </div>
    ${tabelaCenarios}
    ${tabelaAnexosMes}
    ${tabelaRbt12}
    ${tabelasAnexo}
    ${transicaoSec(d)}
    ${simulacaoSec(d)}
    ${simulacaoCreditoTomadoSec(d)}
    ${porqueSobeSec(d)}
    ${recomendacaoClienteHtml(d)}
    ${enquadramentoSec(d)}
    ${aliquotasParametrosSec(d)}
    ${cienciaSec(d.escritorio)}
  </div>${footHtml('', d.escritorio)}</div>`;
}

async function htmlRegular(d, tenantSlug, opts = {}) {
  const head = opts.semCabecalhoMarca
    ? '<div class="goldrule"></div>'
    : await docPdf.headerPageHtml('ANÁLISE INDIVIDUAL', 'REFORMA TRIBUTÁRIA', tenantSlug);
  return `<div class="page">${head}
  <div class="body">
    <div class="title">A Reforma Tributária e <em>a sua empresa</em></div>
    ${leadHtml()}
    ${apresentacaoSec(d)}
    ${historiaSec()}
    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>Como você está hoje</h2></div>
      <div class="stats stats3">
        <div class="stat"><div class="k">Faturamento do mês</div><div class="v">${fBRL(d.faturamentoMes)}</div><div class="s">${d.competencia ? 'competência ' + d.competencia : 'último período'}</div></div>
        <div class="stat"><div class="k">Faturamento 12 meses</div><div class="v">${fBRL(d.faturamento12m)}</div><div class="s">base de receita</div></div>
        <div class="stat hero"><div class="k">Regime</div><div class="v">Lucro Presumido</div><div class="s">já é regime regular</div></div>
      </div>
      ${composicaoHtml(d)}
    </div>
    ${transicaoSec(d)}
    ${simulacaoSec(d)}
    ${porqueSobeSec(d)}
    <div class="sec"><div class="sec-h"><div class="bar"></div><h2>O que muda para você na reforma</h2></div>
      <div class="thesis"><p>No Lucro Presumido, <b>você não tem a opção híbrido/normal do Simples</b> — o IBS e a CBS já entram de forma obrigatória, no regime regular. Os pontos de atenção:</p>
        <p>• <b>PIS/COFINS → CBS:</b> hoje cumulativos (~3,65%, sem crédito); viram CBS <b>não-cumulativa</b>, com crédito sobre as suas compras. A alíquota nominal sobe, mas você passa a creditar insumos.</p>
        <p>• <b>ISS → IBS:</b> também passa a gerar crédito para o seu cliente PJ.</p>
        <p>• <b>IRPJ/CSLL:</b> a presunção de lucro <b>não muda</b> — essa parte segue igual.</p>
      </div>
    </div>
  </div>${footHtml('página 1 de 2', d.escritorio)}</div>

  <div class="page"><div class="slim"></div><div class="body">
    <div class="sec"><div class="reco"><h3><span class="dot"></span>Nossa recomendação para a ${esc(d.empresa.nome)}</h3>
      <p>Como você vende para PJ, o ponto central é <b>gerar e aproveitar crédito</b>: organizar as suas compras para creditar CBS/IBS e revisar a precificação para não perder margem. <b>Antes da virada, simulamos o número exato</b> da sua nova carga, para você não tomar nenhum susto.</p>
      <span class="deadline">A transição começa em <b>2027</b> (CBS) — quanto antes nos prepararmos, melhor.</span></div>
    </div>
    ${enquadramentoSec(d)}
    ${cienciaSec(d.escritorio)}
  </div>${footHtml('página 2 de 2', d.escritorio)}</div>`;
}

async function gerarHtml(d, tenantSlug, opts = {}) {
  const body = d.regime === 'simples'
    ? await htmlSimples(d, tenantSlug, opts)
    : await htmlRegular(d, tenantSlug, opts);
  // Hub: só o corpo (mesmo HTML do PDF) — CSS de tokens fica no React (.rt-doc)
  if (opts.temaHub) {
    return body;
  }
  const css = await cssBase(tenantSlug);
  const extra = opts.semCabecalhoMarca
    ? 'html,body{background:#f4f4f0!important}body.doc-compact{padding:0 8px 24px}'
    : '';
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><style>${css}${extra}</style></head><body class="doc-compact">${body}</body></html>`;
}

async function htmlToPdf(html) {
  const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    // puppeteer v23 retorna Uint8Array → converter p/ Buffer (senão res.send serializa como JSON e corrompe o PDF)
    const pdf = await page.pdf({ format: 'A4', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } });
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}

async function gerarDocumentoPdf(userId, empresaId, tenantSlug, opts = {}) {
  const dados = await montarDados(userId, empresaId, opts);
  if (!dados) return null;

  const gate = reformaEnq.podeGerarPdf(dados.enquadramento);
  if (!gate.ok) {
    const err = new Error(
      'Atividade não mapeada no catálogo da Reforma (LC 214). O PDF não é gerado com alíquota cheia por padrão.'
    );
    err.status = 422;
    err.code = 'nao_mapeado';
    err.payload = {
      erro: 'nao_mapeado',
      ...(gate.payload || dados.enquadramento?.naoMapeado || {}),
      cnae: gate.payload?.cnae || dados.cnae || null,
      atividade: gate.payload?.atividade || dados.atividade || null,
      sugestao: gate.payload?.sugestao || null,
    };
    throw err;
  }

  dados.escritorio = await getEscritorioBranding(tenantSlug);
  const html = await gerarHtml(dados, tenantSlug);
  const buffer = await docPdf.htmlToPdf(html);
  const slug = String(dados.empresa.nome).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'empresa';
  return { buffer, nomeArquivo: `reforma-${slug}.pdf` };
}

/** HTML idêntico ao PDF (mesmo motor), para preview no hub — sem cabeçalho da marca. */
async function gerarDocumentoHtml(userId, empresaId, tenantSlug, opts = {}) {
  const dados = await montarDados(userId, empresaId, opts);
  if (!dados) return null;

  const gate = reformaEnq.podeGerarPdf(dados.enquadramento);
  if (!gate.ok) {
    const err = new Error(
      'Atividade não mapeada no catálogo da Reforma (LC 214). O PDF não é gerado com alíquota cheia por padrão.'
    );
    err.status = 422;
    err.code = 'nao_mapeado';
    err.payload = {
      erro: 'nao_mapeado',
      ...(gate.payload || dados.enquadramento?.naoMapeado || {}),
      cnae: gate.payload?.cnae || dados.cnae || null,
      atividade: gate.payload?.atividade || dados.atividade || null,
      sugestao: gate.payload?.sugestao || null,
    };
    throw err;
  }

  dados.escritorio = await getEscritorioBranding(tenantSlug);
  const html = await gerarHtml(dados, tenantSlug, {
    semCabecalhoMarca: true,
    temaHub: opts.temaHub !== false,
  });
  return {
    html,
    empresaNome: dados.empresa?.nome || null,
    meses: dados.rbt12Detalhe?.meses || [],
    competencia: dados.competencia || null,
  };
}

module.exports = {
  gerarDocumentoPdf,
  gerarDocumentoHtml,
  montarDados,
  gerarHtml,
  rotuloAnexoTitulo,
  tituloTransicaoUnico,
  composicaoHtml,
  aliqHibridoHtml,
  tabelaAnosMensalHtml,
  tabelaAnosMultiCenarioHtml,
  matchFatorParaAnexo,
  escolherCenarioServicoParaFator,
  montarSimPorFatorMes,
  fundirPacksPorFatorCenario,
  fatorCreditoEquilibrioHtml,
  observacoesCreditoEquilibrioHtml,
  anosEquilibrioDoDoc,
  tabelasPorFatorMesHtml,
  anexoSnPorCnaeTxt,
  veredictoImposto,
  simulacaoSec,
  atividadesCnaeTabelaHtml,
  detalhesEmissaoTabelaHtml,
  emissaoComercioTabelaHtml,
  blocoCondicoesHtml,
};
