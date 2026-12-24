'use client';

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import contabilService from '@/services/contabilService';
import ConfirmModal from '@/components/ConfirmModal/ConfirmModal';
import { notificarToast } from '@/components/Toast/Toast';
import './CpsModals.css';
import './CertificadoModal.css';

function formatDataIso(d) {
  if (!d) return '—';
  try {
    return new Date(d).toLocaleDateString('pt-BR');
  } catch {
    return '—';
  }
}

/** "RAZÃO SOCIAL:12345678000199" (CN do e-CNPJ) → nome e CNPJ separados. */
function separarTitular(titular) {
  const t = String(titular || '').trim();
  const m = t.match(/^(.*?):(\d{11,14})$/);
  if (!m) return { nome: t, doc: '' };
  const d = m[2];
  const doc = d.length === 14
    ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
    : d;
  return { nome: m[1].trim(), doc };
}

function IconeCertificado() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const b64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(b64);
    };
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

export default function CertificadoModal({
  open,
  onClose,
  empresaId,
  statusInicial,
  onSaved,
}) {
  const [mounted, setMounted] = useState(false);
  const [arquivo, setArquivo] = useState(null);
  const [senha, setSenha] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [removendo, setRemovendo] = useState(false);
  const [confirmRemover, setConfirmRemover] = useState(false);
  const [erro, setErro] = useState('');
  const [status, setStatus] = useState(statusInicial || { configurado: false });

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    setArquivo(null);
    setSenha('');
    setErro('');
    setStatus(statusInicial || { configurado: false });
  }, [open, statusInicial, empresaId]);

  async function handleSalvar(e) {
    e.preventDefault();
    if (!arquivo) {
      setErro('Selecione o arquivo .pfx ou .p12.');
      return;
    }
    if (!senha.trim()) {
      setErro('Informe a senha do certificado.');
      return;
    }
    setSalvando(true);
    setErro('');
    try {
      const pfxBase64 = await readFileAsBase64(arquivo);
      const res = await contabilService.salvarCertificadoEmpresa(empresaId, {
        pfxBase64,
        senha: senha.trim(),
      });
      setStatus(res);
      onSaved?.(res);
      setArquivo(null);
      setSenha('');
      notificarToast(
        res?.validoAte
          ? `Certificado salvo — válido até ${formatDataIso(res.validoAte)}.`
          : 'Certificado salvo.',
      );
    } catch (err) {
      notificarToast(err.message || 'Erro ao salvar certificado.', 'erro');
    } finally {
      setSalvando(false);
    }
  }

  async function confirmarRemover() {
    setConfirmRemover(false);
    setRemovendo(true);
    setErro('');
    try {
      await contabilService.removerCertificadoEmpresa(empresaId);
      const vazio = { configurado: false };
      setStatus(vazio);
      onSaved?.(vazio);
      notificarToast('Certificado removido.');
    } catch (err) {
      notificarToast(err.message || 'Erro ao remover certificado.', 'erro');
    } finally {
      setRemovendo(false);
    }
  }

  if (!open || !mounted) return null;

  return createPortal(
    <>
    <ConfirmModal
      open={confirmRemover}
      title="Remover certificado"
      message="Remover o certificado digital desta empresa?"
      detail="Será necessário enviar um novo arquivo .pfx para NFS-e e integrações."
      confirmLabel="Remover"
      cancelLabel="Cancelar"
      variant="danger"
      loading={removendo}
      onConfirm={confirmarRemover}
      onCancel={() => setConfirmRemover(false)}
    />
    <div className="cps-modals-backdrop" onClick={onClose}>
      <div className="cert-modal" onClick={(e) => e.stopPropagation()}>
        <header className="cert-modal__header">
          <h2 className="cert-modal__title">Certificado digital A1</h2>
          <button type="button" className="cert-modal__close" onClick={onClose} aria-label="Fechar">
            ×
          </button>
        </header>

        <p className="cert-modal__hint">
          Arquivo <strong>.pfx</strong> ou <strong>.p12</strong> da empresa (e-CNPJ). Usado para NFS-e e integrações que exijam o certificado do prestador.
        </p>

        {status?.configurado && (() => {
          const { nome, doc } = separarTitular(status.titular);
          const alerta = status.expirado || status.cnpjOk === false;
          const aviso = !alerta && status.venceEmBreve;
          const estado = status.expirado ? 'Expirado' : status.cnpjOk === false ? 'CNPJ divergente' : aviso ? 'Vence em breve' : 'Ativo';
          return (
            <div className={`cert-modal__status${alerta ? ' cert-modal__status--erro' : aviso ? ' cert-modal__status--aviso' : ' cert-modal__status--ok'}`}>
              <span className="cert-modal__status-icone"><IconeCertificado /></span>
              <div className="cert-modal__status-corpo">
                <div className="cert-modal__status-topo">
                  <strong>Certificado cadastrado</strong>
                  <span className="cert-modal__chip">{estado}</span>
                </div>
                {nome ? <p className="cert-modal__status-nome">{nome}</p> : null}
                <dl className="cert-modal__status-dados">
                  {doc ? (<><dt>CNPJ</dt><dd>{doc}</dd></>) : null}
                  <dt>Válido até</dt><dd>{formatDataIso(status.validoAte)}</dd>
                </dl>
                {status.cnpjOk === false && (
                  <p className="cert-modal__status-alerta">O CNPJ do certificado não confere com o da empresa.</p>
                )}
              </div>
            </div>
          );
        })()}

        <form className="cert-modal__form" onSubmit={handleSalvar}>
          <div className="cert-modal__label">
            <span>{status?.configurado ? 'Trocar por outro certificado' : 'Arquivo do certificado'}</span>
            <label className={`cert-modal__arquivo${arquivo ? ' cert-modal__arquivo--escolhido' : ''}`}>
              <input
                type="file"
                accept=".pfx,.p12,application/x-pkcs12"
                onChange={(e) => { setArquivo(e.target.files?.[0] || null); setErro(''); }}
              />
              <span className="cert-modal__arquivo-botao">Escolher arquivo</span>
              <span className="cert-modal__arquivo-nome">{arquivo ? arquivo.name : 'Nenhum arquivo .pfx ou .p12 escolhido'}</span>
            </label>
          </div>
          <label className="cert-modal__label">
            <span>Senha do certificado</span>
            <input
              className="ui-input"
              type="password"
              value={senha}
              onChange={(e) => { setSenha(e.target.value); setErro(''); }}
              autoComplete="new-password"
              placeholder="Senha do .pfx"
            />
          </label>

          {erro && <p className="cert-modal__erro">{erro}</p>}

          <div className="cert-modal__actions">
            {status?.configurado && (
              <button
                type="button"
                className="cert-modal__btn cert-modal__btn--danger"
                onClick={() => setConfirmRemover(true)}
                disabled={removendo || salvando}
              >
                {removendo ? 'Removendo…' : 'Remover certificado'}
              </button>
            )}
            <button
              type="button"
              className="cert-modal__btn cert-modal__btn--ghost"
              onClick={onClose}
              disabled={salvando}
            >
              Fechar
            </button>
            <button
              type="submit"
              className="cert-modal__btn cert-modal__btn--primary"
              disabled={salvando || !arquivo}
            >
              {salvando ? 'Salvando…' : status?.configurado ? 'Substituir certificado' : 'Salvar certificado'}
            </button>
          </div>
        </form>
      </div>
    </div>
    </>,
    document.body
  );
}
