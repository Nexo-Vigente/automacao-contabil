'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import './config-escritorio.css';

/**
 * Consultor IA — modelo + chave da plataforma (padrão) ou chave própria (opcional).
 * Se a página não passar initialConsultor, busca sozinho (não fica preso em «Carregando…»).
 */
export default function ConsultorIACard({ initialConsultor, aguardandoConfig = false, onSaved }) {
  const [loading, setLoading] = useState(!initialConsultor);
  const [salvando, setSalvando] = useState(false);
  const [editando, setEditando] = useState(true);
  const [jaSalvo, setJaSalvo] = useState(false);
  const [mostrarChavesProprias, setMostrarChavesProprias] = useState(false);
  const [testandoAnthropic, setTestandoAnthropic] = useState(false);
  const [testandoOpenai, setTestandoOpenai] = useState(false);
  /** @type {[{ok:boolean, mensagem:string}|null, Function]} */
  const [statusAnthropic, setStatusAnthropic] = useState(null);
  const [statusOpenai, setStatusOpenai] = useState(null);
  const [config, setConfig] = useState(initialConsultor || null);
  const [consultorModelo, setConsultorModelo] = useState('');
  const [consultorLimiteUsd, setConsultorLimiteUsd] = useState('');
  const [anthropicApiKey, setAnthropicApiKey] = useState('');
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [snapshot, setSnapshot] = useState(null);

  const aplicarConfig = useCallback((data, travar = false) => {
    if (!data) return;
    setConfig(data);
    setConsultorModelo(data.consultorModelo || '');
    setConsultorLimiteUsd(
      data.consultorLimiteUsd != null ? String(data.consultorLimiteUsd) : ''
    );
    const ch = data.chaves || {};
    setAnthropicApiKey(ch.anthropicApiKey || '');
    setOpenaiApiKey(ch.openaiApiKey || '');
    const temPropria = !!(ch.anthropicNoBanco || ch.openaiNoBanco);
    setMostrarChavesProprias(temPropria);
    const salvo = !!(data.consultorModelo || temPropria);
    setJaSalvo(salvo);
    if (travar && salvo) setEditando(false);
    setSnapshot({
      consultorModelo: data.consultorModelo || '',
      consultorLimiteUsd: data.consultorLimiteUsd != null ? String(data.consultorLimiteUsd) : '',
      anthropicApiKey: ch.anthropicApiKey || '',
      openaiApiKey: ch.openaiApiKey || '',
      mostrarChavesProprias: temPropria,
    });
  }, []);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await contabilService.getEscritorioConfig();
      if (data?.consultor) aplicarConfig(data.consultor, true);
    } catch (e) {
      notificarToast(e.message || 'Erro ao carregar consultor.', 'erro');
    } finally {
      setLoading(false);
    }
  }, [aplicarConfig]);

  useEffect(() => {
    if (aguardandoConfig) return;
    if (initialConsultor) {
      aplicarConfig(initialConsultor, true);
      setLoading(false);
      return;
    }
    carregar();
  }, [initialConsultor, aguardandoConfig, carregar, aplicarConfig]);

  const chaves = config?.chaves || {};
  const modelos = config?.modelosDisponiveis || [];
  const digitandoChavePropria = !!(anthropicApiKey.trim() || openaiApiKey.trim());
  const temChavePropriaNoBanco = !!(chaves.anthropicNoBanco || chaves.openaiNoBanco);
  const usandoPlataforma = !temChavePropriaNoBanco && !digitandoChavePropria;
  const mostrarLimite = temChavePropriaNoBanco || digitandoChavePropria || mostrarChavesProprias;

  async function handleSalvar(e) {
    e?.preventDefault?.();
    if (!editando) return;
    setSalvando(true);
    try {
      const payload = {
        consultorModelo: consultorModelo.trim(),
        anthropicApiKey: mostrarChavesProprias ? anthropicApiKey.trim() : '',
        openaiApiKey: mostrarChavesProprias ? openaiApiKey.trim() : '',
      };
      if (mostrarLimite) {
        payload.consultorLimiteUsd = consultorLimiteUsd === '' ? 0 : Number(consultorLimiteUsd);
      }
      // Voltou para plataforma: remove chaves do banco
      if (!mostrarChavesProprias) {
        if (chaves.anthropicNoBanco) payload.removerAnthropicKey = true;
        if (chaves.openaiNoBanco) payload.removerOpenaiKey = true;
      } else {
        if (!anthropicApiKey.trim() && chaves.anthropicNoBanco) {
          payload.removerAnthropicKey = true;
        }
        if (!openaiApiKey.trim() && chaves.openaiNoBanco) {
          payload.removerOpenaiKey = true;
        }
      }

      const data = await contabilService.salvarEscritorioConsultor(payload);
      aplicarConfig(data, true);
      notificarToast('Consultor salvo.');
      onSaved?.(data);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('escritorio-status-changed'));
      }
    } catch (err) {
      notificarToast(err.message || 'Erro ao salvar.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  function handleCancelar() {
    if (snapshot) {
      setConsultorModelo(snapshot.consultorModelo);
      setConsultorLimiteUsd(snapshot.consultorLimiteUsd);
      setAnthropicApiKey(snapshot.anthropicApiKey);
      setOpenaiApiKey(snapshot.openaiApiKey);
      setMostrarChavesProprias(!!snapshot.mostrarChavesProprias);
    }
    setEditando(false);
    notificarToast('Edição cancelada.');
  }

  async function handleTestar(provedor) {
    const chave = provedor === 'anthropic' ? anthropicApiKey.trim() : openaiApiKey.trim();
    if (!chave) {
      notificarToast(
        provedor === 'anthropic'
          ? 'Cole a chave Anthropic para testar.'
          : 'Cole a chave OpenAI para testar.',
        'erro'
      );
      return;
    }
    if (provedor === 'anthropic') setTestandoAnthropic(true);
    else setTestandoOpenai(true);
    try {
      const r = await contabilService.testarEscritorioConsultorChave({
        provedor,
        apiKey: chave,
      });
      const status = { ok: true, mensagem: r.mensagem || 'Conexão validada.' };
      if (provedor === 'anthropic') setStatusAnthropic(status);
      else setStatusOpenai(status);
      notificarToast(status.mensagem);
    } catch (err) {
      const status = { ok: false, mensagem: err.message || 'Falha no teste.' };
      if (provedor === 'anthropic') setStatusAnthropic(status);
      else setStatusOpenai(status);
      notificarToast(status.mensagem, 'erro');
    } finally {
      if (provedor === 'anthropic') setTestandoAnthropic(false);
      else setTestandoOpenai(false);
    }
  }

  const ocupado = salvando || testandoAnthropic || testandoOpenai;

  function StatusChave({ status }) {
    if (!status) return null;
    return (
      <p
        className={`cfg-chave-status ${status.ok ? 'cfg-chave-status--ok' : 'cfg-chave-status--erro'}`}
        role="status"
      >
        <span className="cfg-chave-status__dot" aria-hidden="true" />
        {status.ok ? `Validado — ${status.mensagem}` : status.mensagem}
      </p>
    );
  }

  return (
    <section className={`cfg-card${editando ? '' : ' cfg-card--somente-leitura'}`} aria-labelledby="cfg-consultor-title">
      <header className="cfg-card__head">
        <h2 id="cfg-consultor-title" className="cfg-card__title">
          Consultor IA
        </h2>
        <p className="cfg-card__sub">
          Escolha o modelo. Sem chave própria, o escritório usa a chave da plataforma.
        </p>
      </header>

      {loading ? (
        <p className="cfg-card__body esc-form__msg">Carregando…</p>
      ) : (
        <>
          <div className="cfg-card__body">
            <div className="esc-grid">
              <label className={`esc-field${mostrarLimite ? '' : ' esc-field--full'}`}>
                <span>Modelo</span>
                <select
                  className="ui-input"
                  value={consultorModelo}
                  onChange={(e) => setConsultorModelo(e.target.value)}
                  required
                  disabled={!editando}
                >
                  {(modelos.length ? modelos : [{ id: consultorModelo, rotulo: consultorModelo }]).map(
                    (m) => (
                      <option key={m.id} value={m.id}>
                        {m.rotulo || m.nome || m.id}
                      </option>
                    )
                  )}
                </select>
              </label>
              {mostrarLimite && (
                <label className="esc-field">
                  <span>Limite USD/mês (chave própria)</span>
                  <input
                    className="ui-input"
                    type="number"
                    min="0"
                    step="0.01"
                    value={consultorLimiteUsd}
                    onChange={(e) => setConsultorLimiteUsd(e.target.value)}
                    disabled={!editando}
                  />
                </label>
              )}
            </div>

            <div className="cfg-consultor-modo">
              <div
                className={`cfg-consultor-modo__badge${usandoPlataforma ? ' cfg-consultor-modo__badge--plat' : ' cfg-consultor-modo__badge--propia'}`}
              >
                {usandoPlataforma
                  ? 'Usando chave da plataforma'
                  : 'Usando chave própria do escritório'}
              </div>
              <p className="cfg-serpro-meta">
                {usandoPlataforma
                  ? 'O consumo entra no limite da plataforma. Opcional: use a chave do escritório para faturar direto na conta dele.'
                  : 'O consumo usa a API do escritório e o limite USD acima.'}
              </p>
              {editando && (
                <div className="cfg-consultor-modo__acoes">
                  {!mostrarChavesProprias ? (
                    <button
                      type="button"
                      className="ui-btn-ghost"
                      disabled={ocupado}
                      onClick={() => setMostrarChavesProprias(true)}
                    >
                      Usar minha chave
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="ui-btn-ghost"
                      disabled={ocupado}
                      onClick={() => {
                        setMostrarChavesProprias(false);
                        setAnthropicApiKey('');
                        setOpenaiApiKey('');
                        setStatusAnthropic(null);
                        setStatusOpenai(null);
                      }}
                    >
                      Voltar à chave da plataforma
                    </button>
                  )}
                </div>
              )}
            </div>

            {mostrarChavesProprias && (
              <div className="esc-grid cfg-consultor-chaves">
                <div className="esc-field esc-field--full cfg-chave-com-teste">
                  <label className="cfg-chave-com-teste__label" htmlFor="cfg-anthropic-key">
                    Anthropic
                  </label>
                  <div className="cfg-chave-com-teste__row">
                    <input
                      id="cfg-anthropic-key"
                      className="ui-input"
                      type="password"
                      value={anthropicApiKey}
                      onChange={(e) => {
                        setAnthropicApiKey(e.target.value);
                        setStatusAnthropic(null);
                      }}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={!editando}
                      placeholder={chaves.anthropicNoBanco ? 'Chave já salva — cole outra para trocar' : 'sk-ant-…'}
                    />
                    <button
                      type="button"
                      className="ui-btn-ghost cfg-chave-com-teste__btn"
                      disabled={ocupado || !anthropicApiKey.trim()}
                      onClick={() => handleTestar('anthropic')}
                    >
                      {testandoAnthropic ? 'Testando…' : 'Testar Anthropic'}
                    </button>
                  </div>
                  <StatusChave status={statusAnthropic} />
                </div>

                <div className="esc-field esc-field--full cfg-chave-com-teste">
                  <label className="cfg-chave-com-teste__label" htmlFor="cfg-openai-key">
                    OpenAI
                  </label>
                  <div className="cfg-chave-com-teste__row">
                    <input
                      id="cfg-openai-key"
                      className="ui-input"
                      type="password"
                      value={openaiApiKey}
                      onChange={(e) => {
                        setOpenaiApiKey(e.target.value);
                        setStatusOpenai(null);
                      }}
                      autoComplete="off"
                      spellCheck={false}
                      disabled={!editando}
                      placeholder={chaves.openaiNoBanco ? 'Chave já salva — cole outra para trocar' : 'sk-…'}
                    />
                    <button
                      type="button"
                      className="ui-btn-ghost cfg-chave-com-teste__btn"
                      disabled={ocupado || !openaiApiKey.trim()}
                      onClick={() => handleTestar('openai')}
                    >
                      {testandoOpenai ? 'Testando…' : 'Testar OpenAI'}
                    </button>
                  </div>
                  <StatusChave status={statusOpenai} />
                </div>
              </div>
            )}
          </div>

          <footer className="cfg-card__foot">
            {editando ? (
              <>
                <button
                  key="ia-salvar"
                  type="button"
                  className="ui-btn-primary"
                  disabled={ocupado}
                  onClick={handleSalvar}
                >
                  {salvando ? 'Salvando…' : 'Salvar'}
                </button>
                {jaSalvo && (
                  <button
                    key="ia-cancelar"
                    type="button"
                    className="ui-btn-ghost"
                    disabled={ocupado}
                    onClick={handleCancelar}
                  >
                    Cancelar
                  </button>
                )}
              </>
            ) : (
              <button
                key="ia-editar"
                type="button"
                className="ui-btn-ghost"
                disabled={ocupado}
                onClick={() => setEditando(true)}
              >
                Editar
              </button>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
