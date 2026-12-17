'use client';

/**
 * Card "Empresa no eSocial": o cadastro do empregador (S-1000, S-1005, S-1010, S-1020)
 * é da EMPRESA e vai uma única vez — antes do pró-labore de qualquer sócio.
 */

import EsocialEventoCadastro from './EsocialEventoCadastro';

const STATUS_TABELA = {
  sucesso_201: { label: 'Enviado', cls: 'ok' },
  dispensado: { label: 'Já existe', cls: 'ok' },
  aguardando_101: { label: 'Processando', cls: 'warn' },
  erro: { label: 'Erro', cls: 'err' },
};

export function situacaoEmpresa(cadastro) {
  if (!cadastro) return { label: '—', cls: '' };
  if (cadastro.cadastroConcluido) return { label: 'Cadastrada ✓', cls: 'ok' };
  if (!cadastro.configuracao?.confirmada) return { label: 'Confirmar dados', cls: 'warn' };
  if (!cadastro.consulta?.realizada) return { label: 'Não verificada', cls: 'warn' };
  if (cadastro.consulta?.cenario === 'B' && cadastro.tabelas?.some((t) => t.concluido)) {
    return { label: 'Já cadastrada — falta completar', cls: 'warn' };
  }
  return { label: 'Falta enviar', cls: 'warn' };
}

function formatData(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function IconePredio() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 21h18M5 21V9l7-4 7 4v12M9 21v-7h6v7M8 10h.01M12 10h.01M16 10h.01" />
    </svg>
  );
}

export default function EsocialEmpresaCadastro({
  cadastro,
  loading,
  erro,
  sandbox,
  executando,
  onEditar,
  onVerificar,
  onEnviar,
  // evento aberto (clicar no S-1000, S-1005…) e envio de um evento só.
  empresaId,
  competencia,
  modoOperacao,
  eventoAberto,
  versaoEvento,
  onAbrirEvento,
  onEnviarEvento,
  onEventoSalvo,
}) {
  const situacao = situacaoEmpresa(cadastro);
  const cfg = cadastro?.configuracao || {};
  const consulta = cadastro?.consulta || {};
  const faltaEnviar = (cadastro?.tabelas || []).filter((t) => !t.concluido).length;
  const comErro = (cadastro?.tabelas || []).filter((t) => t.status === 'erro');

  let dica = '';
  if (cadastro && !cadastro.cadastroConcluido) {
    if (!cfg.confirmada) dica = 'Abra o S-1000, confira o início e a classificação e clique em Salvar.';
    else if (!sandbox && !cadastro.certificadoOk) dica = cadastro.certificadoMensagem || 'Certificado A1 da empresa não está apto.';
    else if (!consulta.realizada && !sandbox) dica = 'Verifique no eSocial (só leitura) ou envie direto: se a empresa já existir lá, o eSocial recusa e a plataforma marca “Já existe”.';
    else dica = `Falta enviar ${faltaEnviar} ${faltaEnviar === 1 ? 'evento' : 'eventos'} de cadastro. Clique em um evento para ver os campos e enviar só ele.`;
  }

  return (
    <section className="eso-empresa">
      <header className="eso-empresa__head">
        <div className="eso-empresa__titulo">
          <span className="eso-monthly__icon"><IconePredio /></span>
          <div>
            <h4>Empresa no eSocial</h4>
            <p>Cadastro do empregador — enviado uma única vez, antes do pró-labore dos sócios.</p>
          </div>
        </div>
        <span className={`ui-badge${situacao.cls ? ` ui-badge--${situacao.cls}` : ''}`}>{situacao.label}</span>
      </header>

      {erro && <div className="eso-monthly__message eso-monthly__message--error">{erro}</div>}
      {loading && !cadastro && <div className="eso-monthly__message">Carregando o cadastro da empresa…</div>}

      {cadastro && (
        <>
          <div className="eso-empresa__resumo">
            <span>Classificação <strong>{cfg.classTrib || '—'}</strong></span>
            <span>Início <strong>{cfg.iniValid || '—'}</strong></span>
            <span>CNAE <strong>{cfg.cnaePrep || '—'}</strong></span>
            <span>FPAS <strong>{cfg.fpas || '—'}</strong> · Terceiros <strong>{cfg.codTercs || '—'}</strong></span>
            <span>
              Verificação{' '}
              <strong>
                {consulta.realizada
                  ? `${consulta.cenarioLabel || 'feita'}${consulta.consultadoEm ? ` (${formatData(consulta.consultadoEm)})` : ''}`
                  : 'não feita'}
              </strong>
            </span>
          </div>

          <ul className="eso-empresa__tabelas">
            {cadastro.tabelas.map((t) => {
              const st = STATUS_TABELA[t.status] || { label: 'Pendente', cls: '' };
              const aberto = eventoAberto === t.id;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    className={`eso-empresa__tabela${aberto ? ' eso-empresa__tabela--aberta' : ''}`}
                    aria-expanded={aberto}
                    title={t.dispensadoMotivo || `Abrir ${t.titulo || t.id}: campos, regra e envio`}
                    onClick={() => onAbrirEvento?.(aberto ? null : t.id)}
                  >
                    <span className="eso-empresa__evento">{t.titulo || t.id}</span>
                    <span className={`ui-badge${st.cls ? ` ui-badge--${st.cls}` : ''}`}>
                      {st.label}{t.simulacao ? ' (simulação)' : ''}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          {/* resultado da verificação fica na tela (o toast some) com o próximo passo. */}
          {consulta.realizada && !consulta.semVerificacao && !cadastro.cadastroConcluido && (
            <div className="eso-empresa__verificado" role="status">
              <strong>
                ✓ Verificado no eSocial{consulta.consultadoEm ? ` em ${formatData(consulta.consultadoEm)}` : ''}:{' '}
                {consulta.cenario === 'B' ? 'a empresa já existe lá.' : 'a empresa ainda não está cadastrada.'}
              </strong>
              <p>
                {consulta.cenario === 'B'
                  ? 'Os eventos marcados “Já existe” não precisam ser enviados. Envie só os que estão pendentes.'
                  : !cfg.confirmada
                    ? 'Próximo passo: enviar o cadastro. Comece pelo S-1000 — confira os campos, clique em Salvar e depois em Enviar este evento.'
                    : 'Próximo passo: enviar o cadastro. Envie um evento por vez, começando pelo S-1000, ou use “Enviar todos”.'}
              </p>
              {consulta.cenario !== 'B' && !cadastro.tabelas.find((t) => t.id === 's1000')?.concluido && eventoAberto !== 's1000' && (
                <button type="button" className="fis-btn fis-btn--primary" onClick={() => onAbrirEvento?.('s1000')}>
                  Abrir S-1000
                </button>
              )}
            </div>
          )}

          {eventoAberto && (
            <EsocialEventoCadastro
              empresaId={empresaId}
              passoId={eventoAberto}
              competencia={competencia}
              modoOperacao={modoOperacao}
              s1000Aceito={!!cadastro.tabelas.find((t) => t.id === 's1000')?.concluido}
              executando={executando}
              versao={versaoEvento}
              onFechar={() => onAbrirEvento?.(null)}
              onEnviar={onEnviarEvento}
              onSalvo={onEventoSalvo}
            />
          )}

          {/* o motivo da recusa fica dentro do painel do evento; aqui só o aviso com atalho. */}
          {comErro.filter((t) => t.id !== eventoAberto).length > 0 && (
            <div className="eso-empresa__recusados" role="alert">
              <span>
                {comErro.length === 1 ? 'O eSocial recusou um evento:' : `O eSocial recusou ${comErro.length} eventos:`}
              </span>
              {comErro.filter((t) => t.id !== eventoAberto).map((t) => (
                <button key={t.id} type="button" className="fis-btn fis-btn--ghost" onClick={() => onAbrirEvento?.(t.id)}>
                  Ver o motivo — {t.titulo || t.id}
                </button>
              ))}
            </div>
          )}

          <div className="eso-empresa__rodape">
            <p>{cadastro.cadastroConcluido ? 'Pronto. O pró-labore de cada sócio já pode ser enviado.' : dica}</p>
            <div className="eso-empresa__acoes">
              <button type="button" className="fis-btn fis-btn--ghost" onClick={onEditar} disabled={!!executando}>
                Editar dados
              </button>
              {!cadastro.cadastroConcluido && (
                <>
                  <button type="button" className="fis-btn fis-btn--ghost" onClick={onVerificar} disabled={!!executando}>
                    {executando === 'verificar' ? 'Verificando…' : 'Verificar no eSocial'}
                  </button>
                  <button
                    type="button"
                    className="fis-btn fis-btn--primary"
                    onClick={onEnviar}
                    disabled={!!executando || !cadastro.podeEnviarCadastro}
                    title={cadastro.podeEnviarCadastro ? '' : dica}
                  >
                    {executando === 'enviar' ? 'Enviando…' : `Enviar todos (${faltaEnviar})`}
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
