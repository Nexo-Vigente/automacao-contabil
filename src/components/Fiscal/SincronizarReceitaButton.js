'use client';

/**
 * Botão PADRÃO de sincronização com a Receita (Serpro).
 * - Modo padrão: botão azul + texto de última sync (páginas standalone).
 * - Modo compact (hub V4): ícone ghost ↻ — data no tooltip.
 *
 * Props:
 *  - onSync: () => void | Promise
 *  - loading: boolean
 *  - ultimaSincronizacao: string ISO | Date | null
 *  - disabled: boolean
 *  - compact: boolean — ícone só, para faixa ③ do hub
 *  - titulo: string (tooltip)
 */
export default function SincronizarReceitaButton({
  onSync,
  loading = false,
  ultimaSincronizacao = null,
  disabled = false,
  aviso = null,
  compact = false,
  titulo = 'Consulta o Serpro/Receita e salva no banco. As demais aberturas usam o que já está salvo.',
}) {
  const ultima = formatarUltima(ultimaSincronizacao);

  if (compact) {
    const partes = [titulo];
    if (ultima) partes.push(`Última sincronização: ${ultima}`);
    if (aviso) partes.push(`Atenção: ${aviso}`);
    const titleFull = partes.join('\n');

    return (
      <button
        type="button"
        className={[
          'eh-icon-btn-sync',
          loading ? 'eh-icon-btn-sync--loading' : '',
          aviso ? 'eh-icon-btn-sync--warn' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        onClick={onSync}
        disabled={disabled || loading}
        title={titleFull}
        aria-label={loading ? 'Sincronizando com a Receita' : 'Sincronizar com a Receita'}
      >
        ↻
      </button>
    );
  }

  return (
    <div
      className="sinc-receita-wrap"
      style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}
    >
      <button
        type="button"
        className="sinc-receita-btn"
        onClick={onSync}
        disabled={disabled || loading}
        title={titulo}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          background: loading ? '#1d4ed8' : '#2563eb',
          color: '#fff',
          border: 'none',
          borderRadius: 8,
          padding: '8px 14px',
          fontWeight: 600,
          fontSize: 13,
          lineHeight: 1.1,
          cursor: disabled || loading ? 'default' : 'pointer',
          opacity: disabled ? 0.6 : 1,
          boxShadow: '0 1px 3px rgba(37,99,235,.35)',
          transition: 'background .15s ease',
        }}
      >
        <span style={{ fontSize: 14, display: 'inline-block', animation: loading ? 'sincSpin 1s linear infinite' : 'none' }}>
          ↻
        </span>
        {loading ? 'Sincronizando…' : 'Sincronizar com Receita'}
      </button>
      {ultima && (
        <span style={{ fontSize: 11, opacity: 0.7, whiteSpace: 'nowrap' }}>
          Última sincronização: {ultima}
        </span>
      )}
      {aviso && (
        <span style={{ fontSize: 11, color: '#dc2626', fontWeight: 600, whiteSpace: 'nowrap' }}>
          ⚠ {aviso}
        </span>
      )}
      <style>{`@keyframes sincSpin { from { transform: rotate(0) } to { transform: rotate(360deg) } }`}</style>
    </div>
  );
}

function formatarUltima(v) {
  if (!v) return null;
  try {
    const d = v instanceof Date ? v : new Date(v);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return null;
  }
}
