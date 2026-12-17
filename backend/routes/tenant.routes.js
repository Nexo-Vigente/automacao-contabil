/**
 * Informações do tenant resolvido (subdomínio / DEV_TENANT).
 */
const express = require('express');
const { normalizarModulos } = require('../nucleo/entitlements/modulos');
const { validateJWT } = require('../middleware/auth.middleware');
const { resolverDestinoDemo, listarDestinosOperacionais } = require('../nucleo/tenant/demo-tenant');
const { assinarOrigemDemo, verificarOrigemDemo } = require('../nucleo/seguranca/demo-origem-cookie');

const router = express.Router();

function decodificarCookie(value) {
  try { return decodeURIComponent(String(value || '')); }
  catch { return ''; }
}

router.get('/info', (req, res) => {
  const t = req.tenant;
  if (!t?.id) {
    const { MODULOS_PADRAO_CEREBRO, PACOTES } = require('../nucleo/entitlements/catalogo');
    return res.json({
      slug: process.env.DEV_TENANT || '',
      modulos: [...MODULOS_PADRAO_CEREBRO],
      pacote: PACOTES.CEREBRO,
      provisionado: false,
    });
  }
  return res.json({
    slug: t.slug,
    nome: t.nome,
    modulos: normalizarModulos(t),
    pacote: t.pacote || 'cerebro',
    maxCompanies: t.max_companies,
    consultorLimiteUsd: t.consultor_limite_usd,
    consultorModelo: t.consultor_modelo,
    provisionado: true,
    ambienteDemo: t.ambiente_tipo === 'demo',
    demoSeedVersion: t.ambiente_tipo === 'demo' ? t.demo_seed_version || null : null,
  });
});

/** Destino demo só é revelado a usuário autenticado do tenant vinculado. */
router.get('/demo', validateJWT, async (req, res) => {
  const atual = req.tenant;
  if (!atual?.id) return res.status(404).json({ error: 'Tenant não provisionado.' });
  const trocaLocal = process.env.NODE_ENV !== 'production'
    && /^(localhost|127\.0\.0\.1)$/.test(String(req.hostname || '').toLowerCase());
  const cookieOrigem = String(req.headers.cookie || '')
    .split(';')
    .map((item) => item.trim().split('='))
    .find(([nome]) => nome === 'ci_demo_origem')?.[1] || '';
  // Slug vindo do navegador é ferramenta exclusiva de desenvolvimento. Em
  // produção, a volta confia somente na origem HttpOnly gravada pelo backend.
  const origemDoCookie = verificarOrigemDemo(decodificarCookie(cookieOrigem));
  const origemSolicitada = String(trocaLocal ? (req.query.origem || origemDoCookie) : origemDoCookie)
    .toLowerCase().trim();
  let destino;
  try {
    destino = await resolverDestinoDemo({
      tenant: atual,
      userEmail: req.user?.email,
      poolCentral: req.db.central,
      demoSlug: process.env.DEMO_TENANT_SLUG || 'automacao-contabil-demo',
      origemSlug: origemSolicitada,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
  }
  if (trocaLocal && !destino && atual.ambiente_tipo === 'demo' && !origemSolicitada) {
    const destinos = await listarDestinosOperacionais({ userEmail: req.user?.email, poolCentral: req.db.central });
    if (destinos.length === 1) [destino] = destinos;
    else if (destinos.length > 1) {
      return res.status(409).json({
        error: 'Escolha para qual escritório operacional deseja voltar.',
        code: 'DEMO_ORIGEM_NECESSARIA',
        destinos: destinos.map(({ slug, nome }) => ({ slug, nome: nome || slug })),
      });
    }
  }
  if (!destino) return res.status(404).json({ error: 'Nenhum ambiente operacional autorizado foi encontrado para este acesso.' });
  const protocolo = req.protocol || 'https';
  if (atual.ambiente_tipo !== 'demo') {
    const dominio = String(process.env.DEMO_COOKIE_DOMAIN || '').trim();
    const host = String(req.hostname || '').toLowerCase();
    if (dominio && host.endsWith(dominio.replace(/^\./, ''))) {
      const origemAssinada = assinarOrigemDemo(atual.slug);
      if (!origemAssinada) return res.status(500).json({ error: 'Configuração de segurança do ambiente indisponível.' });
      res.append('Set-Cookie', `ci_demo_origem=${encodeURIComponent(origemAssinada)}; Domain=${dominio}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`);
    }
  }
  return res.json({
    slug: destino.slug,
    url: `${protocolo}://${destino.subdominio}`,
    ambienteDemo: atual.ambiente_tipo !== 'demo',
  });
});

module.exports = router;
