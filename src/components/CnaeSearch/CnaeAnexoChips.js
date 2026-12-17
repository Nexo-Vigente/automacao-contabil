'use client';

/**
 * Chips Anexo I–V + Fator R ao lado do CNAE (Config / cadastro).
 * info = item de GET /api/cnae/anexo-simples → detalhes[].
 */
export default function CnaeAnexoChips({ info, className = '' }) {
  if (!info) return null;
  if (info.status === 'fora_da_base') return null;
  if (info.status === 'impeditivo') {
    return (
      <span className={`empresa-dados-cnae__chips${className ? ` ${className}` : ''}`}>
        <span
          className="empresa-card-detail__badge empresa-card-detail__badge--vermelho"
          title="CNAE impeditivo no Simples Nacional"
        >
          Impeditivo
        </span>
      </span>
    );
  }
  const anexos = Array.isArray(info.anexos) ? info.anexos : [];
  if (!anexos.length && !info.fator_r) return null;
  return (
    <span className={`empresa-dados-cnae__chips${className ? ` ${className}` : ''}`}>
      {anexos.map((a) => (
        <span
          key={a}
          className="empresa-card-detail__badge empresa-card-detail__badge--roxo"
          title={`Anexo ${a} do Simples (base CNAE)`}
        >
          Anexo {a}
        </span>
      ))}
      {info.fator_r ? (
        <span
          className="empresa-card-detail__badge empresa-card-detail__badge--amarelo"
          title="Atividade sujeita a Fator R — Anexo III ou V conforme folha ÷ receita"
        >
          Fator R
        </span>
      ) : null}
    </span>
  );
}
