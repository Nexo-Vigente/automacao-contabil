/** Conclusão documental manual. Nunca é validação fiscal, pagamento ou isenção. */
const MOTIVOS = Object.freeze({
  valor_minimo: 'Valor abaixo do mínimo de emissão',
  bloqueio_portal: 'Bloqueio ou indisponibilidade do portal',
  outro: 'Outro impedimento de emissão',
});
const permitido = (regime, tipo) => ['lp', 'sn', 'mei'].includes(regime)
  && ((regime === 'lp' && tipo === 'iss')
    || (regime !== 'lp' && tipo === 'das_guia') || /^parc_[1-9]\d{0,9}$/.test(tipo));
const chave = (regime, tipo) => `just_${regime}_${tipo}`;
function aplicarImpedimentos(documentos, entregas, regime) {
  return documentos.map((doc) => {
    if (!permitido(regime, doc.tipo)) return doc;
    const registro = entregas.get(chave(regime, doc.tipo));
    const dados = registro?.arquivos;
    const eventos = Array.isArray(dados?.historico) ? dados.historico : [];
    const ultimo = eventos.at(-1);
    const valorEsperado = doc.valorEsperado ?? doc.totalDevido ?? null;
    const valorMudou = ultimo?.valorBase != null && valorEsperado != null
      && Math.round(Number(ultimo.valorBase) * 100) !== Math.round(Number(valorEsperado) * 100);
    const entregaPosterior = doc.feitoEm && ultimo?.em
      && new Date(doc.feitoEm).getTime() >= new Date(ultimo.em).getTime();
    const ativo = registro?.feito === true && dados?.metodo === 'impedimento_manual'
      && ultimo?.acao === 'registrar' && Object.hasOwn(MOTIVOS, ultimo.motivo)
      && doc.aplica && !doc.ok && !entregaPosterior && !valorMudou;
    return {
      ...doc,
      podeRegistrarImpedimento: !!doc.aplica && !doc.ok && !ativo,
      historicoImpedimentos: eventos,
      impedimentoDesatualizado: !!valorMudou && !doc.ok,
      ...(ativo ? {
        ok: true, feito: true, justificado: true, impedimento: ultimo,
        // validacao permanece a do documento: a justificativa não aprova um PDF.
        precisaSincronizar: false,
      } : {}),
    };
  });
}
function validarEntrada({ regime, empresaId, ano, mes, tipo, motivo, valor, observacao, acao = 'registrar' }) {
  const erro = (msg) => { throw Object.assign(new Error(msg), { status: 400 }); };
  if (!Number.isInteger(Number(empresaId)) || Number(empresaId) < 1) erro('Empresa inválida.');
  if (!Number.isInteger(Number(ano)) || Number(ano) < 2000 || Number(ano) > 2100
    || !Number.isInteger(Number(mes)) || Number(mes) < 1 || Number(mes) > 12) erro('Competência inválida.');
  if (!permitido(regime, tipo)) erro('Impedimento disponível somente para guias aplicáveis.');
  if (!['registrar', 'revogar'].includes(acao)) erro('Ação inválida.');
  if (typeof observacao !== 'string' || observacao.trim().length < 10 || observacao.trim().length > 2000) erro('Informe uma observação entre 10 e 2.000 caracteres.');
  if (acao === 'registrar' && (!Object.hasOwn(MOTIVOS, motivo) || typeof valor !== 'number'
    || !Number.isFinite(valor) || valor <= 0 || valor > 999999999.99
    || Math.abs(valor * 100 - Math.round(valor * 100)) > 0.00001)) erro('Informe motivo e valor positivo com até duas casas decimais.');
  return { competencia: `${ano}${String(mes).padStart(2, '0')}`, acao, observacao: observacao.trim() };
}
module.exports = { MOTIVOS, permitido, chave, aplicarImpedimentos, validarEntrada };
