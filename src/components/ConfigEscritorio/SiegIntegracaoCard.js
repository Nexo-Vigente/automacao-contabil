'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import './config-escritorio.css';

/**
 * Chave da API SIEG do escritório (Cofre de XMLs).
 *
 * A chave é WRITE-ONLY: nunca volta do backend. Quando já existe, mostramos só
 * a máscara (••••••••1234) e o campo fica vazio até o usuário decidir trocar.
 *
 * A chave da SIEG EXPIRA (mín. 3 meses, máx. 5 anos, definido na criação) e a
 * SIEG não avisa — por isso a data é registrada aqui e destacada perto do fim.
 */
const NIVEIS = [
  { id: 'read', label: 'Somente leitura (recomendado)' },
  { id: 'write', label: 'Leitura e escrita' },
  { id: 'fullAccess', label: 'Acesso total' },
];

function formatarData(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('pt-BR');
}

function formatarDataHora(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

export default function SiegIntegracaoCard({ onSaved }) {
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [status, setStatus] = useState(null);
  const [editando, setEditando] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [nivelAcesso, setNivelAcesso] = useState('read');
  const [expiraEm, setExpiraEm] = useState('');

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await contabilService.getSiegStatus();
      setStatus(data);
      setNivelAcesso(data?.nivelAcesso || 'read');
      setExpiraEm(data?.expiraEm ? String(data.expiraEm).slice(0, 10) : '');
      setEditando(!data?.configurado);
    } catch (e) {
      notificarToast(e.message || 'Erro ao carregar a integração SIEG.', 'erro');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  async function salvar() {
    if (!apiKey.trim()) {
      notificarToast('Informe a chave da API SIEG.', 'erro');
      return;
    }
    setSalvando(true);
    try {
      const data = await contabilService.salvarSiegChave({
        apiKey: apiKey.trim(),
        nivelAcesso,
        expiraEm: expiraEm || null,
      });
      setStatus(data);
      setApiKey('');
      setEditando(false);
      notificarToast('Chave da SIEG salva.', 'sucesso');
      onSaved?.(data);
    } catch (e) {
      notificarToast(e.message || 'Erro ao salvar a chave.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function testar() {
    setTestando(true);
    try {
      const data = await contabilService.testarSiegConexao();
      setStatus((s) => ({ ...(s || {}), ...data }));
      notificarToast('Conexão com a SIEG funcionando.', 'sucesso');
    } catch (e) {
      // Recarrega para trazer o ultimoErro que o backend gravou.
      carregar();
      notificarToast(e.message || 'Falha ao conectar na SIEG.', 'erro');
    } finally {
      setTestando(false);
    }
  }

  async function remover() {
    setSalvando(true);
    try {
      const data = await contabilService.removerSiegChave();
      setStatus(data);
      setApiKey('');
      setEditando(true);
      notificarToast('Integração SIEG removida.', 'sucesso');
      onSaved?.(data);
    } catch (e) {
      notificarToast(e.message || 'Erro ao remover a integração.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  const configurado = !!status?.configurado;
  const validadeTexto = formatarData(status?.expiraEm);
  const ultimaValidacao = formatarDataHora(status?.ultimaValidacao);

  return (
    <section className={`cfg-card cfg-sieg-card${configurado && !editando ? ' cfg-card--somente-leitura' : ''}`} aria-labelledby="cfg-sieg-title">
      <header className="cfg-card__head">
        <h2 id="cfg-sieg-title" className="cfg-card__title">Integração SIEG</h2>
        <p className="cfg-card__sub">
          Puxa os XMLs do Cofre SIEG direto para o faturamento, sem baixar e subir pasta.
        </p>
      </header>

      {loading ? (
        <p className="cfg-card__body esc-form__msg">Carregando…</p>
      ) : (
        <>
          <div className="cfg-card__body">
            {status?.plataformaConfigurada === false && (
              <p className="esc-form__msg">
                A plataforma ainda não tem as credenciais da SIEG configuradas. Fale com o suporte.
              </p>
            )}

            {configurado && !editando ? (
              <div className="cfg-sieg-status">
                <p className="cfg-sieg-status__linha">
                  <span className="cfg-sieg-status__rotulo">Chave</span>
                  <code>{status.mascara}</code>
                </p>
                {status.nivelAcesso && (
                  <p className="cfg-sieg-status__linha">
                    <span className="cfg-sieg-status__rotulo">Nível</span>
                    {NIVEIS.find((n) => n.id === status.nivelAcesso)?.label || status.nivelAcesso}
                  </p>
                )}
                {validadeTexto && (
                  <p className={`cfg-sieg-status__linha${status.expirada ? ' cfg-sieg-status__linha--erro' : status.expirando ? ' cfg-sieg-status__linha--alerta' : ''}`}>
                    <span className="cfg-sieg-status__rotulo">Validade</span>
                    {status.expirada
                      ? `Expirou em ${validadeTexto} — gere uma chave nova na SIEG`
                      : status.expirando
                        ? `${validadeTexto} — faltam ${status.diasParaExpirar} dia(s)`
                        : validadeTexto}
                  </p>
                )}
                <p className="cfg-sieg-status__linha">
                  <span className="cfg-sieg-status__rotulo">Conexão</span>
                  {status.ultimoErro
                    ? <span className="cfg-sieg-status__erro">{status.ultimoErro}</span>
                    : ultimaValidacao
                      ? `Testada em ${ultimaValidacao}`
                      : 'Nunca testada'}
                </p>
              </div>
            ) : (
              <div className="esc-grid">
                <label className="esc-field esc-field--full">
                  <span>Chave da API (API Key)</span>
                  <input
                    type="password"
                    className="ui-input"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={configurado ? 'Digite a nova chave para substituir' : 'Cole aqui a chave gerada na SIEG'}
                    autoComplete="off"
                  />
                  <span className="esc-hint esc-hint--block">
                    Gerada no painel da SIEG em <strong>Minha Conta › Integrações API SIEG</strong>.
                    Precisa ser usuário administrador da conta.
                  </span>
                </label>

                <label className="esc-field">
                  <span>Nível de acesso</span>
                  <select className="ui-input" value={nivelAcesso} onChange={(e) => setNivelAcesso(e.target.value)}>
                    {NIVEIS.map((n) => <option key={n.id} value={n.id}>{n.label}</option>)}
                  </select>
                </label>

                <label className="esc-field">
                  <span>Validade da chave</span>
                  <input
                    type="date"
                    className="ui-input"
                    value={expiraEm}
                    onChange={(e) => setExpiraEm(e.target.value)}
                  />
                  <span className="esc-hint esc-hint--block">
                    A chave expira e a SIEG não avisa — anote a data escolhida na criação.
                  </span>
                </label>
              </div>
            )}
          </div>

          <footer className="cfg-card__foot">
            {configurado && !editando ? (
              <>
                <button type="button" className="ui-btn-primary" disabled={testando} onClick={testar}>
                  {testando ? 'Testando…' : 'Testar conexão'}
                </button>
                <button type="button" className="ui-btn-ghost" onClick={() => setEditando(true)}>
                  Trocar chave
                </button>
                <button type="button" className="ui-btn-ghost" disabled={salvando} onClick={remover}>
                  Remover integração
                </button>
              </>
            ) : (
              <>
                <button type="button" className="ui-btn-primary" disabled={salvando} onClick={salvar}>
                  {salvando ? 'Salvando…' : 'Salvar chave'}
                </button>
                {configurado && (
                  <button type="button" className="ui-btn-ghost" onClick={() => { setEditando(false); setApiKey(''); }}>
                    Cancelar
                  </button>
                )}
              </>
            )}
          </footer>
        </>
      )}
    </section>
  );
}
