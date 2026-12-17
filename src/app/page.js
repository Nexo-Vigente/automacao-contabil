import { redirect } from 'next/navigation';

export default function Page() {
  redirect('/empresas-hub?overview=1');
}
