const service = require('../services/empresa-modulos-implementacao.service');

function negar(res, modulo) {
  return res.status(403).json({
    error: 'Implementação necessária para utilizar este módulo nesta empresa.',
    code: 'IMPLEMENTACAO_NECESSARIA',
    modulo,
  });
}

function exigirModuloEmpresa(modulo, { socio = false } = {}) {
  return async (req, res, next) => {
    try {
      // O laboratório tem banco próprio, fixtures sintéticas e um gate separado que
      // bloqueia integrações externas. A ativação comercial por empresa pertence
      // somente aos tenants operacionais.
      if (req.tenant?.ambiente_tipo === 'demo') {
        req.empresaModuloImplementacao = { modulo, status: 'ATIVO', demonstracao: true };
        return next();
      }
      const bruto = socio ? req.params.id : req.params.empresaId;
      const empresaId = socio ? await service.empresaIdDoSocio(Number(bruto)) : Number(bruto);
      if (!Number.isInteger(empresaId) || empresaId <= 0) return negar(res, modulo);
      if (!(await service.estaAtivo(empresaId, modulo))) return negar(res, modulo);
      req.empresaModuloImplementacao = { empresaId, modulo, status: 'ATIVO' };
      return next();
    } catch (_err) {
      return negar(res, modulo);
    }
  };
}

module.exports = { exigirModuloEmpresa };
