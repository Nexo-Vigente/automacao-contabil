'use strict';

const crypto = require('crypto');
const { criarManifestoIdentidades } = require('../contratos/manifesto-identidades');
const { formarIdentidades } = require('./formar-identidades');
const { reconciliarRepresentacoes } = require('./reconciliar-representacoes');

const hashCurto = (valor) => crypto.createHash('sha256').update(String(valor)).digest('hex').slice(0, 24);

async function consolidarIdentidades(manifesto, { agora = () => new Date() } = {}) {
  if (manifesto?.versaoContrato !== 'manifesto-normalizacao.v1') throw new Error('IMPORTADOR_V2_IDENTIDADES_NORMALIZACAO_INVALIDA');
  const iniciadoEm = agora().toISOString();
  const componentes = formarIdentidades(manifesto.documentos);
  const grupos = componentes.map(reconciliarRepresentacoes).sort((a, b) => a.id.localeCompare(b.id));
  const contar = (estado) => grupos.filter((grupo) => grupo.estado === estado).length;
  const totais = {
    documentos: manifesto.documentos.length,
    grupos: grupos.length,
    eventos: manifesto.eventos.length,
    pendencias: manifesto.pendencias.length,
    unicos: contar('unico'),
    identidadesParciais: contar('identidade_parcial'),
    repeticoesBinarias: contar('repeticao_binaria'),
    representacoesEquivalentes: contar('representacoes_equivalentes'),
    representacoesComplementares: contar('representacoes_complementares'),
    conflitantes: contar('conflitante'),
  };
  return criarManifestoIdentidades({
    id: `ids_${hashCurto(`${manifesto.id}|${iniciadoEm}`)}`,
    manifestoNormalizacaoId: manifesto.id,
    tenantId: manifesto.tenantId,
    empresaId: manifesto.empresaId,
    iniciadoEm,
    concluidoEm: agora().toISOString(),
    totais,
    documentos: manifesto.documentos,
    grupos,
    eventos: manifesto.eventos,
    pendencias: manifesto.pendencias,
  });
}

module.exports = { consolidarIdentidades };
