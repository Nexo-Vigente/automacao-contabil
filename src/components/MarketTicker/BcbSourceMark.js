export default function BcbSourceMark({ compacto = false }) {
  return (
    <span className={`bcb-source-mark${compacto ? ' bcb-source-mark--compacto' : ''}`} title="Dados do Banco Central do Brasil">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 9h18M5 9l7-5 7 5M6 10v7M10 10v7M14 10v7M18 10v7M4 18h16M3 21h18" />
      </svg>
      <span><b>BCB</b>{!compacto && ' · Banco Central'}</span>
    </span>
  );
}
