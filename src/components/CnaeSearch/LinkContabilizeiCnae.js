'use client';

import { urlContabilizeiCnae, formatarCnaeIbge } from '@/utils/contabilizeiCnaeUrl';

/**
 * Seta ao lado do CNAE → Contabilizei (ficha do código).
 */
export default function LinkContabilizeiCnae({ codigo, className = '' }) {
  const url = urlContabilizeiCnae(codigo);
  if (!url) return null;
  const fmt = formatarCnaeIbge(codigo);
  return (
    <a
      className={`empresa-cnae-contabilizei${className ? ` ${className}` : ''}`}
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      title={`Abrir ${fmt || codigo} na Contabilizei`}
      aria-label={`Abrir CNAE ${fmt || codigo} na Contabilizei`}
      onClick={(e) => e.stopPropagation()}
    >
      <span aria-hidden="true">↗</span>
    </a>
  );
}
