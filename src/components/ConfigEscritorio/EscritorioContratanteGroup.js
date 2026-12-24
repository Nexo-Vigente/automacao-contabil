'use client';

/**
 * Conexão Receita — só o que a API precisa:
 * chave, senha, certificado .pfx, senha do cert, ambiente.
 * CNPJ vem dos Dados do escritório (não se cadastra aqui).
 */
import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import { formatCnpj, readFileAsBase64, formatDataIso } from './escritorio-form-utils';
import './config-escritorio.css';

const AMBIENTES = [
  {
    value: 'mock',
    label: 'Simulado',
    labelSelect: 'Simulado (mock local)',
    hint: 'Não chama a Receita e não gera custo. Respostas de exemplo, só para conhecer as telas.',
    badgeClass: 'cfg-ambiente-badge--simulado',
  },
  {
    value: 'trial',
    label: 'Testes',
    labelSelect: 'Testes (trial da Receita)',
    hint: 'Autentica de verdade no ambiente de testes oficiais da Receita.',
    badgeClass: 'cfg-ambiente-badge--testes',
  },
  {
    value: 'producao',
    label: 'Produção',
    labelSelect: 'Produção (Receita real)',
    hint: 'Fala com a Receita de verdade e gera custo por consulta. Só libera com a conexão completa.',
    badgeClass: 'cfg-ambiente-badge--producao',
  },
];

function metaAmbiente(value) {
  return AMBIENTES.find((a) => a.value === value) || AMBIENTES[0];
}

function IconeOlho({ visivel }) {
  if (visivel) {
    return (
      <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
        <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
        <line x1="1" y1="1" x2="23" y2="23" />
      </svg>
    );
  }
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export default function EscritorioContratanteGroup({ onSaved, onStatusChange }) {
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [teste, setTeste] = useState(null);
  const [temCertificado, setTemCertificado] = useState(false);
  const [certArquivoHint, setCertArquivoHint] = useState('');
  const [certInfo, setCertInfo] = useState(null);
  const [possuiSecretSalvo, setPossuiSecretSalvo] = useState(false);
  const [jaCadastrado, setJaCadastrado] = useState(false);
  const [editando, setEditando] = useState(true);
  const [ambienteSalvo, setAmbienteSalvo] = useState('mock');

  const [cnpjEscritorio, setCnpjEscritorio] = useState('');
  const [razaoEscritorio, setRazaoEscritorio] = useState('');
  const [temDadosEscritorio, setTemDadosEscritorio] = useState(false);

  const [consumerKey, setConsumerKey] = useState('');
  const [consumerSecret, setConsumerSecret] = useState('');
  const [arquivoCert, setArquivoCert] = useState(null);
  const [senhaCert, setSenhaCert] = useState('');
  const [ambiente, setAmbiente] = useState('mock');
  const [mostrarSecret, setMostrarSecret] = useState(true);
  const [mostrarSenha, setMostrarSenha] = useState(true);

  // Produção só libera com tudo preenchido: chave, senha, certificado e senha do certificado.
  const conexaoCompleta = !!(
    consumerKey.trim()
    && (consumerSecret.trim() || possuiSecretSalvo)
    && (arquivoCert ? senhaCert.trim() : temCertificado)
  );
  // "Testes" (trial) só aparece se já estava salvo assim; não é mais oferecido.
  const ambientesVisiveis = AMBIENTES.filter((a) => a.value !== 'trial' || ambienteSalvo === 'trial');

  useEffect(() => {
    if (editando && ambiente !== 'mock' && !conexaoCompleta) setAmbiente('mock');
  }, [editando, ambiente, conexaoCompleta]);

  const avisarStatus = useCallback(
    (conexaoValidada, amb) => {
      onStatusChange?.({
        conexaoValidada: !!conexaoValidada,
        ambiente: amb || ambienteSalvo,
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ambienteSalvo],
  );

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const [form, marca] = await Promise.all([
        contabilService.getEscritorioFormulario(),
        contabilService.getEscritorioMarca().catch(() => null),
      ]);
      const amb = form.ambiente || 'mock';
      setAmbiente(amb);
      setAmbienteSalvo(amb);

      const cnpjDados = marca?.cnpj || form.cnpj || '';
      const razaoDados = marca?.razaoSocial || form.razaoSocial || '';
      setCnpjEscritorio(formatCnpj(cnpjDados));
      setRazaoEscritorio(razaoDados);
      setTemDadosEscritorio(String(cnpjDados).replace(/\D/g, '').length === 14);

      let validada = false;
      if (form.conexaoValidada && form.ultimoTeste) {
        setTeste({
          ok: true,
          ambiente: form.ultimoTeste.ambiente,
          mensagem: form.ultimoTeste.mensagem || 'Conexão validada.',
        });
        validada = true;
      } else if (
        form.ultimoTeste
        && form.ultimoTeste.ambiente === amb
        && form.ultimoTeste.ok === false
      ) {
        setTeste({
          ok: false,
          ambiente: form.ultimoTeste.ambiente,
          mensagem: form.ultimoTeste.mensagem || 'Conexão não validada.',
        });
      } else {
        setTeste(null);
      }

      setPossuiSecretSalvo(!!form.consumerSecret);
      const temSerpro = !!(form.temCertificado || form.consumerKey);
      if (temSerpro) {
        setJaCadastrado(true);
        setEditando(false);
        setConsumerKey(form.consumerKey || '');
        setConsumerSecret(form.consumerSecret || '');
        setSenhaCert(form.senhaCertificado || '');
        setTemCertificado(!!form.temCertificado);
        setCertArquivoHint('');
        setCertInfo({ titular: form.certTitular, validoAte: form.certValidoAte });
      } else {
        setJaCadastrado(false);
        setEditando(true);
        setTemCertificado(false);
        setCertInfo(null);
      }
      onStatusChange?.({ conexaoValidada: validada, ambiente: amb });
    } catch (err) {
      notificarToast(err.message || 'Erro ao carregar conexão Receita.', 'erro');
    } finally {
      setCarregando(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  useEffect(() => {
    function onDados() {
      carregar();
    }
    window.addEventListener('escritorio-dados-changed', onDados);
    return () => window.removeEventListener('escritorio-dados-changed', onDados);
  }, [carregar]);

  async function handleSalvar(e) {
    e.preventDefault();
    if (!editando) return;
    if (ambiente !== 'mock' && !conexaoCompleta) {
      notificarToast('Complete a conexão antes de salvar o ambiente.', 'erro');
      return;
    }
    if (!temDadosEscritorio) {
      notificarToast('Salve primeiro os Dados do escritório (CNPJ).', 'erro');
      return;
    }
    setSalvando(true);
    const ambienteAnterior = ambienteSalvo;
    try {
      let pfxBase64;
      if (arquivoCert) pfxBase64 = await readFileAsBase64(arquivoCert);
      const res = await contabilService.salvarEscritorio({
        consumerKey: consumerKey.trim(),
        consumerSecret: consumerSecret.trim() || undefined,
        pfxBase64,
        senhaCertificado: senhaCert.trim() || undefined,
        ambiente,
      });
      setPossuiSecretSalvo(!!consumerSecret.trim() || possuiSecretSalvo);
      setTemCertificado(!!arquivoCert || temCertificado);
      setArquivoCert(null);
      setCertArquivoHint('');
      if (res?.certificado) {
        setCertInfo({ titular: res.certificado.titular, validoAte: res.certificado.validoAte });
      }
      setAmbienteSalvo(ambiente);
      setJaCadastrado(true);
      setEditando(false);
      const mesmoAmbienteTestado = teste?.ok && teste?.ambiente === ambiente;
      if (!mesmoAmbienteTestado) {
        setTeste(null);
        avisarStatus(false, ambiente);
      } else {
        avisarStatus(true, ambiente);
      }
      notificarToast('Conexão Receita salva. Agora clique em Testar.');
      onSaved?.(res);
      if (ambiente !== ambienteAnterior) {
        // Trocou Simulado ↔ Produção: cada ambiente é uma plataforma à parte.
        contabilService.clearTenantRuntimeCaches();
        window.location.reload();
      }
    } catch (err) {
      notificarToast(err.message || 'Erro ao salvar.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function handleTestar() {
    if (editando) {
      notificarToast('Salve a conexão antes de testar.', 'erro');
      return;
    }
    setTestando(true);
    try {
      await contabilService.salvarEscritorioAmbiente(ambienteSalvo, false);
      const res = await contabilService.testarEscritorioConexao();
      const t = res?.teste || null;
      setTeste(t);
      avisarStatus(!!t?.ok, ambienteSalvo);
      if (t?.ok) notificarToast(t.mensagem || 'Conexão OK.');
      else notificarToast(t?.mensagem || 'Falha na conexão.', 'erro');
      onSaved?.(res);
    } catch (err) {
      setTeste({ ok: false, mensagem: err.message });
      avisarStatus(false, ambienteSalvo);
      notificarToast(err.message || 'Erro ao testar conexão.', 'erro');
    } finally {
      setTestando(false);
    }
  }

  if (carregando) {
    return (
      <section className="cfg-card" aria-labelledby="cfg-serpro-loading">
        <header className="cfg-card__head">
          <h2 id="cfg-serpro-loading" className="cfg-card__title">Conexão Receita</h2>
        </header>
        <p className="cfg-card__body esc-form__msg">Carregando…</p>
      </section>
    );
  }

  const conectado = !!(teste?.ok);
  const ambienteExibido = editando ? ambiente : ambienteSalvo;
  const ambienteMeta = metaAmbiente(ambienteExibido);
  const ambienteSalvoMeta = metaAmbiente(ambienteSalvo);

  return (
    <section className={`cfg-card cfg-card--escritorio${editando ? '' : ' cfg-card--somente-leitura'}`} aria-labelledby="cfg-serpro-title">
      <header className="cfg-card__head">
        <div>
          <h2 id="cfg-serpro-title" className="cfg-card__title">
            Conexão Receita
          </h2>
          <p className="cfg-card__sub">
            Credenciais de acesso à Receita Federal. O CNPJ vem dos Dados do escritório.
          </p>
        </div>
        <span className={`cfg-ambiente-badge ${ambienteSalvoMeta.badgeClass}`}>
          {conectado ? `Validada · ${ambienteSalvoMeta.label}` : `Ativo: ${ambienteSalvoMeta.label}`}
        </span>
      </header>

      <form onSubmit={handleSalvar}>
        <div className="cfg-card__body">
          <div className="cfg-readonly-grid" style={{ marginBottom: 16 }}>
            <div className="cfg-readonly-item">
              <span>CNPJ (dos Dados)</span>
              <strong>{cnpjEscritorio || '—'}</strong>
            </div>
            <div className="cfg-readonly-item">
              <span>Razão (dos Dados)</span>
              <strong>{razaoEscritorio || '—'}</strong>
            </div>
          </div>

          {!temDadosEscritorio && (
            <p className="cfg-serpro-meta" style={{ marginBottom: 12 }}>
              Salve o card <b>Dados do escritório</b> antes (CNPJ). Sem isso a Receita não autentica.
            </p>
          )}

          <h3 className="esc-sec__title">O que precisa para conectar</h3>
          <ul className="cfg-ambiente-glossario" style={{ marginBottom: 14 }}>
            <li><strong>CNPJ</strong> — puxado dos Dados (não digita de novo)</li>
            <li><strong>Chave + senha</strong> — acesso ao contrato com a Receita</li>
            <li><strong>Certificado .pfx + senha</strong> — e-CNPJ do escritório</li>
            <li><strong>Ambiente</strong> — simulado ou produção</li>
          </ul>

          <div className="esc-grid">
            <label className="esc-field esc-field--full">
              <span>Chave de acesso</span>
              <input
                className="ui-input"
                value={consumerKey}
                onChange={(e) => setConsumerKey(e.target.value)}
                required
                autoComplete="off"
                disabled={!editando || !temDadosEscritorio}
              />
            </label>
            <label className="esc-field esc-field--full">
              <span>Senha de acesso</span>
              <div className="esc-password-wrap">
                <input
                  className="ui-input esc-password-wrap__input"
                  type={mostrarSecret ? 'text' : 'password'}
                  value={consumerSecret}
                  onChange={(e) => setConsumerSecret(e.target.value)}
                  autoComplete="off"
                  disabled={!editando || !temDadosEscritorio}
                />
                <button type="button" className="esc-password-toggle" onClick={() => setMostrarSecret((v) => !v)} aria-label="Mostrar ou ocultar" disabled={!editando}>
                  <IconeOlho visivel={mostrarSecret} />
                </button>
              </div>
            </label>
          </div>

          {temCertificado && certInfo?.validoAte && (
            <p className="esc-cert-info">
              Certificado: {certInfo.titular || '—'} · válido até {formatDataIso(certInfo.validoAte)}
            </p>
          )}

          <div className="esc-grid" style={{ marginTop: 12 }}>
            <label className="esc-field esc-field--full">
              <span>Arquivo do certificado (.pfx)</span>
              <input
                type="file"
                accept=".pfx,.p12"
                disabled={!editando || !temDadosEscritorio}
                onChange={(e) => {
                  setArquivoCert(e.target.files?.[0] || null);
                  setCertArquivoHint('');
                }}
              />
              {(arquivoCert?.name || certArquivoHint) && (
                <em className="esc-hint esc-hint--file">{arquivoCert?.name || certArquivoHint}</em>
              )}
            </label>
            <label className="esc-field">
              <span>Senha do certificado</span>
              <div className="esc-password-wrap">
                <input
                  className="ui-input esc-password-wrap__input"
                  type={mostrarSenha ? 'text' : 'password'}
                  value={senhaCert}
                  onChange={(e) => setSenhaCert(e.target.value)}
                  autoComplete="off"
                  disabled={!editando || !temDadosEscritorio}
                />
                <button type="button" className="esc-password-toggle" onClick={() => setMostrarSenha((v) => !v)} aria-label="Mostrar ou ocultar" disabled={!editando}>
                  <IconeOlho visivel={mostrarSenha} />
                </button>
              </div>
            </label>
          </div>

          <h3 className="esc-sec__title" style={{ marginTop: 18 }}>Ambiente</h3>
          <ul className="cfg-ambiente-glossario">
            <li><strong>Simulado</strong> = não fala com a Receita · sem custo</li>
            <li><strong>Produção</strong> = Receita real · libera só com chave, senha e certificado preenchidos</li>
          </ul>
          {editando ? (
            <label className="esc-field" style={{ marginTop: 10 }}>
              <span>Escolher ambiente</span>
              <select
                className="ui-input"
                value={ambiente}
                onChange={(e) => setAmbiente(e.target.value)}
                disabled={!temDadosEscritorio}
              >
                {ambientesVisiveis.map((a) => (
                  <option key={a.value} value={a.value} disabled={a.value !== 'mock' && !conexaoCompleta}>
                    {a.value !== 'mock' && !conexaoCompleta ? `${a.labelSelect} — preencha a conexão` : a.labelSelect}
                  </option>
                ))}
              </select>
              <em className="esc-hint">{ambienteMeta.hint}</em>
            </label>
          ) : (
            <p className="cfg-serpro-meta" style={{ marginTop: 8 }}>
              Ambiente salvo: <b>{ambienteSalvoMeta.label}</b> — {ambienteSalvoMeta.hint}
            </p>
          )}

          {teste && (
            <p className={`cfg-serpro-meta${teste.ok ? '' : ' cfg-serpro-meta--erro'}`} style={{ marginTop: 12 }}>
              {teste.ok ? '✓' : '✗'} {teste.mensagem}
            </p>
          )}
        </div>

        <div className="cfg-card__foot">
          <div className="esc-form__foot-actions">
            {editando ? (
              <>
                {jaCadastrado && (
                  <button type="button" className="ui-btn-ghost" onClick={() => carregar()}>
                    Cancelar
                  </button>
                )}
                <button type="submit" className="ui-btn-primary" disabled={salvando || !temDadosEscritorio || (ambiente !== 'mock' && !conexaoCompleta)}>
                  {salvando ? 'Salvando…' : 'Salvar conexão'}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="ui-btn-ghost" onClick={() => setEditando(true)}>
                  Editar
                </button>
                <button type="button" className="ui-btn-primary" onClick={handleTestar} disabled={testando}>
                  {testando ? 'Testando…' : 'Testar conexão'}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
    </section>
  );
}
