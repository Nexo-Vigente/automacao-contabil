import { Suspense } from 'react';
import EmpresaHub from '@/components/EmpresaHub/EmpresaHub';
import HubLoadingCentro from '@/components/EmpresaHub/HubLoadingCentro';

export default function EmpresasHubPage() {
  return (
    <Suspense fallback={<HubLoadingCentro text="Carregando empresas…" />}>
      <EmpresaHub />
    </Suspense>
  );
}
