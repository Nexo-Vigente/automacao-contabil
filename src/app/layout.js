import './globals.css';
import ClientLayout from '../components/ClientLayout';
import { generateMetadata } from '../lib/seo';
import { AuthProvider } from '@/contexts/AuthContext';
import { ConsultorNotifyProvider } from '@/contexts/ConsultorNotifyContext';
import { CartaoLivreProvider } from '@/contexts/CartaoLivreContext';
import { PrivacidadeDadosProvider } from '@/contexts/PrivacidadeDadosContext';
import LoginModal from '@/components/Auth/LoginModal';

export const metadata = generateMetadata('home');

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function Layout({ children }) {
  return (
    <html lang="pt-BR" data-theme="light" suppressHydrationWarning>
      <head>
        {/* Temas: light | dark. Legado custom/personalizado/premium → light. */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('ci-theme')||'light';if(t==='premium'||t==='claro'||t==='custom'||t==='personalizado')t='light';else if(t==='escuro')t='dark';if(t!=='light'&&t!=='dark')t='light';localStorage.setItem('ci-theme',t);document.documentElement.setAttribute('data-theme',t);var el=document.documentElement;el.style.removeProperty('--marca-primaria');el.style.removeProperty('--marca-barra');el.style.removeProperty('--marca-accent');el.style.removeProperty('--marca-on-accent');el.style.removeProperty('--marca-texto');var l=localStorage.getItem('ci-layout');document.documentElement.setAttribute('data-layout',(l==='b'||l==='c')?l:'a');var o=localStorage.getItem('ci-ocultar-dados');if(o==='1')document.documentElement.setAttribute('data-ocultar-dados','1');var m=localStorage.getItem('ci-mascara-dados');document.documentElement.setAttribute('data-mascara-dados',(m==='asteriscos'||m==='disc')?m:'blur');}catch(e){document.documentElement.setAttribute('data-theme','light');document.documentElement.setAttribute('data-layout','a');document.documentElement.setAttribute('data-mascara-dados','blur');}})();`,
          }}
        />
        {/* Ícone da aba: o "N." quadrado. O logo comprido some no quadradinho. */}
        <link rel="icon" href="/icone-nexo.svg" type="image/svg+xml" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
        <link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap" rel="stylesheet" />
        {/* Mono da casca de IDE — só os pesos usados. Serve
            `--font-mono`: código da empresa, CNPJ, valor, hora. Nunca texto
            corrido. Cai no mono do sistema se a fonte não carregar. */}
        <link href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;600&display=swap" rel="stylesheet" />
        
        {/* Verificação do Google Search Console */}
        <meta name="google-site-verification" content="ADICIONAR_CODIGO_GOOGLE" />
        
        {/* Verificação do Bing Webmaster */}
        <meta name="msvalidate.01" content="ADICIONAR_CODIGO_BING" />
        
        {/* Google OAuth SDK */}
        <script src="https://accounts.google.com/gsi/client" async defer></script>
        
        {/* JSON-LD Schema.org */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'WebApplication',
              name: 'Nexo Automação Contábil',
              description: 'Serviços e ferramentas de automação contábil para escritórios',
              url: process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000',
              applicationCategory: 'BusinessApplication',
              operatingSystem: 'Web',
              author: {
                '@type': 'Organization',
                name: 'Nexo Automação Contábil',
              },
            }),
          }}
        />
      </head>
      <body>
        <AuthProvider>
          <PrivacidadeDadosProvider>
            <ConsultorNotifyProvider>
              <CartaoLivreProvider>
              <ClientLayout>
                {children}
              </ClientLayout>
              <LoginModal />
              </CartaoLivreProvider>
            </ConsultorNotifyProvider>
          </PrivacidadeDadosProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
