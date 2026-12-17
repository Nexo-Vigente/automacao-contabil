'use client';

/**
 * Toast global — aviso flutuante no canto inferior direito, acima do rodapé.
 * API `notificarToast(msg, tipo)` via CustomEvent.
 *
 *   import { notificarToast } from '@/components/Toast/Toast';
 *   notificarToast('Escritório salvo.');
 *   notificarToast('Falha ao salvar.', 'erro');
 *   notificarToast('Gastou R$ 0,48…', 'serpro');
 *
 * <ToastHost /> montado em ClientLayout.
 */
import { useEffect, useState } from 'react';
import './Toast.css';

const EVENTO = 'ci-toast';
const DURACAO_MS = 4000;
const DURACAO_SERPRO_MS = 6500;

const TIPOS = new Set(['sucesso', 'erro', 'serpro', 'indisponivel']);

function tituloTipo(tipo) {
  if (tipo === 'erro') return 'Erro';
  if (tipo === 'serpro') return 'Consumo Serpro';
  if (tipo === 'indisponivel') return 'Serpro indisponível';
  return 'Pronto';
}

export function notificarToast(mensagem, tipo = 'sucesso') {
  if (typeof window === 'undefined' || !mensagem) return;
  const t = TIPOS.has(tipo) ? tipo : 'sucesso';
  window.dispatchEvent(
    new CustomEvent(EVENTO, { detail: { mensagem: String(mensagem), tipo: t } })
  );
}

export default function ToastHost() {
  const [itens, setItens] = useState([]);

  useEffect(() => {
    let seq = 0;
    function onToast(e) {
      const id = `t${Date.now()}_${seq++}`;
      const { mensagem, tipo: tipoRaw } = e.detail || {};
      if (!mensagem) return;
      const tipo = TIPOS.has(tipoRaw) ? tipoRaw : 'sucesso';
      setItens((prev) => [...prev.slice(-3), { id, mensagem, tipo }]);
      const dur = tipo === 'serpro' ? DURACAO_SERPRO_MS : DURACAO_MS;
      setTimeout(() => setItens((prev) => prev.filter((t) => t.id !== id)), dur);
    }
    window.addEventListener(EVENTO, onToast);
    return () => window.removeEventListener(EVENTO, onToast);
  }, []);

  return (
    <div id="ci-toast-host" className="ci-toast-host" role="status" aria-live="polite">
      {itens.map((t) => (
        <div key={t.id} className={`ci-toast ci-toast--${t.tipo}`}>
          <div className="ci-toast__body">
            <p className="ci-toast__titulo">{tituloTipo(t.tipo)}</p>
            <p className="ci-toast__msg">{t.mensagem}</p>
          </div>
        </div>
      ))}
    </div>
  );
}
