/**
 * Allowlist de IP — só deixa passar requisições de IPs autorizados (fixos).
 *
 * O quê: middleware que checa o IP de origem contra uma lista. Combinado com o login
 *        (e-mail autorizado) → "só quem tem e-mail E IP fixo". Pensado p/ clientes locais.
 * Por quê: o Consultor consome IA paga — restringir origem reduz abuso/custo.
 * Como usar: router.use(ipAllowlist());  // lê CONSULTOR_IP_ALLOWLIST do env.
 *
 * Env CONSULTOR_IP_ALLOWLIST = IPs separados por vírgula. VAZIO = libera (dev/local).
 * Por escritório dá pra evoluir depois (lista no banco/secrets).
 */

function normalizar(ip) {
  return String(ip || '').replace(/^::ffff:/, '').trim();
}

function ipAllowlist(envVar = 'CONSULTOR_IP_ALLOWLIST') {
  return function (req, res, next) {
    const lista = (process.env[envVar] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (lista.length === 0) return next(); // sem allowlist → não restringe (dev)
    const bruto = (req.headers['x-forwarded-for'] || '').split(',')[0] || req.ip || req.connection?.remoteAddress;
    const ip = normalizar(bruto);
    if (lista.includes(ip)) return next();
    return res.status(403).json({ error: 'Acesso não autorizado para este IP.' });
  };
}

module.exports = { ipAllowlist };
