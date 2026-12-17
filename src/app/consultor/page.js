/**
 * Rota /consultor — entrada da página. Só renderiza o componente Consultor.
 *
 * O componente (client) vive em src/components/Consultor/. Esta página fica fina
 * de propósito (separação rota × UI). Fase 1: interface + agente simulado.
 */
import Consultor from '@/components/Consultor/Consultor';

export const metadata = {
  title: 'Consultor · Nexo Automação Contábil',
};

export default function ConsultorPage() {
  return <Consultor />;
}
