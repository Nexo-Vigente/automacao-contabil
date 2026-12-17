'use client';

import { useState, useEffect, useCallback } from 'react';
import contabilService from '@/services/contabilService';
import { notificarToast } from '@/components/Toast/Toast';
import './config-escritorio.css';

function aplicarTelegramConfig(data, setters) {
  setters.setConfig(data);
  setters.setBotToken(data.botToken || '');
  setters.setChatId(data.chatId || '');
  setters.setRoboAtivo(!!data.roboAtivo);
  setters.setNotificacoesAtivo(!!data.notificacoesAtivo);
  setters.setNoticiasAtivo(!!data.noticiasAtivo);
}

function temCadastroTelegram(data) {
  return !!(data?.botToken || data?.chatId || data?.tokenConfigurado);
}

export default function TelegramRoboCard({ initialTelegram, aguardandoConfig = false, onSaved }) {
  const [loading, setLoading] = useState(!initialTelegram);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [editando, setEditando] = useState(true);
  const [jaSalvo, setJaSalvo] = useState(false);
  const [config, setConfig] = useState(initialTelegram || null);
  const [botToken, setBotToken] = useState(initialTelegram?.botToken || '');
  const [chatId, setChatId] = useState(initialTelegram?.chatId || '');
  const [roboAtivo, setRoboAtivo] = useState(!!initialTelegram?.roboAtivo);
  const [notificacoesAtivo, setNotificacoesAtivo] = useState(!!initialTelegram?.notificacoesAtivo);
  const [noticiasAtivo, setNoticiasAtivo] = useState(!!initialTelegram?.noticiasAtivo);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await contabilService.getTelegramConfig();
      aplicarTelegramConfig(data, {
        setConfig,
        setBotToken,
        setChatId,
        setRoboAtivo,
        setNotificacoesAtivo,
        setNoticiasAtivo,
      });
      const salvo = temCadastroTelegram(data);
      setJaSalvo(salvo);
      setEditando(!salvo);
    } catch (e) {
      notificarToast(e.message || 'Erro ao carregar robô.', 'erro');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (aguardandoConfig) return;
    if (initialTelegram) {
      aplicarTelegramConfig(initialTelegram, {
        setConfig,
        setBotToken,
        setChatId,
        setRoboAtivo,
        setNotificacoesAtivo,
        setNoticiasAtivo,
      });
      const salvo = temCadastroTelegram(initialTelegram);
      setJaSalvo(salvo);
      setEditando(!salvo);
      setLoading(false);
      return;
    }
    carregar();
  }, [initialTelegram, aguardandoConfig, carregar]);

  async function handleSalvar() {
    setSalvando(true);
    try {
      const payload = {
        chatId,
        roboAtivo,
        notificacoesAtivo,
        noticiasAtivo,
        botToken: botToken.trim(),
      };
      const data = await contabilService.salvarTelegramConfig(payload);
      aplicarTelegramConfig(data, {
        setConfig,
        setBotToken,
        setChatId,
        setRoboAtivo,
        setNotificacoesAtivo,
        setNoticiasAtivo,
      });
      setJaSalvo(true);
      setEditando(false);
      notificarToast('Robô salvo.');
      onSaved?.(data);
    } catch (e) {
      notificarToast(e.message || 'Erro ao salvar.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function handleCancelar() {
    await carregar();
    notificarToast('Edição cancelada.');
  }

  async function handleTeste() {
    if (editando) {
      notificarToast('Salve antes de enviar o teste.', 'erro');
      return;
    }
    setTestando(true);
    try {
      await contabilService.testarTelegramRobo();
      const partes = [];
      if (notificacoesAtivo) partes.push('obrigações');
      if (noticiasAtivo) partes.push('notícias');
      notificarToast(
        partes.length
          ? `Teste enviado (${partes.join(' + ')}). Verifique o Telegram.`
          : 'Mensagem de teste enviada. Verifique o Telegram.'
      );
    } catch (e) {
      notificarToast(e.message || 'Falha no teste.', 'erro');
    } finally {
      setTestando(false);
    }
  }

  return (
    <section className={`cfg-card${editando ? '' : ' cfg-card--somente-leitura'}`} aria-labelledby="cfg-telegram-title">
      <header className="cfg-card__head">
        <h2 id="cfg-telegram-title" className="cfg-card__title">
          Robô de obrigações
        </h2>
        <p className="cfg-card__sub">
          Avisos no Telegram: obrigações e, se quiser, notícias do Radar Contábil.
        </p>
      </header>

      {loading ? (
        <p className="cfg-card__body esc-form__msg">Carregando…</p>
      ) : (
        <div className="cfg-card__body">
          <div className="cfg-tg-field">
            <label htmlFor="cfg-tg-bot-token">Token do bot</label>
            <input
              id="cfg-tg-bot-token"
              type="text"
              className="ui-input"
              value={botToken}
              onChange={(e) => setBotToken(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={!editando}
            />
          </div>

          <div className="cfg-tg-field">
            <label htmlFor="cfg-tg-chat-id">Seu Chat ID</label>
            <input
              id="cfg-tg-chat-id"
              type="text"
              className="ui-input"
              value={chatId}
              onChange={(e) => setChatId(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              disabled={!editando}
            />
            <p className="cfg-tg-hint">
              Abra o bot no Telegram, envie /start e informe o Chat ID aqui.
            </p>
          </div>

          <label className="cfg-tg-check">
            <input
              type="checkbox"
              checked={roboAtivo}
              onChange={(e) => setRoboAtivo(e.target.checked)}
              disabled={!editando}
            />
            Ligar robô do escritório (envio automático de obrigações)
          </label>

          <label className="cfg-tg-check">
            <input
              type="checkbox"
              checked={notificacoesAtivo}
              onChange={(e) => setNotificacoesAtivo(e.target.checked)}
              disabled={!editando}
            />
            Quero receber obrigações no Telegram
          </label>

          <label className="cfg-tg-check">
            <input
              type="checkbox"
              checked={noticiasAtivo}
              onChange={(e) => setNoticiasAtivo(e.target.checked)}
              disabled={!editando}
            />
            Quero receber notícias (Radar Contábil) no Telegram
          </label>
        </div>
      )}

      <footer className="cfg-card__foot">
        {editando ? (
          <>
            <button
              key="tg-salvar"
              type="button"
              className="ui-btn-primary"
              disabled={salvando || loading}
              onClick={handleSalvar}
            >
              {salvando ? 'Salvando…' : 'Salvar'}
            </button>
            {jaSalvo && (
              <button
                key="tg-cancelar"
                type="button"
                className="ui-btn-ghost"
                disabled={salvando || loading}
                onClick={handleCancelar}
              >
                Cancelar
              </button>
            )}
          </>
        ) : (
          <>
            <button
              key="tg-editar"
              type="button"
              className="ui-btn-ghost"
              disabled={testando || loading}
              onClick={() => setEditando(true)}
            >
              Editar
            </button>
            <button
              key="tg-testar"
              type="button"
              className="ui-btn-primary"
              disabled={testando || loading}
              onClick={handleTeste}
            >
              {testando ? 'Enviando…' : 'Enviar teste'}
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
