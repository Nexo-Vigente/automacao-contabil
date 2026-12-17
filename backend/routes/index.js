/**
 * Agregador de rotas: monta todos os módulos por domínio.
 * /api/receita   -> receita.routes
 * /api/agenda    -> agenda.routes
 * /api/empresas  -> empresas.routes
 * /api/auth      -> auth.routes (Google + Apple OAuth)
 * /api/leis      -> leis.routes (Base jurídica)
 */
const express = require('express');
const receitaRoutes = require('./receita.routes');
const agendaRoutes = require('./agenda.routes');
const empresasRoutes = require('./empresas.routes');
const quadroRoutes = require('./quadro.routes');
const cnaeRoutes = require('./cnae.routes');
const authRoutes = require('./auth.routes');
const leisRoutes = require('./leis.routes');
const leitorLeiRoutes = require('./leitor-lei.routes');
const cpsRoutes = require('./cps.routes');
const distratoRoutes = require('./distrato.routes');
const cartaMigracaoRoutes = require('./carta-migracao.routes');
const fiscalRoutes = require('./fiscal.routes');
const escritorioRoutes = require('./escritorio.routes');
const esocialRoutes = require('./esocial.routes');
const financeiroRoutes = require('./financeiro.routes');
const contabilidadeRoutes = require('./contabilidade.routes');
const notificacoesRoutes = require('./notificacoes.routes');
const telegramRoutes = require('./telegram.routes');
const reformaRoutes = require('./reforma.routes');
const reformameiRoutes = require('./reformamei.routes');
const auditoriaFiscalRoutes = require('./auditoria-fiscal.routes');
const classificacaoProdutosRoutes = require('./classificacao-produtos.routes');
const noticiasRoutes = require('./noticias.routes');
const consultorRoutes = require('./consultor.routes');
const pipelineRoutes = require('./pipeline.routes');
const tenantRoutes = require('./tenant.routes');
const comunicadosRoutes = require('./comunicados.routes');
const {
  middlewareExigirModulo,
  middlewareExigirAlgumModulo,
  middlewareExigirModuloPorRotas,
} = require('../nucleo/entitlements/modulos');

const router = express.Router();

router.use('/receita', receitaRoutes);
router.use('/agenda', agendaRoutes);
router.use('/empresas', empresasRoutes);
router.use('/quadro', quadroRoutes);
router.use('/cnae', cnaeRoutes);
router.use('/auth', authRoutes);
router.use('/leis', leisRoutes);
router.use('/leitor-lei', leitorLeiRoutes);
router.use('/cps', middlewareExigirModulo('cps'), cpsRoutes);
router.use('/distrato', middlewareExigirModulo('distrato'), distratoRoutes);
router.use('/carta-migracao', middlewareExigirModulo('carta_migracao'), cartaMigracaoRoutes);
router.use('/fiscal', middlewareExigirModuloPorRotas('/fiscal'), fiscalRoutes);
router.use('/escritorio', escritorioRoutes);
router.use('/esocial', middlewareExigirModulo('esocial'), esocialRoutes);
router.use('/financeiro', middlewareExigirModulo('financeiro'), financeiroRoutes);
router.use('/contabilidade', middlewareExigirModulo('contabilidade'), contabilidadeRoutes);
router.use('/notificacoes', notificacoesRoutes);
router.use('/telegram', middlewareExigirModulo('telegram'), telegramRoutes);
router.use('/reforma', middlewareExigirModulo('reforma'), reformaRoutes);
router.use('/reformamei', middlewareExigirModulo('reforma'), reformameiRoutes);
// Rollout: libera com auditoria_fiscal OU reforma (tenants cerebro já provisionados)
router.use(
  '/auditoria-fiscal',
  middlewareExigirAlgumModulo('auditoria_fiscal', 'reforma'),
  auditoriaFiscalRoutes
);
router.use(
  '/classificacao-produtos',
  middlewareExigirModulo('classificacao_produtos'),
  classificacaoProdutosRoutes
);
router.use('/noticias', noticiasRoutes);
router.use('/consultor', middlewareExigirModulo('consultor'), consultorRoutes);
router.use('/pipeline', pipelineRoutes);
router.use('/tenant', tenantRoutes);
router.use('/comunicados', comunicadosRoutes);

module.exports = router;
