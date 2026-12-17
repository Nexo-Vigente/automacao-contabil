'use strict';

const ORIGENS_PERMITIDAS = new Set(['manual', 'sieg']);

function textoObrigatorio(valor, codigo) {
  const texto = String(valor || '').trim();
  if (!texto) throw new Error(codigo);
  return texto;
}

function chave(tenantId, origem) {
  return `${textoObrigatorio(tenantId, 'IMPORTADOR_V2_TENANT_OBRIGATORIO')}\u0000${textoObrigatorio(origem, 'IMPORTADOR_V2_ORIGEM_OBRIGATORIA')}`;
}

function validarOrigem(origem) {
  const valor = textoObrigatorio(origem, 'IMPORTADOR_V2_ORIGEM_OBRIGATORIA').toLowerCase();
  if (!ORIGENS_PERMITIDAS.has(valor)) throw new Error('IMPORTADOR_V2_ORIGEM_NAO_SUPORTADA');
  return valor;
}

function criarSeletorLiberacao({ habilitacoes = [], agora = () => new Date() } = {}) {
  const regras = new Map();
  let desligamentoGlobal = false;

  function definir({ tenantId, origem, habilitado = false, autorizadoPor = null, motivo = null } = {}) {
    const tenant = textoObrigatorio(tenantId, 'IMPORTADOR_V2_TENANT_OBRIGATORIO');
    const fonte = validarOrigem(origem);
    const regra = Object.freeze({
      tenantId: tenant,
      origem: fonte,
      habilitado: habilitado === true,
      autorizadoPor: autorizadoPor == null ? null : String(autorizadoPor),
      motivo: motivo == null ? null : String(motivo),
      atualizadoEm: agora().toISOString(),
    });
    regras.set(chave(tenant, fonte), regra);
    return regra;
  }

  for (const regra of habilitacoes) definir(regra);

  function resolver({ tenantId, origem } = {}) {
    const tenant = textoObrigatorio(tenantId, 'IMPORTADOR_V2_TENANT_OBRIGATORIO');
    const fonte = validarOrigem(origem);
    const regra = regras.get(chave(tenant, fonte)) || null;
    const habilitado = !desligamentoGlobal && regra?.habilitado === true;
    return Object.freeze({
      tenantId: tenant,
      origem: fonte,
      motor: habilitado ? 'v2' : 'legado',
      habilitado,
      motivo: desligamentoGlobal ? 'desligamento_global' : (regra ? (regra.motivo || 'regra_explicita') : 'sem_habilitacao_explicita'),
      autorizadoPor: regra?.autorizadoPor || null,
    });
  }

  return Object.freeze({
    resolver,
    habilitar(dados) { return definir({ ...dados, habilitado: true }); },
    desabilitar(dados) { return definir({ ...dados, habilitado: false }); },
    desligarTudo() { desligamentoGlobal = true; },
    religarTudo() { desligamentoGlobal = false; },
    listar() { return [...regras.values()]; },
    estadoGlobal() { return desligamentoGlobal ? 'desligado' : 'operacional'; },
  });
}

module.exports = { criarSeletorLiberacao, ORIGENS_PERMITIDAS };
