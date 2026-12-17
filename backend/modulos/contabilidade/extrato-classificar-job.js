/**
 * Job de classificação de extrato em segundo plano (planilha viva).
 *
 * O upload do OFX só insere os movimentos e volta na hora; a classificação
 * **pelas regras** roda aqui, fora da requisição, gravando cada movimento no
 * banco à medida que decide. A tela acompanha ao vivo por polling do progresso.
 *
 * A IA não entra neste caminho (#923): quem decide gastar com GPT-5 é o
 * contador, lote a lote. Passe `usarIa: true` só quando essa ação existir.
 *
 * Registro em memória (processo único de dev), com uma execução por
 * tenant+empresa. Como o status de cada movimento fica no banco, interromper e
 * recomeçar é seguro: o próximo start só pega o que ainda está `pendente`.
 */
const extratoService = require('./extrato.service');
const { getTenantContext, runWithTenantContext } = require('../../nucleo/tenant/tenant-context');

const jobs = new Map();

function slugAtivo() {
  return getTenantContext()?.tenant?.slug || 'default';
}

function chave(empresaId) {
  return `${slugAtivo()}:${Number(empresaId)}`;
}

function snapshot(job) {
  if (!job) {
    return { rodando: false, fase: 'idle', total: 0, feitos: 0, classificados: 0, sugeridos: 0 };
  }
  return {
    rodando: job.rodando,
    fase: job.fase,
    total: job.total,
    feitos: job.feitos,
    classificados: job.classificados,
    sugeridos: job.sugeridos,
    iaLote: job.iaLote || 0,
    iaLotes: job.iaLotes || 0,
    cancelado: job.cancelado,
    erro: job.erro || null,
    ano: job.ano || null,
    inicioEm: job.inicioEm,
    atualizadoEm: job.atualizadoEm,
    fimEm: job.fimEm || null,
    mensagem: job.mensagem || null,
  };
}

function estado(empresaId) {
  return snapshot(jobs.get(chave(empresaId)));
}

function parar(empresaId) {
  const job = jobs.get(chave(empresaId));
  if (job && job.rodando) {
    job.cancelado = true;
    job.fase = 'cancelando';
    job.atualizadoEm = Date.now();
  }
  return snapshot(job);
}

function iniciar(userId, empresaId, { ano, usarIa = false } = {}) {
  const key = chave(empresaId);
  const atual = jobs.get(key);
  if (atual && atual.rodando) return snapshot(atual);

  const job = {
    rodando: true,
    fase: 'iniciando',
    total: 0,
    feitos: 0,
    classificados: 0,
    sugeridos: 0,
    iaLote: 0,
    iaLotes: 0,
    cancelado: false,
    erro: null,
    ano: ano || null,
    inicioEm: Date.now(),
    atualizadoEm: Date.now(),
    fimEm: null,
    mensagem: null,
  };
  jobs.set(key, job);

  // Preserva o tenant da request atual para o loop rodar no banco certo.
  const ctx = getTenantContext();
  const rodar = async () => {
    try {
      const r = await extratoService.classificarLoteIncremental(userId, Number(empresaId), {
        ano: ano || null,
        usarIa,
        onProgress: (p) => {
          job.fase = p.fase || job.fase;
          if (p.total != null) job.total = p.total;
          if (p.feitos != null) job.feitos = p.feitos;
          if (p.classificados != null) job.classificados = p.classificados;
          if (p.sugeridos != null) job.sugeridos = p.sugeridos;
          if (p.iaLote != null) job.iaLote = p.iaLote;
          if (p.iaLotes != null) job.iaLotes = p.iaLotes;
          job.atualizadoEm = Date.now();
        },
        deveCancelar: () => job.cancelado,
      });
      job.fase = job.cancelado ? 'cancelado' : 'concluido';
      job.mensagem = job.cancelado
        ? `Parado — ${job.classificados} classificado(s) até aqui.`
        : `${r?.classificados ?? job.classificados} classificado(s), ${r?.sugeridos ?? job.sugeridos} a confirmar.`;
    } catch (err) {
      job.fase = 'erro';
      job.erro = err.message || 'Falha na classificação.';
    } finally {
      job.rodando = false;
      job.fimEm = Date.now();
      job.atualizadoEm = Date.now();
    }
  };

  if (ctx) runWithTenantContext(ctx, rodar);
  else rodar();

  return snapshot(job);
}

module.exports = { iniciar, estado, parar };
