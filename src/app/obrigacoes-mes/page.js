import { redirect } from 'next/navigation';
import { hubUrl } from '@/lib/hubRoutes';

export default async function ObrigacoesMesRedirectPage() {
  redirect(hubUrl({ tab: 'simples', view: 'carteira' }));
}
