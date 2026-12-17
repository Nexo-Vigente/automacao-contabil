const { normalizarEmailLista } = require('../seguranca/email-autorizado');

/**
 * Resolve operacional↔demo. O ambiente de vendas pode ser compartilhado por
 * todos os escritórios via `DEMO_TENANT_SLUG`; a volta aceita uma origem
 * informada pelo browser somente depois de validar o e-mail nela.
 */
async function resolverDestinoDemo({ tenant, userEmail, poolCentral, demoSlug, origemSlug }) {
  if (!tenant?.id || !poolCentral) return null;
  let r;
  if (tenant.ambiente_tipo === 'demo') {
    if (origemSlug && /^[a-z0-9-]{2,40}$/.test(origemSlug)) {
      r = await poolCentral.query(
        `SELECT id, slug, subdominio, emails_autorizados FROM escritorios
         WHERE slug=$1 AND status='ativo' AND ambiente_tipo='operacional' LIMIT 1`,
        [origemSlug]
      );
    } else {
      r = await poolCentral.query(
        `SELECT id, slug, subdominio, emails_autorizados FROM escritorios
         WHERE id=$1 AND status='ativo' AND ambiente_tipo='operacional' LIMIT 1`,
        [tenant.demo_owner_escritorio_id]
      );
    }
  } else {
    const compartilhado = String(demoSlug || '').toLowerCase().trim();
    if (compartilhado) {
      r = await poolCentral.query(
        `SELECT id, slug, subdominio, emails_autorizados FROM escritorios
         WHERE slug=$1 AND status='ativo' AND ambiente_tipo='demo' LIMIT 1`,
        [compartilhado]
      );
    } else {
      r = await poolCentral.query(
        `SELECT id, slug, subdominio, emails_autorizados FROM escritorios
         WHERE demo_owner_escritorio_id=$1 AND status='ativo' AND ambiente_tipo='demo' LIMIT 1`,
        [tenant.id]
      );
    }
  }
  const destino = r.rows[0] || null;
  if (!destino) return null;
  const autorizados = normalizarEmailLista(destino.emails_autorizados || []);
  if (!autorizados.includes(String(userEmail || '').toLowerCase())) {
    const err = new Error('Seu e-mail não está autorizado no ambiente de destino.');
    err.status = 403;
    throw err;
  }
  return destino;
}

async function listarDestinosOperacionais({ userEmail, poolCentral }) {
  if (!poolCentral || !userEmail) return [];
  const r = await poolCentral.query(
    `SELECT id, slug, nome, subdominio, emails_autorizados FROM escritorios
     WHERE status='ativo' AND ambiente_tipo='operacional' ORDER BY nome, slug`
  );
  const email = String(userEmail).toLowerCase();
  return r.rows
    .filter((destino) => normalizarEmailLista(destino.emails_autorizados || []).includes(email))
    .map(({ id, slug, nome, subdominio }) => ({ id, slug, nome, subdominio }));
}

module.exports = { resolverDestinoDemo, listarDestinosOperacionais };
